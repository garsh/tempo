import Dexie, { type Table } from 'dexie';
import type {
  RecurrenceRule,
  Task,
  TaskInput,
} from '../types/task';
import {
  addDays,
  completionTimestampForDate,
  findRescheduledOrigin,
  formatDate,
  getDayBoundsMs,
  getDueDatePart,
  getEffectiveSortOrderForDate,
  getLatestCompletionMs,
  getRecurrenceAnchor,
  getRuleActiveOnDate,
  getSkipOccurrenceDate,
  getWindowBounds,
  isCompleted,
  isCompletedOnDate,
  isFixedRecurring,
  isRecurrenceFinished,
  isSkippedOnDate,
  isSomedayTask,
  isTaskActivelySnoozed,
  isUndatedOneTime,
  isWindowPeriodic,
  isWindowStopped,
  normalizeFirstOpenDate,
  normalizeSnoozedDate,
  parseDate,
  sanitizeAnnualWindow,
  taskOccursOnDate,
} from '../domain/recurrence';
import {
  buildSeriesMoveRule,
  buildUpdatedScheduleHistory,
} from '../domain/moveRecurring';
import { newId } from '../domain/id';
import {
  computeBottomSortOrder,
  computeTopSortOrder,
  sortTasksForDailyView,
  sortUndatedOneTimeTasks,
} from '../domain/sorting';
import { recordDiagEvent } from '../domain/diagnostics';
import { MAX_HISTORY } from '../domain/syncPayload';
import type { NewTaskPosition } from '../prefs/prefs';
import { clearSyncWatermarkState } from '../sync/syncWatermark';
import { SHARE_CACHE } from '../pwa/shareText';
import { buildSampleData, isSampleId } from './sampleData';

export { buildSampleData, isSampleId, SAMPLE_ID_PREFIX } from './sampleData';

/** Strip any legacy `THH:MM` suffix from `task.dueAt` in-place without changing `updatedAt`. */
export function stripDueTimeFromTaskRecord(task: { dueAt?: string | null }): void {
  if (typeof task.dueAt === 'string' && task.dueAt.includes('T')) {
    task.dueAt = getDueDatePart(task.dueAt);
  }
}

export class TempoDatabase extends Dexie {
  tasks!: Table<Task, string>;

  constructor() {
    super('TempoDatabase');

    this.version(1).stores({
      tasks: 'id, dueDate, updatedAt, deletedAt',
    });

    this.version(2)
      .stores({
        tasks: 'id, listId, dueAt, updatedAt, deletedAt, completedAt',
        lists: 'id, sortOrder, updatedAt, deletedAt',
      })
      .upgrade(async (tx) => {
        await tx.table('tasks').clear();
      });

    // v3: Add folders and a folderId index on lists.
    this.version(3).stores({
      tasks: 'id, listId, dueAt, updatedAt, deletedAt, completedAt',
      lists: 'id, folderId, sortOrder, updatedAt, deletedAt',
      folders: 'id, sortOrder, updatedAt, deletedAt',
    });

    // v4: Add savedFilters.
    this.version(4).stores({
      tasks: 'id, listId, dueAt, updatedAt, deletedAt, completedAt',
      lists: 'id, folderId, sortOrder, updatedAt, deletedAt',
      folders: 'id, sortOrder, updatedAt, deletedAt',
      savedFilters: 'id, updatedAt, deletedAt',
    });

    // v5: Drop savedFilters.
    this.version(5).stores({
      savedFilters: null,
    });

    // v6: One-time soft-delete cleanup of legacy undated non-recurring tasks
    this.version(6)
      .stores({
        tasks: 'id, listId, dueAt, updatedAt, deletedAt, completedAt',
        lists: 'id, folderId, sortOrder, updatedAt, deletedAt',
        folders: 'id, sortOrder, updatedAt, deletedAt',
      })
      .upgrade(async (tx) => {
        const now = Date.now();
        await tx
          .table('tasks')
          .toCollection()
          .modify((t: Task) => {
            if (!t.dueAt && !t.recurrence && !t.deletedAt) {
              t.deletedAt = now;
              t.updatedAt = now;
            }
          });
      });

    // v7: Drop unused lists/folders and the legacy task listId field.
    this.version(7)
      .stores({
        tasks: 'id, dueAt, updatedAt, deletedAt, completedAt',
        lists: null,
        folders: null,
      })
      .upgrade(async (tx) => {
        await tx.table('tasks').toCollection().modify((task: Record<string, unknown>) => {
          delete task.listId;
        });
      });

    // v8: Strip legacy time-of-day suffixes (THH:MM) from existing task dueAt values without bumping updatedAt.
    this.version(8)
      .stores({
        tasks: 'id, dueAt, updatedAt, deletedAt, completedAt',
      })
      .upgrade(async (tx) => {
        await tx.table('tasks').toCollection().modify(stripDueTimeFromTaskRecord);
      });
  }
}

export const db = new TempoDatabase();

/** Open the local database. Never seeds tasks. */
export async function initDatabase(): Promise<void> {
  await db.open();
}

/** Settings → "Load sample tasks": (re)insert the demo data with fresh dates. */
export async function loadSampleTasks(nowDate: Date = new Date()): Promise<number> {
  const tasks = buildSampleData(nowDate);
  await db.tasks.bulkPut(tasks.map((t) => ({ ...t, deletedAt: null })));
  recordDiagEvent('load_sample', `tasks=${tasks.length}`);
  return tasks.length;
}

function toTombstone(task: Task, now: number): Task {
  return {
    id: task.id,
    title: '',
    completionHistory: [],
    createdAt: task.createdAt,
    updatedAt: now,
    deletedAt: now,
  };
}

/**
 * Settings → "Clear sample tasks": soft-delete (tombstone) every demo task so the
 * removal also propagates through Drive sync.
 */
export async function clearSampleTasks(): Promise<number> {
  const now = Date.now();
  let removed = 0;
  await db.transaction('rw', db.tasks, async () => {
    const tasks = (await db.tasks.toArray()).filter((t) => isSampleId(t.id) && !t.deletedAt);
    removed = tasks.length;
    await db.tasks.bulkPut(tasks.map((t) => toTombstone(t, now)));
  });
  recordDiagEvent('clear_sample', `removed=${removed}`);
  return removed;
}

export interface ClearAllDataPreview {
  openTasks: number;
  completedTasks: number;
  activeTasks: number;
}

export async function getClearAllDataPreview(): Promise<ClearAllDataPreview> {
  const allTasks = await db.tasks.toArray();
  let openTasks = 0;
  let completedTasks = 0;
  for (const t of allTasks) {
    if (t.deletedAt) continue;
    if (isCompleted(t)) completedTasks += 1;
    else openTasks += 1;
  }
  return {
    openTasks,
    completedTasks,
    activeTasks: openTasks + completedTasks,
  };
}

/**
 * Settings › Advanced → "Clear all current data":
 * permanently delete all tasks and tombstones from local IndexedDB (without creating new
 * tombstones), clear sync watermarks, and remove the share cache. Does not modify Google
 * Drive; if signed in, the next sync will restore backed-up tasks onto this device.
 */
export async function clearAllData(): Promise<number> {
  let removedTasks = 0;
  await db.transaction('rw', db.tasks, async () => {
    const allTasks = await db.tasks.toArray();
    removedTasks = allTasks.filter((x) => !x.deletedAt).length;
    await db.tasks.clear();
  });
  clearSyncWatermarkState();
  if (typeof caches !== 'undefined') {
    await caches.delete(SHARE_CACHE).catch(() => undefined);
  }
  recordDiagEvent('clear_all_data', `removedTasks=${removedTasks}`);
  return removedTasks;
}

/**
 * Shared resolver for optional YYYY-MM-DD fields: eligible tasks preserve/update the date
 * (or explicit `null` clear); ineligible tasks drop any stored value (`null`) while leaving
 * previously absent rows `undefined`.
 */
function resolveOptionalDateField(
  eligible: boolean,
  incoming: string | null | undefined,
  existing: string | null | undefined,
  normalize: (v: unknown) => string | null | undefined
): string | null | undefined {
  if (!eligible) {
    if (incoming === undefined && (existing === undefined || existing === null)) return undefined;
    return null;
  }
  if (incoming !== undefined) return normalize(incoming) ?? null;
  return existing;
}

/**
 * Approximate tasks keep `firstOpenDate`. Every other kind clears a stored value
 * and otherwise leaves the field absent so older rows stay unchanged.
 */
function resolveFirstOpenDate(
  rule: Task['recurrence'],
  incoming: string | null | undefined,
  existing: string | null | undefined
): string | null | undefined {
  return resolveOptionalDateField(
    rule?.type === 'after_completion',
    incoming,
    existing,
    normalizeFirstOpenDate
  );
}

/**
 * Compute updated `snoozedUntil` / `snoozedFrom` fields when snoozing or unsnoozing an eligible recurring task.
 */
function buildSnoozePatchForTask(
  task: Task,
  snoozedUntil: string | null,
  todayStr: string
): Partial<Pick<Task, 'snoozedUntil' | 'snoozedFrom'>> {
  const isFixed = isFixedRecurring(task);
  if (snoozedUntil == null) {
    return {
      snoozedUntil: null,
      ...(isFixed || task.snoozedFrom !== undefined ? { snoozedFrom: null } : {}),
    };
  }
  if (!isFixed) {
    return {
      snoozedUntil,
      ...(task.snoozedFrom !== undefined ? { snoozedFrom: null } : {}),
    };
  }
  const keepEarlierFrom =
    task.snoozedFrom &&
    task.snoozedUntil &&
    todayStr <= task.snoozedUntil &&
    task.snoozedFrom < todayStr;
  return {
    snoozedUntil,
    snoozedFrom: keepEarlierFrom ? task.snoozedFrom : todayStr,
  };
}

function normalizeRecurrenceForSave(
  rule: Task['recurrence'] | undefined
): Task['recurrence'] {
  if (!rule) return null;
  if (rule.type === 'annual_window') {
    if (!Array.isArray(rule.annualWindows) || rule.annualWindows.length === 0) return null;
    const years = Math.min(99, Math.max(1, Math.floor(rule.intervalValue || 1)));
    return {
      type: 'annual_window',
      intervalValue: years,
      intervalUnit: 'years',
      annualWindows: rule.annualWindows.slice(0, 12).map(sanitizeAnnualWindow),
      ...(rule.endOnDate !== undefined ? { endOnDate: rule.endOnDate } : {}),
    };
  }
  if (isWindowPeriodic({ recurrence: rule })) {
    const { min, max, unit } = getWindowBounds(rule);
    return {
      type: 'after_completion',
      intervalValue: min,
      maxIntervalValue: max,
      intervalUnit: unit,
      ...(rule.endOnDate !== undefined ? { endOnDate: rule.endOnDate } : {}),
    };
  }
  const fixed = { ...rule, type: 'fixed_interval' as const };
  delete fixed.maxIntervalValue;
  return fixed;
}

