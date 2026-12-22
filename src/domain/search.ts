import type { Task } from '../types/task';
import { formatDate, formatShortSnoozeDate, getDueDatePart, parseDate } from './dateUtils';
import { getNextUncompletedOccurrenceDate, projectTaskForDate } from './fixedRecurrence';
import {
  getLatestCompletionMs,
  isFixedTaskActivelySnoozed,
  isRecurring,
  isSomedayTask,
  isWindowPeriodic,
} from './taskPredicates';
import { getWindowProgress, isWindowStopped } from './windowProgress';
import { extractNotesSnippet, normalizeSearchText, tokenizeSearchQuery } from './searchText';

export interface SearchResultItem {
  task: Task;
  id: string;
  status: 'active' | 'completed';
  completable: boolean;
  jumpDateStr: string | null;
  subtitle?: string;
  notesSnippet?: string;
}

interface SearchTasksResult {
  query: string;
  tokens: string[];
  active: SearchResultItem[];
  completed: SearchResultItem[];
}

interface NextOccurrenceCache {
  todayStr: string;
  map: Map<string, string | null>;
}

/** Create a reusable cache for recurring task next-occurrence lookups across keystrokes. */
export function createNextOccurrenceCache(): NextOccurrenceCache {
  return { todayStr: '', map: new Map() };
}

const normalizedTaskTextCache = new WeakMap<
  Task,
  { title: string; notes: string; normTitle: string; normNotes: string }
>();

function getNormalizedTaskText(task: Task): { normTitle: string; normNotes: string } {
  const notes = task.notes ?? '';
  const cached = normalizedTaskTextCache.get(task);
  if (cached && cached.title === task.title && cached.notes === notes) {
    return cached;
  }
  const entry = {
    title: task.title,
    notes,
    normTitle: normalizeSearchText(task.title),
    normNotes: notes ? normalizeSearchText(notes) : '',
  };
  normalizedTaskTextCache.set(task, entry);
  return entry;
}

function getCachedNextOccurrence(
  task: Task,
  now: Date,
  todayStr: string,
  cache?: NextOccurrenceCache
): string | null {
  if (!cache) {
    return getNextUncompletedOccurrenceDate(task, now);
  }
  if (cache.todayStr !== todayStr) {
    cache.todayStr = todayStr;
    cache.map.clear();
  }
  const rescheduledCount = task.rescheduledDates ? Object.keys(task.rescheduledDates).length : 0;
  const scheduleHistoryCount = task.scheduleHistory?.length ?? 0;
  const key = `${task.id}|${task.updatedAt}|${task.completionHistory.length}|${task.skippedDates?.length ?? 0}|${rescheduledCount}|${scheduleHistoryCount}|${task.snoozedFrom ?? ''}|${task.snoozedUntil ?? ''}|${todayStr}`;
  if (cache.map.has(key)) {
    return cache.map.get(key) ?? null;
  }
  const nextDate = getNextUncompletedOccurrenceDate(task, now);
  cache.map.set(key, nextDate);
  return nextDate;
}

interface RankedSearchEntry {
  item: SearchResultItem;
  titleBoost: 0 | 1;
  dueMs: number;
  completedSortTs: number;
}

function makeEndedSeriesEntry(
  task: Task,
  dueAt: string | null | undefined,
  latestCompDate: string | null,
  completedTs: number,
  titleBoost: 0 | 1,
  notesSnippet?: string
): RankedSearchEntry {
  return {
    item: {
      task: {
        ...task,
        dueAt,
        completedAt: completedTs,
      },
      id: task.id,
      status: 'completed',
      completable: false,
      jumpDateStr: latestCompDate,
      notesSnippet,
    },
    titleBoost,
    dueMs: Number.POSITIVE_INFINITY,
    completedSortTs: completedTs,
  };
}

/**
 * Search active and completed tasks across `title` and `notes` using case- and
 * diacritic-insensitive multi-token AND matching.
 */
