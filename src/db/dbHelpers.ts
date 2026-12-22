import type { Task } from '../types/task';
import { getDayBoundsMs } from '../domain/dateUtils';
import { getWindowBounds, isWindowPeriodic } from '../domain/taskPredicates';
import { sanitizeAnnualWindow } from '../domain/annualWindow';
import { MAX_HISTORY } from '../sync/syncConstants';

export function toTombstone(task: Task, now: number): Task {
  return {
    id: task.id,
    title: '',
    completionHistory: [],
    createdAt: task.createdAt,
    updatedAt: now,
    deletedAt: now,
  };
}

export function capDateKeyedMap<V>(
  map: Record<string, V>,
  predicate: (key: string, value: V) => boolean
): Record<string, V> | undefined {
  const entries = Object.entries(map)
    .filter(([k, v]) => predicate(k, v))
    .sort(([a], [b]) => a.localeCompare(b));
  if (entries.length === 0) return undefined;
  const capped = entries.length > MAX_HISTORY ? entries.slice(-MAX_HISTORY) : entries;
  return Object.fromEntries(capped);
}

export function capSortOrderByDate(map: Record<string, number>): Record<string, number> | undefined {
  return capDateKeyedMap(map, (_, v) => typeof v === 'number' && Number.isFinite(v));
}

export function capDateTimestamps(map: Record<string, number>): Record<string, number> | undefined {
  return capDateKeyedMap(map, (_, v) => typeof v === 'number' && Number.isFinite(v) && v > 0);
}

export function capRescheduledDates(map: Record<string, string>): Record<string, string> | undefined {
  return capDateKeyedMap(map, (k, v) => k !== v);
}

export function resolveNonTombstonedTimestamp(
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

export function recordSkippedDateUpdates(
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

export function changedSkipDates(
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

export function mergeRemovedTimestamps(existing: number[] | undefined, removed: number[]): number[] | undefined {
  if (removed.length === 0) return existing;
  const merged = Array.from(new Set([...(existing || []), ...removed])).sort((a, b) => a - b);
  return merged.length > 0 ? merged : undefined;
}

export function mergeRemovedSkipped(existing: string[] | undefined, added: string[]): string[] | undefined {
  if (added.length === 0) return existing && existing.length > 0 ? existing : undefined;
  const merged = Array.from(new Set([...(existing || []), ...added])).sort();
  return merged.length > 0 ? merged : undefined;
}

export function removeFromSkippedTombstones(
  existing: string[] | undefined,
  activeSkips: string[]
): string[] | undefined {
  if (!existing || existing.length === 0) return undefined;
  const activeSet = new Set(activeSkips);
  const filtered = existing.filter((d) => !activeSet.has(d));
  return filtered.length > 0 ? filtered : undefined;
}

export function buildCompletionHistoryUpdate(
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

export function normalizeRecurrenceForSave(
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