export interface SaveTaskOptions {
  /** Where to place a newly created task or a task moved into a different date/list when `task.sortOrder` is not explicitly provided. Defaults to `'bottom'`. */
  newTaskPosition?: NewTaskPosition;
}

type DestinationList =
  | { kind: 'someday' }
  | { kind: 'soon' }
  | { kind: 'dated'; dateStr?: string | null };

/**
 * Compute an explicit bottom `sortOrder` for a destination list, lazily stamping
 * any legacy unordered (`sortOrder == null`) active peers in their existing visual order
 * so they remain ahead of the newly added or moved task.
 */
async function assignBottomSortOrder(
  existingTasks: readonly Task[],
  dest: DestinationList,
  now: number
): Promise<number> {
  let cursor = computeBottomSortOrder(existingTasks);
  let peers: Task[] = [];
  if (dest.kind === 'someday') {
    peers = existingTasks.filter(
      (t) => !t.deletedAt && !isCompleted(t) && isSomedayTask(t)
    );
  } else if (dest.kind === 'soon') {
    peers = existingTasks.filter(
      (t) => !t.deletedAt && !isCompleted(t) && isUndatedOneTime(t)
    );
  } else if (dest.kind === 'dated' && dest.dateStr) {
    const targetDate = dest.dateStr;
    peers = existingTasks.filter(
      (t) =>
        !t.deletedAt &&
        !isWindowPeriodic(t) &&
        !isCompleted(t) &&
        ((t.dueAt != null && getDueDatePart(t.dueAt) === targetDate) ||
          (isFixedRecurring(t) && taskOccursOnDate(t, targetDate)))
    );
  }

  if (peers.some((t) => t.sortOrder == null)) {
    const orderedPeers =
      dest.kind === 'dated'
        ? sortTasksForDailyView(peers)
        : sortUndatedOneTimeTasks(peers);
    const legacyUpdates: Task[] = [];
    for (const peer of orderedPeers) {
      if (peer.sortOrder == null) {
        legacyUpdates.push({ ...peer, sortOrder: cursor, updatedAt: now });
        cursor += 1000;
      }
    }
    if (legacyUpdates.length > 0) {
      await db.tasks.bulkPut(legacyUpdates);
    }
  }

  return cursor;
}

function destinationListForTask(
  isSomeday: boolean,
  dueDate: string | null
): DestinationList {
  if (isSomeday) return { kind: 'someday' };
  if (dueDate) return { kind: 'dated', dateStr: dueDate };
  return { kind: 'soon' };
}

export async function saveTask(task: TaskInput, options?: SaveTaskOptions): Promise<Task> {
  const now = Date.now();

  if (task.id) {
    const taskId = task.id;
    return db.transaction('rw', db.tasks, async () => {
      const existing = await db.tasks.get(taskId);
      const prevDate = existing?.dueAt ? getDueDatePart(existing.dueAt) : null;
      const prevIsSomeday = !!existing && isSomedayTask(existing);
      const requestedSomeday = task.someday === true;
      const rawRecurrence = requestedSomeday
        ? null
        : task.recurrence === undefined
          ? existing?.recurrence ?? null
          : task.recurrence;
      const recurrenceRule = normalizeRecurrenceForSave(rawRecurrence);
      const isWindow = isWindowPeriodic({ recurrence: recurrenceRule });

      const rawNextDue =
        requestedSomeday || isWindow
          ? null
          : task.dueAt !== undefined
            ? task.dueAt
            : existing?.dueAt ?? null;
      const nextDue = rawNextDue ? getDueDatePart(rawNextDue) : rawNextDue;
      const nextDate = nextDue ? getDueDatePart(nextDue) : null;
      const dateChanged = task.dueAt !== undefined && prevDate !== nextDate;
      const existingStartDate = existing?.startDate ?? null;

      const prevIsFixed = !!existing && isFixedRecurring(existing);
      const nextIsFixed = !isWindow && !!recurrenceRule;
      let nextStartDate = nextIsFixed
        ? task.startDate !== undefined
          ? task.startDate
          : existingStartDate
        : null;
      if (nextIsFixed && !nextStartDate) {
        nextStartDate = getRecurrenceAnchor({
          startDate: undefined,
          dueAt: nextDue,
          createdAt: existing?.createdAt || now,
          completionHistory: existing?.completionHistory || [],
        });
      }
      const nextFirstOpenDate = resolveFirstOpenDate(
        recurrenceRule,
        requestedSomeday ? null : task.firstOpenDate,
        existing?.firstOpenDate
      );
      const nextSnoozedUntil = resolveOptionalDateField(
        !requestedSomeday && Boolean(recurrenceRule),
        requestedSomeday ? null : task.snoozedUntil,
        existing?.snoozedUntil,
        normalizeSnoozedDate
      );
      const todayForSnooze = formatDate(new Date(now));
      let incomingSnoozedFrom = requestedSomeday ? null : task.snoozedFrom;
      if (incomingSnoozedFrom === undefined && !requestedSomeday && nextIsFixed) {
        if (typeof task.snoozedUntil === 'string' && nextSnoozedUntil) {
          const keepEarlier =
            existing?.snoozedFrom &&
            existing?.snoozedUntil &&
            todayForSnooze <= existing.snoozedUntil &&
            existing.snoozedFrom < todayForSnooze;
          incomingSnoozedFrom = keepEarlier ? existing.snoozedFrom : todayForSnooze;
        } else if (task.snoozedUntil === null && existing?.snoozedFrom != null) {
          incomingSnoozedFrom = null;
        }
      }
      const nextSnoozedFrom = resolveOptionalDateField(
        !requestedSomeday && nextIsFixed,
        incomingSnoozedFrom,
        existing?.snoozedFrom,
        normalizeSnoozedDate
      );
      const nextIsSomeday =
        !isWindow &&
        !recurrenceRule &&
        !nextDate &&
        (requestedSomeday || (task.someday !== false && prevIsSomeday));

      const effectiveDateChanged =
        prevIsFixed && nextIsFixed
          ? task.startDate !== undefined && task.startDate !== existing.startDate
          : dateChanged;
      const prevIsWindow = !!existing && isWindowPeriodic(existing);
      const listChanged =
        !existing ||
        effectiveDateChanged ||
        (prevIsWindow && !isWindow) ||
        prevIsSomeday !== nextIsSomeday;

      let nextSortOrder: number | undefined;
      if (task.sortOrder !== undefined) {
        nextSortOrder = task.sortOrder;
      } else if (isWindow) {
        nextSortOrder = undefined;
      } else if (listChanged) {
        const otherTasks = (await db.tasks.toArray()).filter((t) => t.id !== taskId);
        if (options?.newTaskPosition === 'top') {
          nextSortOrder = computeTopSortOrder(otherTasks);
        } else {
          nextSortOrder = await assignBottomSortOrder(
            otherTasks,
            destinationListForTask(nextIsSomeday, nextDate),
            now
          );
        }
      } else {
        nextSortOrder = existing?.sortOrder;
      }

      const nextRescheduled = nextIsFixed
        ? task.rescheduledDates !== undefined
          ? task.rescheduledDates
          : existing?.rescheduledDates
        : undefined;
      const nextScheduleHistory = nextIsFixed
        ? task.scheduleHistory !== undefined
          ? task.scheduleHistory
          : existing?.scheduleHistory
        : undefined;
      const nextSortOrderByDate = nextIsFixed
        ? task.sortOrderByDate !== undefined
          ? task.sortOrderByDate
          : existing?.sortOrderByDate
        : undefined;
      const nextSortOrderByDateUpdatedAt = nextIsFixed
        ? task.sortOrderByDateUpdatedAt !== undefined
          ? task.sortOrderByDateUpdatedAt
          : existing?.sortOrderByDateUpdatedAt
        : undefined;
      const nextRemovedSkipped = !isWindow
        ? task.removedSkippedDates !== undefined
          ? task.removedSkippedDates
          : existing?.removedSkippedDates
        : undefined;
      const nextSkippedDateUpdatedAt = !isWindow
        ? task.skippedDateUpdatedAt !== undefined
          ? task.skippedDateUpdatedAt
          : existing?.skippedDateUpdatedAt
        : undefined;

      const fullTask: Task = {
        ...(existing || {}),
        ...task,
        id: taskId,
        dueAt: nextDue,
        startDate: nextStartDate,
        ...(nextFirstOpenDate !== undefined ? { firstOpenDate: nextFirstOpenDate } : {}),
        ...(nextSnoozedUntil !== undefined ? { snoozedUntil: nextSnoozedUntil } : {}),
        ...(nextSnoozedFrom !== undefined ? { snoozedFrom: nextSnoozedFrom } : {}),
        sortOrder: nextSortOrder,
        createdAt: existing?.createdAt || now,
        updatedAt: now,
        deletedAt: task.deletedAt !== undefined ? task.deletedAt : null,
        completionHistory:
          task.completionHistory !== undefined
            ? [...task.completionHistory].sort((a, b) => a - b)
            : existing?.completionHistory || [],
        ...(existing?.removedCompletions ? { removedCompletions: existing.removedCompletions } : {}),
        skippedDates: task.skippedDates !== undefined ? task.skippedDates : existing?.skippedDates || [],
        ...(nextRemovedSkipped && nextRemovedSkipped.length > 0
          ? { removedSkippedDates: nextRemovedSkipped }
          : { removedSkippedDates: undefined }),
        ...(nextSkippedDateUpdatedAt && Object.keys(nextSkippedDateUpdatedAt).length > 0
          ? { skippedDateUpdatedAt: nextSkippedDateUpdatedAt }
          : { skippedDateUpdatedAt: undefined }),
        ...(nextRescheduled && Object.keys(nextRescheduled).length > 0
          ? { rescheduledDates: nextRescheduled }
          : { rescheduledDates: undefined }),
        ...(nextScheduleHistory && nextScheduleHistory.length > 0
          ? { scheduleHistory: nextScheduleHistory }
          : { scheduleHistory: undefined }),
        ...(nextSortOrderByDate && Object.keys(nextSortOrderByDate).length > 0
          ? { sortOrderByDate: nextSortOrderByDate }
          : { sortOrderByDate: undefined }),
        ...(nextSortOrderByDateUpdatedAt && Object.keys(nextSortOrderByDateUpdatedAt).length > 0
          ? { sortOrderByDateUpdatedAt: nextSortOrderByDateUpdatedAt }
          : { sortOrderByDateUpdatedAt: undefined }),
        completedAt: task.completedAt !== undefined ? task.completedAt : existing?.completedAt ?? null,
        recurrence: recurrenceRule,
        subtasks: task.subtasks !== undefined ? task.subtasks : existing?.subtasks,
      };
      if (nextIsSomeday) {
        fullTask.someday = true;
      } else if (
        !nextDate &&
        !recurrenceRule &&
        (prevIsSomeday || existing?.someday === false || task.someday === false)
      ) {
        fullTask.someday = false;
      } else {
        delete fullTask.someday;
      }
      if (nextSnoozedUntil === undefined) delete fullTask.snoozedUntil;
      if (nextSnoozedFrom === undefined) delete fullTask.snoozedFrom;
      await db.tasks.put(fullTask);
      return fullTask;
    });
  }

  const createSomeday = task.someday === true;
  const recurrenceRule = createSomeday
    ? null
    : normalizeRecurrenceForSave(task.recurrence ?? null);
  const isWindow = isWindowPeriodic({ recurrence: recurrenceRule });
  const initialDueAt =
    createSomeday || isWindow ? null : task.dueAt ? getDueDatePart(task.dueAt) : null;
  let initialStartDate = createSomeday || isWindow ? null : task.startDate ?? null;
  if (!createSomeday && !isWindow && recurrenceRule && !initialStartDate) {
    initialStartDate = initialDueAt ?? formatDate(new Date(now));
  }
  const initialFirstOpenDate = resolveFirstOpenDate(
    recurrenceRule,
    createSomeday ? null : task.firstOpenDate,
    undefined
  );
  const initialSnoozedUntil = resolveOptionalDateField(
    !createSomeday && Boolean(recurrenceRule),
    createSomeday ? null : task.snoozedUntil,
    undefined,
    normalizeSnoozedDate
  );
  const initialSnoozedFrom = resolveOptionalDateField(
    !createSomeday && Boolean(recurrenceRule) && !isWindow,
    createSomeday
      ? null
      : task.snoozedFrom !== undefined
        ? task.snoozedFrom
        : initialSnoozedUntil
          ? formatDate(new Date(now))
          : undefined,
    undefined,
    normalizeSnoozedDate
  );
  const fullTask: Task = {
    title: task.title,
    notes: task.notes,
    dueAt: initialDueAt,
    ...(createSomeday ? { someday: true } : {}),
    startDate: initialStartDate,
    ...(initialFirstOpenDate !== undefined ? { firstOpenDate: initialFirstOpenDate } : {}),
    ...(initialSnoozedUntil !== undefined ? { snoozedUntil: initialSnoozedUntil } : {}),
    ...(initialSnoozedFrom !== undefined ? { snoozedFrom: initialSnoozedFrom } : {}),
    priority: task.priority,
    pinned: task.pinned,
    tags: task.tags,
    subtasks: task.subtasks,
    recurrence: recurrenceRule,
    ...(task.sortOrder !== undefined ? { sortOrder: task.sortOrder } : {}),
    id: newId(),
    createdAt: now,
    updatedAt: now,
    completionHistory: task.completionHistory
      ? [...task.completionHistory].sort((a, b) => a - b)
      : [],
    skippedDates: isWindow ? [] : task.skippedDates || [],
    completedAt: null,
    deletedAt: null,
  };

  if (task.sortOrder === undefined && !isWindow) {
    await db.transaction('rw', db.tasks, async () => {
      const existingTasks = await db.tasks.toArray();
      if (options?.newTaskPosition === 'top') {
        fullTask.sortOrder = computeTopSortOrder(existingTasks);
      } else {
        fullTask.sortOrder = await assignBottomSortOrder(
          existingTasks,
          destinationListForTask(createSomeday, initialDueAt),
          now
        );
      }
      await db.tasks.put(fullTask);
    });
    return fullTask;
  }

  await db.tasks.put(fullTask);
  return fullTask;
}