export function searchTasks(
  tasks: Task[],
  query: string,
  now: Date = new Date(),
  cache?: NextOccurrenceCache
): SearchTasksResult {
  const normalizedQuery = normalizeSearchText(query).trim();
  const tokens = tokenizeSearchQuery(query);
  if (tokens.length === 0) {
    return { query, tokens: [], active: [], completed: [] };
  }

  const todayStr = formatDate(now);
  const activeEntries: RankedSearchEntry[] = [];
  const completedEntries: RankedSearchEntry[] = [];

  for (const task of tasks) {
    if (task.deletedAt) continue;

    const { normTitle, normNotes } = getNormalizedTaskText(task);

    let allTokensMatched = true;
    const notesOnlyTokens: string[] = [];
    let anyNotesMatch = false;

    for (const token of tokens) {
      const inTitle = normTitle.includes(token);
      const inNotes = normNotes.includes(token);
      if (!inTitle && !inNotes) {
        allTokensMatched = false;
        break;
      }
      if (inNotes) {
        anyNotesMatch = true;
        if (!inTitle) notesOnlyTokens.push(token);
      }
    }
    if (!allTokensMatched) continue;

    const notesSnippet = anyNotesMatch
      ? extractNotesSnippet(task.notes, tokens, 96, notesOnlyTokens)
      : undefined;
    const titleBoost: 0 | 1 =
      normTitle === normalizedQuery || normTitle.startsWith(normalizedQuery) ? 0 : 1;

    // Branch by task kind before getNextUncompletedOccurrenceDate so open undated
    // one-off tasks are never mistaken for ended recurring series.
    if (!isRecurring(task)) {
      if (task.completedAt) {
        const jumpDateStr = task.dueAt ? formatDate(new Date(task.completedAt)) : null;
        completedEntries.push({
          item: {
            task,
            id: task.id,
            status: 'completed',
            completable: true,
            jumpDateStr,
            notesSnippet,
          },
          titleBoost,
          dueMs: Number.POSITIVE_INFINITY,
          completedSortTs: task.completedAt,
        });
      } else {
        const someday = isSomedayTask(task);
        const jumpDateStr = !someday && task.dueAt ? getDueDatePart(task.dueAt) : null;
        activeEntries.push({
          item: {
            task,
            id: task.id,
            status: 'active',
            completable: true,
            jumpDateStr,
            ...(someday ? { subtitle: 'Someday' } : {}),
            notesSnippet,
          },
          titleBoost,
          dueMs: !someday && task.dueAt ? parseDate(getDueDatePart(task.dueAt)).getTime() : Number.POSITIVE_INFINITY,
          completedSortTs: 0,
        });
      }
      continue;
    }

    if (isWindowPeriodic(task)) {
      if (isWindowStopped(task, now)) {
        const latestCompTs = getLatestCompletionMs(task);
        const latestCompDate = latestCompTs != null ? formatDate(new Date(latestCompTs)) : null;
        completedEntries.push(
          makeEndedSeriesEntry(
            task,
            latestCompDate,
            latestCompDate,
            latestCompTs ?? task.updatedAt,
            titleBoost,
            notesSnippet
          )
        );
      } else {
        const prog = getWindowProgress(task, now);
        const snoozeSubtitle =
          prog?.stage === 'snoozed' && prog.snoozedUntil
            ? `Snoozed until ${formatShortSnoozeDate(prog.snoozedUntil, now)}`
            : undefined;
        activeEntries.push({
          item: {
            task: { ...task, dueAt: null },
            id: task.id,
            status: 'active',
            completable: true,
            jumpDateStr: null,
            ...(snoozeSubtitle ? { subtitle: snoozeSubtitle } : {}),
            notesSnippet,
          },
          titleBoost,
          dueMs: Number.POSITIVE_INFINITY,
          completedSortTs: 0,
        });
      }
      continue;
    }

    const nextDate = getCachedNextOccurrence(task, now, todayStr, cache);
    if (nextDate != null) {
      const projected = projectTaskForDate(task, nextDate);
      const snoozeSubtitle =
        isFixedTaskActivelySnoozed(task, todayStr) && task.snoozedUntil
          ? `Snoozed until ${formatShortSnoozeDate(task.snoozedUntil, now)}`
          : undefined;
      activeEntries.push({
        item: {
          task: projected,
          id: task.id,
          status: 'active',
          completable: true,
          jumpDateStr: nextDate,
          ...(snoozeSubtitle ? { subtitle: snoozeSubtitle } : {}),
          notesSnippet,
        },
        titleBoost,
        dueMs: projected.dueAt
          ? parseDate(getDueDatePart(projected.dueAt)).getTime()
          : Number.POSITIVE_INFINITY,
        completedSortTs: 0,
      });
    } else {
      const latestCompTs = getLatestCompletionMs(task);
      const latestCompDate = latestCompTs != null ? formatDate(new Date(latestCompTs)) : null;
      completedEntries.push(
        makeEndedSeriesEntry(
          task,
          latestCompDate ?? task.dueAt,
          latestCompDate,
          latestCompTs ?? task.updatedAt,
          titleBoost,
          notesSnippet
        )
      );
    }
  }

  activeEntries.sort((a, b) => {
    if (a.titleBoost !== b.titleBoost) return a.titleBoost - b.titleBoost;
    if (a.dueMs !== b.dueMs) return a.dueMs - b.dueMs;
    return a.item.task.title.localeCompare(b.item.task.title);
  });

  completedEntries.sort((a, b) => {
    if (a.titleBoost !== b.titleBoost) return a.titleBoost - b.titleBoost;
    if (a.completedSortTs !== b.completedSortTs) return b.completedSortTs - a.completedSortTs;
    return a.item.task.title.localeCompare(b.item.task.title);
  });

  return {
    query,
    tokens,
    active: activeEntries.map((e) => e.item),
    completed: completedEntries.map((e) => e.item),
  };
}