function capSortOrderByDate(map: Record<string, number>): Record<string, number> | undefined {
  const entries = Object.entries(map)
    .filter(([, v]) => typeof v === 'number' && Number.isFinite(v))
    .sort(([a], [b]) => a.localeCompare(b));
  if (entries.length === 0) return undefined;
  const capped = entries.length > MAX_HISTORY ? entries.slice(-MAX_HISTORY) : entries;
  return Object.fromEntries(capped);
}

function capDateTimestamps(map: Record<string, number>): Record<string, number> | undefined {
  const entries = Object.entries(map)
    .filter(([, v]) => typeof v === 'number' && Number.isFinite(v) && v > 0)
    .sort(([a], [b]) => a.localeCompare(b));
  if (entries.length === 0) return undefined;
  const capped = entries.length > MAX_HISTORY ? entries.slice(-MAX_HISTORY) : entries;
  return Object.fromEntries(capped);
}

function latestDateKey(map: Record<string, number> | undefined): string | null {
  if (!map) return null;
  let latest: string | null = null;
  for (const key of Object.keys(map)) {
    if (latest === null || key > latest) {
      latest = key;
    }
  }
  return latest;
}

function applyTaskSortOrder(
  task: Task,
  nextOrder: number,
  dateStr: string | undefined,
  now: number,
  pinOnly = false
): Task {
  if (!dateStr || !isFixedRecurring(task)) {
    return {
      ...task,
      sortOrder: nextOrder,
      updatedAt: now,
    };
  }
  const prevLatest = latestDateKey(task.sortOrderByDate);
  const nextByDate = capSortOrderByDate({
    ...(task.sortOrderByDate ?? {}),
    [dateStr]: nextOrder,
  });
  const nextByDateUpdatedAt = capDateTimestamps({
    ...(task.sortOrderByDateUpdatedAt ?? {}),
    [dateStr]: now,
  });
  const updateSeriesDefault = !pinOnly && (!prevLatest || dateStr >= prevLatest);

  return {
    ...task,
    sortOrder: updateSeriesDefault ? nextOrder : task.sortOrder,
    ...(nextByDate ? { sortOrderByDate: nextByDate } : { sortOrderByDate: undefined }),
    ...(nextByDateUpdatedAt
      ? { sortOrderByDateUpdatedAt: nextByDateUpdatedAt }
      : { sortOrderByDateUpdatedAt: undefined }),
    updatedAt: now,
  };
}

/**
 * Find a single moved task in `orderedIds` when all other ordered tasks remain strictly increasing,
 * at most one unordered (`null`) task remains at the tail, and the moved task does not already
 * satisfy strict neighbor bounds. Returns `null` if a full rebalance is needed.
 */
export function findMidpointReorderUpdate(
  existing: (Task | undefined)[],
  orderedIds: string[],
  dateStr?: string,
): { task: Task; nextOrder: number } | null {
  if (orderedIds.length < 2 || existing.some((t) => !t)) return null;
  const tasks = existing as Task[];
  const orderOf = (t: Task) => getEffectiveSortOrderForDate(t, dateStr);

  for (let candidateIdx = 0; candidateIdx < tasks.length; candidateIdx++) {
    let prevOrder = -Infinity;
    let seenNull = false;
    let nullCount = 0;
    let validRest = true;
    for (let j = 0; j < tasks.length; j++) {
      if (j === candidateIdx) continue;
      const ord = orderOf(tasks[j]);
      if (ord == null) {
        seenNull = true;
        nullCount += 1;
        if (nullCount > 1) {
          validRest = false;
          break;
        }
        continue;
      }
      if (seenNull || ord <= prevOrder) {
        validRest = false;
        break;
      }
      prevOrder = ord;
    }
    if (!validRest) continue;

    // Candidate must be placed into an ordered position (not after an unordered tail)
    let hasNullBefore = false;
    for (let j = 0; j < candidateIdx; j++) {
      if (orderOf(tasks[j]) == null) {
        hasNullBefore = true;
        break;
      }
    }
    if (hasNullBefore) continue;

    const leftOrder = candidateIdx > 0 ? orderOf(tasks[candidateIdx - 1]) ?? null : null;
    let rightOrder: number | null = null;
    for (let j = candidateIdx + 1; j < tasks.length; j++) {
      const ord = orderOf(tasks[j]);
      if (ord != null) {
        rightOrder = ord;
        break;
      }
    }

    const moved = tasks[candidateIdx];
    const movedOrder = orderOf(moved);
    if (
      movedOrder != null &&
      (leftOrder == null || movedOrder > leftOrder) &&
      (rightOrder == null || movedOrder < rightOrder)
    ) {
      continue;
    }

    let nextOrder: number | null = null;
    if (leftOrder != null && rightOrder != null) {
      if (rightOrder - leftOrder >= 2) {
        nextOrder = Math.floor((leftOrder + rightOrder) / 2);
      }
    } else if (leftOrder == null && rightOrder != null) {
      nextOrder = rightOrder - 1000;
    } else if (leftOrder != null && rightOrder == null) {
      nextOrder = leftOrder + 1000;
    }

    if (nextOrder != null) {
      if (movedOrder === nextOrder) return null;
      return { task: moved, nextOrder };
    }
  }
  return null;
}

/**
 * Persist a manual task ordering (e.g. after long-press drag-and-drop).
 * Uses midpoint single-task updates when possible and falls back to spaced rebalancing when gaps narrow.
 * When `dateStr` is provided, fixed-interval recurring tasks record per-date overrides in `sortOrderByDate`
 * and carry forward to series-wide `sortOrder` unless a later date override already exists.
 */
export async function reorderTasks(orderedIds: string[], dateStr?: string): Promise<void> {
  if (orderedIds.length === 0) return;
  const now = Date.now();
  const orderOf = (t: Task) => getEffectiveSortOrderForDate(t, dateStr);
  const needsDatePin = (t: Task, ord: number) =>
    Boolean(dateStr && isFixedRecurring(t) && t.sortOrderByDate?.[dateStr] !== ord);

  const updatedCount = await db.transaction('rw', db.tasks, async () => {
    const existing = await db.tasks.bulkGet(orderedIds);
    const alreadyStrictlyIncreasing =
      existing.length > 0 &&
      existing.every((t, idx) => {
        if (!t) return false;
        const ord = orderOf(t);
        if (ord == null || needsDatePin(t, ord)) return false;
        return idx === 0 || ord > orderOf(existing[idx - 1]!)!;
      });
    if (alreadyStrictlyIncreasing) {
      return 0;
    }

    const single = findMidpointReorderUpdate(existing, orderedIds, dateStr);
    if (single) {
      const updates: Task[] = [applyTaskSortOrder(single.task, single.nextOrder, dateStr, now, false)];
      if (dateStr) {
        for (const t of existing) {
          if (!t || t.id === single.task.id) continue;
          const eff = orderOf(t);
          if (eff != null && needsDatePin(t, eff)) {
            updates.push(applyTaskSortOrder(t, eff, dateStr, now, true));
          }
        }
      }
      if (updates.length === 1) {
        await db.tasks.put(updates[0]);
      } else {
        await db.tasks.bulkPut(updates);
      }
      return updates.length;
    }

    const updates: Task[] = [];
    for (let i = 0; i < orderedIds.length; i++) {
      const task = existing[i];
      if (!task) continue;
      const nextOrder = (i + 1) * 1000;
      const eff = orderOf(task);
      if (eff !== nextOrder || needsDatePin(task, nextOrder)) {
        updates.push(applyTaskSortOrder(task, nextOrder, dateStr, now, false));
      }
    }
    if (updates.length > 0) {
      await db.tasks.bulkPut(updates);
    }
    return updates.length;
  });
  recordDiagEvent(
    'reorder',
    `ids=${orderedIds.join(',')}${dateStr ? ` date=${dateStr}` : ''} updated=${updatedCount}`
  );
}

function resolveNonTombstonedTimestamp(
  baseTs: number,
  removed: readonly number[] | undefined,
  dateStr: string
): number {
  if (!removed || removed.length === 0) return baseTs;
  const [, dayEndMs] = getDayBoundsMs(dateStr);
  const removedSet = new Set(removed);
  let ts = baseTs;
  while (removedSet.has(ts) && ts + 1 < dayEndMs) {
    ts += 1;
  }
  return ts;
}

function recordSkippedDateUpdates(
  existing: Record<string, number> | undefined,
  dates: readonly string[],
  ts: number
): Record<string, number> | undefined {
  if (dates.length === 0) {
    return existing && Object.keys(existing).length > 0 ? existing : undefined;
  }
  const next: Record<string, number> = existing ? { ...existing } : {};
  for (const d of dates) {
    next[d] = ts;
  }
  const entries = Object.entries(next).sort(([a], [b]) => a.localeCompare(b));
  const capped = entries.length > MAX_HISTORY ? entries.slice(-MAX_HISTORY) : entries;
  return capped.length > 0 ? Object.fromEntries(capped) : undefined;
}

function changedSkipDates(
  prevSkipped: readonly string[] | undefined,
  nextSkipped: readonly string[]
): string[] {
  const prevSet = new Set(prevSkipped || []);
  const nextSet = new Set(nextSkipped);
  const changed: string[] = [];
  for (const d of prevSet) {
    if (!nextSet.has(d)) changed.push(d);
  }
  for (const d of nextSet) {
    if (!prevSet.has(d)) changed.push(d);
  }
  return changed;
}

function buildCompletionHistoryUpdate(
  task: Pick<Task, 'completionHistory' | 'removedCompletions'>,
  baseTs: number,
  dateStr: string,
  alreadyDone: boolean
): { completionHistory: number[]; removedCompletions?: number[] } {
  const safeTs = alreadyDone
    ? baseTs
    : resolveNonTombstonedTimestamp(baseTs, task.removedCompletions, dateStr);
  const completionHistory = alreadyDone
    ? [...(task.completionHistory || [])]
    : [...(task.completionHistory || []), safeTs].sort((a, b) => a - b);
  const removed = (task.removedCompletions || []).filter((r) => r !== safeTs);
  return {
    completionHistory,
    ...(removed.length > 0 ? { removedCompletions: removed } : { removedCompletions: undefined }),
  };
}

/**
 * Complete a task.
 * - Window periodic: logs completion in completionHistory while keeping dueAt and completedAt null.
 * - Fixed recurring: marks occurrence date completed in completionHistory; resets subtasks.
 * - One-off: sets completedAt; if undated, sets dueAt to the completion date so it converts into a completed calendar task.
 */
export async function completeTask(id: string, dateStr?: string): Promise<Task | null> {
  return db.transaction('rw', db.tasks, async () => {
    const task = await db.tasks.get(id);
    if (!task) {
      recordDiagEvent('complete_missing', `id=${id} date=${dateStr ?? ''}`);
      return null;
    }

    const now = Date.now();
    let updated: Task;

    if (isWindowPeriodic(task) && task.recurrence) {
      const targetDateStr = dateStr || formatDate(new Date(now));
      const ts = completionTimestampForDate(targetDateStr, now);
      const alreadyDone = isCompletedOnDate(task, targetDateStr);
      const historyUpdate = buildCompletionHistoryUpdate(task, ts, targetDateStr, alreadyDone);

      updated = {
        ...task,
        startDate: null,
        dueAt: null,
        completedAt: null,
        ...(task.snoozedUntil != null ? { snoozedUntil: null } : {}),
        ...historyUpdate,
        updatedAt: now,
      };
      recordDiagEvent(
        'complete_window',
        `id=${id} title=${task.title.slice(0, 30)} target=${targetDateStr} already=${alreadyDone} hist=${historyUpdate.completionHistory.length}`
      );
    } else if (isFixedRecurring(task) && task.recurrence) {
      const targetDateStr =
        dateStr || (task.dueAt ? getDueDatePart(task.dueAt) : formatDate(new Date(now)));
      const ts = completionTimestampForDate(targetDateStr, now);
      const alreadyDone = isCompletedOnDate(task, targetDateStr);
      const historyUpdate = buildCompletionHistoryUpdate(task, ts, targetDateStr, alreadyDone);

      // If this date was previously marked skipped, completing it removes it from skippedDates
      const hadSkipped = (task.skippedDates || []).includes(targetDateStr);
      const skipped = (task.skippedDates || []).filter((d) => d !== targetDateStr);
      const removedSkippedDates = hadSkipped
        ? mergeRemovedSkipped(task.removedSkippedDates, [targetDateStr])
        : task.removedSkippedDates;
      const skippedDateUpdatedAt = hadSkipped
        ? recordSkippedDateUpdates(task.skippedDateUpdatedAt, [targetDateStr], now)
        : task.skippedDateUpdatedAt;
      const startDate = task.startDate || getRecurrenceAnchor(task);

      updated = {
        ...task,
        startDate,
        dueAt: task.dueAt ? getDueDatePart(task.dueAt) : targetDateStr,
        completedAt: null,
        ...(task.snoozedUntil != null ? { snoozedUntil: null } : {}),
        ...(task.snoozedFrom != null ? { snoozedFrom: null } : {}),
        ...historyUpdate,
        skippedDates: skipped,
        ...(removedSkippedDates && removedSkippedDates.length > 0
          ? { removedSkippedDates }
          : { removedSkippedDates: undefined }),
        ...(skippedDateUpdatedAt && Object.keys(skippedDateUpdatedAt).length > 0
          ? { skippedDateUpdatedAt }
          : { skippedDateUpdatedAt: undefined }),
        updatedAt: now,
        // Clear stored subtask checks so the next occurrence starts unchecked.
        subtasks: (task.subtasks || []).map((s) => ({ ...s, completed: false })),
      };
      recordDiagEvent(
        'complete_recurring',
        `id=${id} title=${task.title.slice(0, 30)} target=${targetDateStr} already=${alreadyDone} hist=${historyUpdate.completionHistory.length}`
      );
    } else {
      const targetDateStr =
        dateStr || (task.dueAt ? getDueDatePart(task.dueAt) : formatDate(new Date(now)));
      const todayStr = formatDate(new Date(now));
      const safeNow = resolveNonTombstonedTimestamp(now, task.removedCompletions, todayStr);
      const prevHistory = task.completionHistory || [];
      const additions: number[] = [];
      if (dateStr) {
        const compTs = completionTimestampForDate(dateStr, safeNow);
        if (compTs !== safeNow && !isCompletedOnDate(task, dateStr)) {
          additions.push(resolveNonTombstonedTimestamp(compTs, task.removedCompletions, dateStr));
        }
      }
      if (!prevHistory.includes(safeNow)) {
        additions.push(safeNow);
      }
      const history =
        additions.length > 0 ? [...prevHistory, ...additions].sort((a, b) => a - b) : prevHistory;
      const addedSet = new Set(additions);
      const remainingRemoved = (task.removedCompletions || []).filter((r) => !addedSet.has(r));

      updated = {
        ...task,
        dueAt: task.dueAt ? getDueDatePart(task.dueAt) : targetDateStr,
        completedAt: safeNow,
        completionHistory: history,
        ...(remainingRemoved.length > 0
          ? { removedCompletions: remainingRemoved }
          : { removedCompletions: undefined }),
        updatedAt: now,
      };
      delete updated.someday;
      recordDiagEvent(
        'complete_oneoff',
        `id=${id} title=${task.title.slice(0, 30)} due=${updated.dueAt ?? ''}`
      );
    }

    await db.tasks.put(updated);
    return updated;
  });
}

/**
 * Skip a specific scheduled occurrence of a recurring task on `dateStr` (YYYY-MM-DD).
 * Records `dateStr` in `skippedDates` so that date is suppressed without removing earlier or
 * later occurrences. Does not advance the series due date when a future occurrence is skipped.
 */
export async function skipTaskOccurrence(id: string, dateStr: string): Promise<Task | null> {
  return db.transaction('rw', db.tasks, async () => {
    const task = await db.tasks.get(id);
    if (!task) {
      recordDiagEvent('skip_missing', `id=${id} date=${dateStr}`);
      return null;
    }
    if (!isFixedRecurring(task)) {
      return null;
    }

    const now = Date.now();
    const origDate = findRescheduledOrigin(task, dateStr);
    const skipKey = origDate ?? dateStr;

    let nextRescheduled = task.rescheduledDates ? { ...task.rescheduledDates } : undefined;
    if (origDate && nextRescheduled) {
      delete nextRescheduled[origDate];
      if (Object.keys(nextRescheduled).length === 0) {
        nextRescheduled = undefined;
      }
    }

    const existingSkipped = task.skippedDates || [];
    const updatedSkipped = existingSkipped.includes(skipKey)
      ? existingSkipped
      : [...existingSkipped, skipKey];
    const updatedRemovedSkipped = removeFromSkippedTombstones(task.removedSkippedDates, [skipKey]);
    const skippedDateUpdatedAt = recordSkippedDateUpdates(
      task.skippedDateUpdatedAt,
      [skipKey],
      now
    );

    let updatedDueAt = task.dueAt ? getDueDatePart(task.dueAt) : task.dueAt;
    const masterDueDate = task.dueAt ? getDueDatePart(task.dueAt) : null;

    // Only advance task.dueAt if the date being skipped was the master task's current dueAt (or earlier)
    if (masterDueDate && dateStr <= masterDueDate) {
      const nextOccurrence = getSkipOccurrenceDate(
        { ...task, skippedDates: updatedSkipped, rescheduledDates: nextRescheduled },
        dateStr
      );
      if (nextOccurrence) {
        updatedDueAt = nextOccurrence;
      }
    }

    const startDate = task.startDate || getRecurrenceAnchor(task);

    const updated: Task = {
      ...task,
      startDate,
      dueAt: updatedDueAt,
      skippedDates: updatedSkipped,
      ...(updatedRemovedSkipped && updatedRemovedSkipped.length > 0
        ? { removedSkippedDates: updatedRemovedSkipped }
        : { removedSkippedDates: undefined }),
      ...(skippedDateUpdatedAt && Object.keys(skippedDateUpdatedAt).length > 0
        ? { skippedDateUpdatedAt }
        : { skippedDateUpdatedAt: undefined }),
      ...(nextRescheduled ? { rescheduledDates: nextRescheduled } : { rescheduledDates: undefined }),
      updatedAt: now,
    };

    recordDiagEvent(
      'skip_occurrence',
      `id=${id} title=${task.title.slice(0, 30)} skipped=${skipKey} dueAt=${updated.dueAt ?? ''}`
    );

    await db.tasks.put(updated);
    return updated;
  });
}

/**
 * Unskip a previously skipped occurrence of a fixed-interval recurring task,
 * recording a removal tombstone and pulling `dueAt` back if earlier than current `dueAt`.
 */
export async function unskipTaskOccurrence(id: string, dateStr: string): Promise<Task | null> {
  return db.transaction('rw', db.tasks, async () => {
    const task = await db.tasks.get(id);
    if (!task || !isFixedRecurring(task)) {
      return null;
    }
    const existingSkipped = task.skippedDates || [];
    if (!existingSkipped.includes(dateStr)) {
      return task;
    }

    const now = Date.now();
    const updatedSkipped = existingSkipped.filter((d) => d !== dateStr);
    const updatedRemovedSkipped = mergeRemovedSkipped(task.removedSkippedDates, [dateStr]);
    const skippedDateUpdatedAt = recordSkippedDateUpdates(
      task.skippedDateUpdatedAt,
      [dateStr],
      now
    );

    let updatedDueAt = task.dueAt ? getDueDatePart(task.dueAt) : task.dueAt;
    if (task.dueAt) {
      const masterDate = getDueDatePart(task.dueAt);
      if (dateStr < masterDate && !isCompletedOnDate(task, dateStr)) {
        updatedDueAt = dateStr;
      }
    }

    const updated: Task = {
      ...task,
      dueAt: updatedDueAt,
      ...(updatedSkipped.length > 0
        ? { skippedDates: updatedSkipped }
        : { skippedDates: undefined }),
      ...(updatedRemovedSkipped && updatedRemovedSkipped.length > 0
        ? { removedSkippedDates: updatedRemovedSkipped }
        : { removedSkippedDates: undefined }),
      ...(skippedDateUpdatedAt && Object.keys(skippedDateUpdatedAt).length > 0
        ? { skippedDateUpdatedAt }
        : { skippedDateUpdatedAt: undefined }),
      updatedAt: now,
    };

    recordDiagEvent(
      'unskip_occurrence',
      `id=${id} title=${task.title.slice(0, 30)} unskipped=${dateStr} dueAt=${updated.dueAt ?? ''}`
    );

    await db.tasks.put(updated);
    return updated;
  });
}

function mergeRemovedTimestamps(existing: number[] | undefined, removed: number[]): number[] | undefined {
  if (removed.length === 0) return existing;
  const merged = Array.from(new Set([...(existing || []), ...removed])).sort((a, b) => a - b);
  return merged.length > 0 ? merged : undefined;
}

function mergeRemovedSkipped(existing: string[] | undefined, added: string[]): string[] | undefined {
  if (added.length === 0) return existing && existing.length > 0 ? existing : undefined;
  const merged = Array.from(new Set([...(existing || []), ...added])).sort();
  return merged.length > 0 ? merged : undefined;
}

function removeFromSkippedTombstones(
  existing: string[] | undefined,
  activeSkips: string[]
): string[] | undefined {
  if (!existing || existing.length === 0) return undefined;
  const activeSet = new Set(activeSkips);
  const filtered = existing.filter((d) => !activeSet.has(d));
  return filtered.length > 0 ? filtered : undefined;
}

function capRescheduledDates(map: Record<string, string>): Record<string, string> | undefined {
  const entries = Object.entries(map)
    .filter(([k, v]) => k !== v)
    .sort(([a], [b]) => a.localeCompare(b));
  if (entries.length === 0) return undefined;
  const capped = entries.length > MAX_HISTORY ? entries.slice(-MAX_HISTORY) : entries;
  return Object.fromEntries(capped);
}

export interface MoveRecurringResult {
  task: Task;
  previousTask: Task;
}

/**
 * Move only a single occurrence of a fixed-interval recurring task from `fromDate` to `toDate`
 * while preserving the rest of the series (Decision A2 + Decision D1).
 */
export async function moveRecurringOccurrenceOnly(params: {
  id: string;
  fromDate: string;
  toDate: string;
  title?: string;
  notes?: string;
  today?: Date;
}): Promise<MoveRecurringResult | null> {
  return db.transaction('rw', db.tasks, async () => {
    const task = await db.tasks.get(params.id);
    if (!task || !isFixedRecurring(task) || !task.recurrence) {
      return null;
    }

    const previousTask: Task = structuredClone(task);
    const now = Date.now();
    const nextTitle = params.title !== undefined ? params.title : task.title;
    const nextNotes = params.notes !== undefined ? params.notes : task.notes;
    const origDate = findRescheduledOrigin(task, params.fromDate) ?? params.fromDate;
    const startDate = task.startDate || getRecurrenceAnchor(task);

    const nextRescheduled: Record<string, string> = { ...(task.rescheduledDates || {}) };
    let nextSkipped = [...(task.skippedDates || [])];
    const addedTombstones: string[] = [];

    const unskip = (dateStr: string) => {
      if (nextSkipped.includes(dateStr)) {
        nextSkipped = nextSkipped.filter((d) => d !== dateStr);
        addedTombstones.push(dateStr);
      }
    };

    const hasFromSortOverride = task.sortOrderByDate?.[params.fromDate] !== undefined;
    let nextSortOrderByDate = task.sortOrderByDate;
    let nextSortOrderByDateUpdatedAt = task.sortOrderByDateUpdatedAt;
    if (hasFromSortOverride) {
      const clonedByDate = { ...(task.sortOrderByDate || {}) };
      delete clonedByDate[params.fromDate];
      nextSortOrderByDate = capSortOrderByDate(clonedByDate);
      nextSortOrderByDateUpdatedAt = capDateTimestamps({
        ...(task.sortOrderByDateUpdatedAt || {}),
        [params.fromDate]: now,
      });
    }

    if (isCompletedOnDate(task, params.fromDate)) {
      const todayStr = formatDate(params.today ?? new Date(now));
      if (params.toDate > todayStr) {
        return null;
      }

      const [dayStartMs, dayEndMs] = getDayBoundsMs(params.fromDate);
      const removedFromDay: number[] = [];
      const filteredHistory = (task.completionHistory || []).filter((ts) => {
        if (ts >= dayStartMs && ts < dayEndMs) {
          removedFromDay.push(ts);
          return false;
        }
        return true;
      });

      const alreadyCompletedTarget = isCompletedOnDate(
        { ...task, completionHistory: filteredHistory },
        params.toDate
      );
      const combinedRemoved = mergeRemovedTimestamps(task.removedCompletions, removedFromDay);
      const baseToTs = completionTimestampForDate(params.toDate, now);
      const toTs = alreadyCompletedTarget
        ? baseToTs
        : resolveNonTombstonedTimestamp(baseToTs, combinedRemoved, params.toDate);
      const nextHistory = alreadyCompletedTarget
        ? filteredHistory
        : [...filteredHistory, toTs].sort((a, b) => a - b);

      const nextRemovedCompletions = combinedRemoved?.filter((ts) => ts !== toTs);

      const hasCollisionOnTarget =
        taskOccursOnDate(task, params.toDate) &&
        !isSkippedOnDate(task, params.toDate) &&
        !isCompletedOnDate(task, params.toDate);

      if (params.toDate === origDate) {
        delete nextRescheduled[origDate];
        unskip(origDate);
      } else if (hasCollisionOnTarget) {
        delete nextRescheduled[origDate];
        if (!nextSkipped.includes(origDate)) {
          nextSkipped.push(origDate);
        }
      } else {
        nextRescheduled[origDate] = params.toDate;
        unskip(origDate);
        unskip(params.toDate);
      }

      const cappedRescheduled = capRescheduledDates(nextRescheduled);
      const nextRemovedSkipped = removeFromSkippedTombstones(
        mergeRemovedSkipped(task.removedSkippedDates, addedTombstones),
        nextSkipped
      );
      const skippedDateUpdatedAt = recordSkippedDateUpdates(
        task.skippedDateUpdatedAt,
        changedSkipDates(task.skippedDates, nextSkipped),
        now
      );

      const updated: Task = {
        ...task,
        title: nextTitle,
        notes: nextNotes,
        startDate,
        completionHistory: nextHistory,
        ...(nextRemovedCompletions && nextRemovedCompletions.length > 0
          ? { removedCompletions: nextRemovedCompletions }
          : { removedCompletions: undefined }),
        skippedDates: nextSkipped,
        ...(nextRemovedSkipped && nextRemovedSkipped.length > 0
          ? { removedSkippedDates: nextRemovedSkipped }
          : { removedSkippedDates: undefined }),
        ...(skippedDateUpdatedAt && Object.keys(skippedDateUpdatedAt).length > 0
          ? { skippedDateUpdatedAt }
          : { skippedDateUpdatedAt: undefined }),
        ...(cappedRescheduled ? { rescheduledDates: cappedRescheduled } : { rescheduledDates: undefined }),
        ...(nextSortOrderByDate && Object.keys(nextSortOrderByDate).length > 0
          ? { sortOrderByDate: nextSortOrderByDate }
          : { sortOrderByDate: undefined }),
        ...(nextSortOrderByDateUpdatedAt && Object.keys(nextSortOrderByDateUpdatedAt).length > 0
          ? { sortOrderByDateUpdatedAt: nextSortOrderByDateUpdatedAt }
          : { sortOrderByDateUpdatedAt: undefined }),
        updatedAt: now,
      };

      await db.tasks.put(updated);
      recordDiagEvent(
        'move_completion',
        `id=${task.id} from=${params.fromDate} to=${params.toDate}`
      );
      return { task: updated, previousTask };
    }

    const hasCollision =
      taskOccursOnDate(task, params.toDate) &&
      !isSkippedOnDate(task, params.toDate) &&
      !isCompletedOnDate(task, params.toDate);

    if (params.toDate === origDate) {
      delete nextRescheduled[origDate];
      unskip(origDate);
    } else if (hasCollision) {
      delete nextRescheduled[origDate];
      if (!nextSkipped.includes(origDate)) {
        nextSkipped.push(origDate);
      }
    } else {
      nextRescheduled[origDate] = params.toDate;
      unskip(origDate);
      unskip(params.toDate);
    }

    const cappedRescheduled = capRescheduledDates(nextRescheduled);
    const nextRemovedSkipped = removeFromSkippedTombstones(
      mergeRemovedSkipped(task.removedSkippedDates, addedTombstones),
      nextSkipped
    );
    const skippedDateUpdatedAt = recordSkippedDateUpdates(
      task.skippedDateUpdatedAt,
      changedSkipDates(task.skippedDates, nextSkipped),
      now
    );

    const updated: Task = {
      ...task,
      title: nextTitle,
      notes: nextNotes,
      startDate,
      skippedDates: nextSkipped,
      ...(nextRemovedSkipped && nextRemovedSkipped.length > 0
        ? { removedSkippedDates: nextRemovedSkipped }
        : { removedSkippedDates: undefined }),
      ...(skippedDateUpdatedAt && Object.keys(skippedDateUpdatedAt).length > 0
        ? { skippedDateUpdatedAt }
        : { skippedDateUpdatedAt: undefined }),
      ...(cappedRescheduled ? { rescheduledDates: cappedRescheduled } : { rescheduledDates: undefined }),
      ...(nextSortOrderByDate && Object.keys(nextSortOrderByDate).length > 0
        ? { sortOrderByDate: nextSortOrderByDate }
        : { sortOrderByDate: undefined }),
      ...(nextSortOrderByDateUpdatedAt && Object.keys(nextSortOrderByDateUpdatedAt).length > 0
        ? { sortOrderByDateUpdatedAt: nextSortOrderByDateUpdatedAt }
        : { sortOrderByDateUpdatedAt: undefined }),
      updatedAt: now,
    };

    await db.tasks.put(updated);
    recordDiagEvent(
      'move_occurrence',
      `id=${task.id} from=${params.fromDate} to=${params.toDate} orig=${origDate}`
    );
    return { task: updated, previousTask };
  });
}

/**
 * Move the recurring task's schedule forward/backward to `toDate` while preserving all historical
 * occurrences on their original dates via `scheduleHistory` (Decision B3-Single-Task + Decision C1).
 */
export async function moveRecurringSeries(params: {
  id: string;
  fromDate: string;
  toDate: string;
  title?: string;
  notes?: string;
  explicitRecurrence?: RecurrenceRule;
  newTaskPosition?: NewTaskPosition;
}): Promise<MoveRecurringResult | null> {
  return db.transaction('rw', db.tasks, async () => {
    const task = await db.tasks.get(params.id);
    if (!task || !isFixedRecurring(task) || !task.recurrence) {
      return null;
    }

    const previousTask: Task = structuredClone(task);
    const now = Date.now();
    const nextTitle = params.title !== undefined ? params.title : task.title;
    const nextNotes = params.notes !== undefined ? params.notes : task.notes;

    const origFromDate = findRescheduledOrigin(task, params.fromDate) ?? params.fromDate;
    const cutoffDate = params.toDate < origFromDate ? params.toDate : origFromDate;
    const segmentEnd = formatDate(addDays(parseDate(cutoffDate), -1));

    const baseRuleForMove = getRuleActiveOnDate(task, origFromDate) ?? task.recurrence;
    const rawNextRule = params.explicitRecurrence
      ? normalizeRecurrenceForSave(params.explicitRecurrence)!
      : buildSeriesMoveRule(
          baseRuleForMove,
          origFromDate,
          params.toDate,
          task.recurrence.endOnDate,
          task.recurrence.endAfterCount
        ).nextRule;

    const nextScheduleHistory = buildUpdatedScheduleHistory(task, segmentEnd);

    const keptRescheduledMap: Record<string, string> = {};
    for (const [orig, target] of Object.entries(task.rescheduledDates || {})) {
      if (orig <= segmentEnd) {
        keptRescheduledMap[orig] = target;
      }
    }
    const keptRescheduled = capRescheduledDates(keptRescheduledMap);

    const nextSkipped: string[] = [];
    const prunedSkipped: string[] = [];
    for (const d of task.skippedDates || []) {
      if (d <= segmentEnd) {
        nextSkipped.push(d);
      } else {
        prunedSkipped.push(d);
      }
    }
    const nextRemovedSkipped = removeFromSkippedTombstones(
      mergeRemovedSkipped(task.removedSkippedDates, prunedSkipped),
      nextSkipped
    );
    const skippedDateUpdatedAt = recordSkippedDateUpdates(
      task.skippedDateUpdatedAt,
      changedSkipDates(task.skippedDates, nextSkipped),
      now
    );

    const keptSortOrderMap: Record<string, number> = {};
    const prunedSortOrderDates: string[] = [];
    for (const [d, ord] of Object.entries(task.sortOrderByDate || {})) {
      if (d <= segmentEnd) {
        keptSortOrderMap[d] = ord;
      } else {
        prunedSortOrderDates.push(d);
      }
    }
    const keptSortOrderByDate = capSortOrderByDate(keptSortOrderMap);
    const nextSortOrderByDateUpdatedAt =
      prunedSortOrderDates.length > 0
        ? capDateTimestamps({
            ...(task.sortOrderByDateUpdatedAt || {}),
            ...Object.fromEntries(prunedSortOrderDates.map((d) => [d, now])),
          })
        : task.sortOrderByDateUpdatedAt
          ? capDateTimestamps(task.sortOrderByDateUpdatedAt)
          : undefined;

    const nextDueAt = getDueDatePart(params.toDate);
    const otherTasks = (await db.tasks.toArray()).filter((t) => t.id !== task.id);
    const nextSortOrder =
      params.newTaskPosition === 'top'
        ? computeTopSortOrder(otherTasks)
        : await assignBottomSortOrder(otherTasks, { kind: 'dated', dateStr: nextDueAt }, now);

    const updated: Task = {
      ...task,
      title: nextTitle,
      notes: nextNotes,
      startDate: params.toDate,
      dueAt: nextDueAt,
      recurrence: rawNextRule,
      ...(nextScheduleHistory.length > 0
        ? { scheduleHistory: nextScheduleHistory }
        : { scheduleHistory: undefined }),
      ...(keptRescheduled ? { rescheduledDates: keptRescheduled } : { rescheduledDates: undefined }),
      skippedDates: nextSkipped,
      ...(nextRemovedSkipped && nextRemovedSkipped.length > 0
        ? { removedSkippedDates: nextRemovedSkipped }
        : { removedSkippedDates: undefined }),
      ...(skippedDateUpdatedAt && Object.keys(skippedDateUpdatedAt).length > 0
        ? { skippedDateUpdatedAt }
        : { skippedDateUpdatedAt: undefined }),
      sortOrder: nextSortOrder,
      ...(keptSortOrderByDate ? { sortOrderByDate: keptSortOrderByDate } : { sortOrderByDate: undefined }),
      ...(nextSortOrderByDateUpdatedAt
        ? { sortOrderByDateUpdatedAt: nextSortOrderByDateUpdatedAt }
        : { sortOrderByDateUpdatedAt: undefined }),
      updatedAt: now,
    };

    await db.tasks.put(updated);
    recordDiagEvent(
      'move_series',
      `id=${task.id} from=${params.fromDate} to=${params.toDate} segments=${nextScheduleHistory.length}`
    );
    return { task: updated, previousTask };
  });
}

async function restoreSnapshotInTx(
  previousTask: Task,
  currentTask: Task | undefined,
  now: number
): Promise<Task> {
  const live = await db.tasks.get(previousTask.id);
  const prevHistory = previousTask.completionHistory || [];
  const prevHistorySet = new Set(prevHistory);
  const currentSources = [live, currentTask].filter((t): t is Task => Boolean(t));

  const addedCompletions: number[] = [];
  let knownRemoved = previousTask.removedCompletions;
  for (const src of currentSources) {
    for (const ts of src.completionHistory || []) {
      if (!prevHistorySet.has(ts)) addedCompletions.push(ts);
    }
    if (src.removedCompletions?.length) {
      knownRemoved = mergeRemovedTimestamps(knownRemoved, src.removedCompletions);
    }
  }
  const allKnownRemoved = mergeRemovedTimestamps(knownRemoved, addedCompletions);

  const restoredHistory = prevHistory
    .map((ts) => {
      if (!allKnownRemoved || !allKnownRemoved.includes(ts)) return ts;
      return resolveNonTombstonedTimestamp(ts, allKnownRemoved, formatDate(new Date(ts)));
    })
    .sort((a, b) => a - b);
  const restoredSet = new Set(restoredHistory);
  const mergedRemovedCompletions = allKnownRemoved?.filter((ts) => !restoredSet.has(ts));

  const prevSkippedSet = new Set(previousTask.skippedDates || []);
  const addedSkipped: string[] = [];
  for (const src of currentSources) {
    for (const d of src.skippedDates || []) {
      if (!prevSkippedSet.has(d)) addedSkipped.push(d);
    }
  }
  const mergedRemovedSkipped = removeFromSkippedTombstones(
    mergeRemovedSkipped(previousTask.removedSkippedDates, addedSkipped),
    previousTask.skippedDates || []
  );

  const currentSkippedRef = live?.skippedDates ?? currentTask?.skippedDates;
  const flippedSkipped = changedSkipDates(currentSkippedRef, previousTask.skippedDates || []);
  let mergedSkippedUpdatedAt = previousTask.skippedDateUpdatedAt
    ? { ...previousTask.skippedDateUpdatedAt }
    : undefined;
  for (const src of [currentTask, live]) {
    if (src?.skippedDateUpdatedAt) {
      for (const [k, v] of Object.entries(src.skippedDateUpdatedAt)) {
        if (!mergedSkippedUpdatedAt) mergedSkippedUpdatedAt = {};
        if (!mergedSkippedUpdatedAt[k] || v > mergedSkippedUpdatedAt[k]) {
          mergedSkippedUpdatedAt[k] = v;
        }
      }
    }
  }
  mergedSkippedUpdatedAt = recordSkippedDateUpdates(mergedSkippedUpdatedAt, flippedSkipped, now);

  let mergedSortOrderUpdatedAt = previousTask.sortOrderByDateUpdatedAt
    ? { ...previousTask.sortOrderByDateUpdatedAt }
    : undefined;
  for (const src of [currentTask, live]) {
    if (src?.sortOrderByDateUpdatedAt) {
      for (const [k, v] of Object.entries(src.sortOrderByDateUpdatedAt)) {
        if (!mergedSortOrderUpdatedAt) mergedSortOrderUpdatedAt = {};
        if (!mergedSortOrderUpdatedAt[k] || v > mergedSortOrderUpdatedAt[k]) {
          mergedSortOrderUpdatedAt[k] = v;
        }
      }
    }
  }
  const sortOrderCompareRef = live?.sortOrderByDate ?? currentTask?.sortOrderByDate;
  const sortOrderChangedKeys = new Set<string>([
    ...Object.keys(previousTask.sortOrderByDate || {}),
    ...Object.keys(sortOrderCompareRef || {}),
  ]);
  for (const k of sortOrderChangedKeys) {
    if (previousTask.sortOrderByDate?.[k] !== sortOrderCompareRef?.[k]) {
      if (!mergedSortOrderUpdatedAt) mergedSortOrderUpdatedAt = {};
      mergedSortOrderUpdatedAt[k] = Math.max(now, (mergedSortOrderUpdatedAt[k] ?? 0) + 1);
    }
  }
  const restoredSortOrderByDate = previousTask.sortOrderByDate
    ? capSortOrderByDate(previousTask.sortOrderByDate)
    : undefined;
  const restoredSortOrderByDateUpdatedAt = mergedSortOrderUpdatedAt
    ? capDateTimestamps(mergedSortOrderUpdatedAt)
    : undefined;

  const hadSnoozedUntil =
    previousTask.snoozedUntil === undefined &&
    (live?.snoozedUntil != null || currentTask?.snoozedUntil != null);
  const hadSnoozedFrom =
    previousTask.snoozedFrom === undefined &&
    (live?.snoozedFrom != null || currentTask?.snoozedFrom != null);

  const restored: Task = {
    ...previousTask,
    deletedAt: previousTask.deletedAt ?? null,
    completionHistory: restoredHistory,
    ...(mergedRemovedCompletions && mergedRemovedCompletions.length > 0
      ? { removedCompletions: mergedRemovedCompletions }
      : { removedCompletions: undefined }),
    ...(mergedRemovedSkipped && mergedRemovedSkipped.length > 0
      ? { removedSkippedDates: mergedRemovedSkipped }
      : { removedSkippedDates: undefined }),
    ...(mergedSkippedUpdatedAt && Object.keys(mergedSkippedUpdatedAt).length > 0
      ? { skippedDateUpdatedAt: mergedSkippedUpdatedAt }
      : { skippedDateUpdatedAt: undefined }),
    ...(restoredSortOrderByDate
      ? { sortOrderByDate: restoredSortOrderByDate }
      : { sortOrderByDate: undefined }),
    ...(restoredSortOrderByDateUpdatedAt
      ? { sortOrderByDateUpdatedAt: restoredSortOrderByDateUpdatedAt }
      : { sortOrderByDateUpdatedAt: undefined }),
    ...(hadSnoozedUntil ? { snoozedUntil: null } : {}),
    ...(hadSnoozedFrom ? { snoozedFrom: null } : {}),
    updatedAt: Math.max(now, (live?.updatedAt ?? 0) + 1),
  };
  await db.tasks.put(restored);
  recordDiagEvent('restore_snapshot', `id=${restored.id}`);
  return restored;
}

/**
 * Restore a prior task snapshot (for Undo), updating CRDT tombstones and sync-safe snooze clears
 * so undone changes do not resurrect on Google Drive sync.
 */
export async function restoreTaskSnapshot(
  previousTask: Task,
  currentTask?: Task
): Promise<Task> {
  return db.transaction('rw', db.tasks, async () => {
    return restoreSnapshotInTx(previousTask, currentTask, Date.now());
  });
}

/**
 * Atomically restore multiple task snapshots (for Undo after bulk snooze/unsnooze).
 */
export async function restoreTaskSnapshots(
  pairs: ReadonlyArray<{ previousTask: Task; currentTask?: Task }>
): Promise<Task[]> {
  if (pairs.length === 0) return [];
  return db.transaction('rw', db.tasks, async () => {
    const now = Date.now();
    const results: Task[] = [];
    for (const pair of pairs) {
      results.push(await restoreSnapshotInTx(pair.previousTask, pair.currentTask, now));
    }
    return results;
  });
}

export async function undoCompleteUndatedTask(
  id: string,
  options?: { restoreSomeday?: boolean }
): Promise<Task | null> {
  return db.transaction('rw', db.tasks, async () => {
    const task = await db.tasks.get(id);
    if (!task) return null;

    const now = Date.now();
    const compDate = task.completedAt ? formatDate(new Date(task.completedAt)) : null;
    const prevHistory = task.completionHistory || [];
    const removed: number[] = [];
    const history = prevHistory.filter((ts) => {
      const match =
        ts === task.completedAt || (compDate != null && formatDate(new Date(ts)) === compDate);
      if (match) removed.push(ts);
      return !match;
    });
    const removedCompletions = mergeRemovedTimestamps(task.removedCompletions, removed);

    const updated: Task = {
      ...task,
      dueAt: null,
      ...(options?.restoreSomeday ? { someday: true } : {}),
      completedAt: null,
      completionHistory: history,
      ...(removedCompletions ? { removedCompletions } : { removedCompletions: undefined }),
      updatedAt: now,
    };
    if (!options?.restoreSomeday) {
      delete updated.someday;
    }
    await db.tasks.put(updated);
    return updated;
  });
}

export async function uncompleteTask(id: string, dateStr?: string): Promise<Task | null> {
  return db.transaction('rw', db.tasks, async () => {
    const task = await db.tasks.get(id);
    if (!task) return null;

    const now = Date.now();
    let history = task.completionHistory || [];
    const removed: number[] = [];
    let targetDateStr: string | undefined = dateStr;

    if (!isWindowPeriodic(task) && !isFixedRecurring(task)) {
      removed.push(...history);
      history = [];
    } else {
      if (isWindowPeriodic(task)) {
        targetDateStr = dateStr || formatDate(new Date(now));
      } else if (isFixedRecurring(task) && task.recurrence) {
        targetDateStr =
          dateStr || (task.dueAt ? getDueDatePart(task.dueAt) : formatDate(new Date(now)));
      }

      if (targetDateStr) {
        const [dayStartMs, dayEndMs] = getDayBoundsMs(targetDateStr);
        history = history.filter((ts) => {
          if (ts >= dayStartMs && ts < dayEndMs) {
            removed.push(ts);
            return false;
          }
          return true;
        });
      }
    }

    const todayStr = formatDate(new Date(now));
    let nextRecurrence = task.recurrence;
    if (
      isFixedRecurring(task) &&
      task.recurrence?.endOnDate &&
      targetDateStr &&
      targetDateStr < todayStr &&
      task.recurrence.endOnDate === targetDateStr
    ) {
      const latestMs = getLatestCompletionMs({ completionHistory: history });
      const fallbackBeforeStart = formatDate(addDays(parseDate(getRecurrenceAnchor(task)), -1));
      nextRecurrence = {
        ...task.recurrence,
        endOnDate: latestMs != null ? formatDate(new Date(latestMs)) : fallbackBeforeStart,
      };
    }

    const removedCompletions = mergeRemovedTimestamps(task.removedCompletions, removed);

    const updated: Task = {
      ...task,
      ...(nextRecurrence !== undefined ? { recurrence: nextRecurrence } : {}),
      completedAt: null,
      completionHistory: history,
      ...(removedCompletions ? { removedCompletions } : { removedCompletions: undefined }),
      updatedAt: now,
    };
    recordDiagEvent(
      'uncomplete',
      `id=${id} title=${task.title.slice(0, 30)} date=${dateStr ?? ''}`
    );
    await db.tasks.put(updated);
    return updated;
  });
}

export async function logTaskCompletion(id: string, dateStr: string): Promise<Task | null> {
  return db.transaction('rw', db.tasks, async () => {
    const task = await db.tasks.get(id);
    if (!task) return null;

    const now = Date.now();
    const ts = completionTimestampForDate(dateStr, now);
    const alreadyDone = isCompletedOnDate(task, dateStr);
    const historyUpdate = buildCompletionHistoryUpdate(task, ts, dateStr, alreadyDone);

    const todayStr = formatDate(new Date(now));
    const updated: Task = {
      ...task,
      ...(isWindowPeriodic(task) ? { dueAt: null, startDate: null } : {}),
      ...(isWindowPeriodic(task) && task.snoozedUntil != null && dateStr >= todayStr
        ? { snoozedUntil: null }
        : {}),
      ...historyUpdate,
      updatedAt: now,
    };
    await db.tasks.put(updated);
    return updated;
  });
}

/**
 * Snooze (until `YYYY-MM-DD`) or unsnooze (`null`) a single recurring task.
 */
export async function setTaskSnoozedUntil(
  id: string,
  snoozedUntil: string | null,
  todayStr?: string
): Promise<{ task: Task; previousTask: Task } | null> {
  return db.transaction('rw', db.tasks, async () => {
    const task = await db.tasks.get(id);
    if (!task || task.deletedAt || !task.recurrence) return null;

    const now = Date.now();
    const today = todayStr || formatDate(new Date(now));
    const normalized = snoozedUntil == null ? null : normalizeSnoozedDate(snoozedUntil) ?? null;
    if (snoozedUntil != null && !normalized) return null;

    const patch = buildSnoozePatchForTask(task, normalized, today);
    const updated: Task = {
      ...task,
      ...patch,
      updatedAt: Math.max(now, task.updatedAt + 1),
    };
    await db.tasks.put(updated);
    recordDiagEvent('snooze_task', `id=${id} until=${normalized ?? 'clear'}`);
    return { task: updated, previousTask: task };
  });
}

/**
 * Snooze all active recurring tasks until `snoozedUntil`, preserving any existing later snooze dates.
 */
export async function snoozeAllRecurringTasks(
  snoozedUntil: string,
  todayStr?: string
): Promise<{ updatedTasks: Task[]; previousTasks: Task[] }> {
  return db.transaction('rw', db.tasks, async () => {
    const now = Date.now();
    const today = todayStr || formatDate(new Date(now));
    const normalized = normalizeSnoozedDate(snoozedUntil);
    if (!normalized || normalized <= today) {
      return { updatedTasks: [], previousTasks: [] };
    }
    const todayDate = parseDate(today);
    const allTasks = await db.tasks.toArray();
    const updatedTasks: Task[] = [];
    const previousTasks: Task[] = [];

    for (const t of allTasks) {
      if (t.deletedAt || !t.recurrence) continue;
      if (isWindowPeriodic(t)) {
        if (isWindowStopped(t, todayDate)) continue;
      } else if (isFixedRecurring(t)) {
        if (isRecurrenceFinished(t, todayDate)) continue;
      } else {
        continue;
      }
      if (t.snoozedUntil && t.snoozedUntil >= normalized) continue;

      const patch = buildSnoozePatchForTask(t, normalized, today);
      previousTasks.push(t);
      updatedTasks.push({
        ...t,
        ...patch,
        updatedAt: Math.max(now, t.updatedAt + 1),
      });
    }

    if (updatedTasks.length > 0) {
      await db.tasks.bulkPut(updatedTasks);
      recordDiagEvent('snooze_all', `count=${updatedTasks.length} until=${normalized}`);
    }
    return { updatedTasks, previousTasks };
  });
}

/**
 * Clear active snoozes on all currently snoozed recurring tasks.
 */
export async function unsnoozeAllTasks(
  todayStr?: string
): Promise<{ updatedTasks: Task[]; previousTasks: Task[] }> {
  return db.transaction('rw', db.tasks, async () => {
    const now = Date.now();
    const today = todayStr || formatDate(new Date(now));
    const todayDate = parseDate(today);
    const allTasks = await db.tasks.toArray();
    const updatedTasks: Task[] = [];
    const previousTasks: Task[] = [];

    for (const t of allTasks) {
      if (!isTaskActivelySnoozed(t, todayDate)) continue;
      const patch = buildSnoozePatchForTask(t, null, today);
      previousTasks.push(t);
      updatedTasks.push({
        ...t,
        ...patch,
        updatedAt: Math.max(now, t.updatedAt + 1),
      });
    }

    if (updatedTasks.length > 0) {
      await db.tasks.bulkPut(updatedTasks);
      recordDiagEvent('unsnooze_all', `count=${updatedTasks.length}`);
    }
    return { updatedTasks, previousTasks };
  });
}

export async function removeTaskCompletion(id: string, timestamp: number): Promise<Task | null> {
  return db.transaction('rw', db.tasks, async () => {
    const task = await db.tasks.get(id);
    if (!task) return null;

    const now = Date.now();
    const history = (task.completionHistory || []).filter((ts) => ts !== timestamp);
    const removedCompletions = mergeRemovedTimestamps(task.removedCompletions, [timestamp]);

    const updated: Task = {
      ...task,
      completionHistory: history,
      ...(removedCompletions ? { removedCompletions } : {}),
      updatedAt: now,
    };
    await db.tasks.put(updated);
    return updated;
  });
}

/**
 * Move a completed item's completion date without modifying its due date (`dueAt`).
 * Preserves CRDT `removedCompletions` tombstones for any replaced completion timestamps.
 */
export async function updateTaskCompletionDate(
  id: string,
  fromDateStr: string | null,
  toDateStr: string
): Promise<Task | null> {
  return db.transaction('rw', db.tasks, async () => {
    const task = await db.tasks.get(id);
    if (!task || !toDateStr) return null;

    const now = Date.now();
    let updated: Task;

    if (!isWindowPeriodic(task) && !isFixedRecurring(task)) {
      if (!task.completedAt) return null;
      const currentCompDate = formatDate(new Date(task.completedAt));
      if (currentCompDate === toDateStr) return task;

      const [targetStartMs, targetEndMs] = getDayBoundsMs(toDateStr);
      const prevHistory = task.completionHistory || [];
      const existingOnTarget = prevHistory.find((ts) => ts >= targetStartMs && ts < targetEndMs);
      const nextTs =
        existingOnTarget ??
        resolveNonTombstonedTimestamp(
          completionTimestampForDate(toDateStr, now),
          task.removedCompletions,
          toDateStr
        );

      const removed = prevHistory.filter((ts) => ts !== nextTs);
      if (task.completedAt !== nextTs && !removed.includes(task.completedAt)) {
        removed.push(task.completedAt);
      }
      const baseRemoved = (task.removedCompletions || []).filter((r) => r !== nextTs);
      const removedCompletions = mergeRemovedTimestamps(baseRemoved, removed);

      updated = {
        ...task,
        completedAt: nextTs,
        completionHistory: [nextTs],
        ...(removedCompletions && removedCompletions.length > 0
          ? { removedCompletions }
          : { removedCompletions: undefined }),
        updatedAt: now,
      };
    } else {
      if (!fromDateStr || fromDateStr === toDateStr) return task;
      const [fromStartMs, fromEndMs] = getDayBoundsMs(fromDateStr);
      const removed: number[] = [];
      const remaining = (task.completionHistory || []).filter((ts) => {
        if (ts >= fromStartMs && ts < fromEndMs) {
          removed.push(ts);
          return false;
        }
        return true;
      });
      if (removed.length === 0) return task;

      const [toStartMs, toEndMs] = getDayBoundsMs(toDateStr);
      const hasTarget = remaining.some((ts) => ts >= toStartMs && ts < toEndMs);
      let addedTs: number | null = null;
      let nextHistory: number[];
      if (hasTarget) {
        nextHistory = remaining;
      } else {
        addedTs = resolveNonTombstonedTimestamp(
          completionTimestampForDate(toDateStr, now),
          task.removedCompletions,
          toDateStr
        );
        nextHistory = [...remaining, addedTs].sort((a, b) => a - b);
      }

      const baseRemoved =
        addedTs != null
          ? (task.removedCompletions || []).filter((r) => r !== addedTs)
          : task.removedCompletions;
      const removedCompletions = mergeRemovedTimestamps(baseRemoved, removed);

      let skipPatch: Partial<Task> = {};
      if (isFixedRecurring(task) && (task.skippedDates || []).includes(toDateStr)) {
        const nextSkipped = (task.skippedDates || []).filter((d) => d !== toDateStr);
        const nextRemovedSkipped = mergeRemovedSkipped(task.removedSkippedDates, [toDateStr]);
        const nextSkippedDateUpdatedAt = recordSkippedDateUpdates(
          task.skippedDateUpdatedAt,
          [toDateStr],
          now
        );
        skipPatch = {
          skippedDates: nextSkipped,
          ...(nextRemovedSkipped && nextRemovedSkipped.length > 0
            ? { removedSkippedDates: nextRemovedSkipped }
            : { removedSkippedDates: undefined }),
          ...(nextSkippedDateUpdatedAt && Object.keys(nextSkippedDateUpdatedAt).length > 0
            ? { skippedDateUpdatedAt: nextSkippedDateUpdatedAt }
            : { skippedDateUpdatedAt: undefined }),
        };
      }

      updated = {
        ...task,
        completedAt: null,
        completionHistory: nextHistory,
        ...(removedCompletions && removedCompletions.length > 0
          ? { removedCompletions }
          : { removedCompletions: undefined }),
        ...skipPatch,
        updatedAt: now,
      };
    }

    recordDiagEvent(
      'update_completion_date',
      `id=${id} from=${fromDateStr ?? ''} to=${toDateStr}`
    );
    await db.tasks.put(updated);
    return updated;
  });
}

export async function stopRecurringTask(
  id: string
): Promise<{ task: Task; previousEndOnDate: string | null } | null> {
  return db.transaction('rw', db.tasks, async () => {
    const task = await db.tasks.get(id);
    if (!task || !task.recurrence) return null;

    const now = Date.now();
    const previousEndOnDate = task.recurrence.endOnDate ?? null;
    const latestMs = getLatestCompletionMs(task);
    const stopDate =
      latestMs != null ? formatDate(new Date(latestMs)) : formatDate(addDays(new Date(now), -1));

    const updated: Task = {
      ...task,
      recurrence: {
        ...task.recurrence,
        endOnDate: stopDate,
      },
      updatedAt: now,
    };
    await db.tasks.put(updated);
    recordDiagEvent('stop_recurring', `id=${id} endOnDate=${stopDate}`);
    return { task: updated, previousEndOnDate };
  });
}

export async function setTaskEndOnDate(
  id: string,
  endOnDate: string | null
): Promise<Task | null> {
  return db.transaction('rw', db.tasks, async () => {
    const task = await db.tasks.get(id);
    if (!task || !task.recurrence) return null;

    const now = Date.now();
    const updated: Task = {
      ...task,
      recurrence: {
        ...task.recurrence,
        endOnDate,
      },
      updatedAt: now,
    };
    await db.tasks.put(updated);
    return updated;
  });
}

export async function softDeleteTask(id: string): Promise<Task | null> {
  return db.transaction('rw', db.tasks, async () => {
    const task = await db.tasks.get(id);
    if (!task) return null;

    const now = Date.now();
    const titleSnippet = task.title.slice(0, 30);
    const updated = toTombstone(task, now);
    await db.tasks.put(updated);
    recordDiagEvent('delete_task', `id=${id} title=${titleSnippet}`);
    return updated;
  });
}
