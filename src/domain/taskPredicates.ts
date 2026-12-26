import type { IntervalUnit, RecurrenceRule, Task } from '../types/task';
import { formatDate, getDayBoundsMs, getDueDatePart, normalizeSnoozedDate } from './dateUtils';

export function isRecurring(task: Pick<Task, 'recurrence'>): boolean {
  return !!task.recurrence;
}

/**
 * Annual calendar-window routine. It stays off the calendar grid.
 * Custom lists it under Recurring while the window is open; Recurring lists it with the other routines.
 * Matches `type === 'annual_window'` with at least one configured annual window.
 */
export function isAnnualWindow(task: Pick<Task, 'recurrence'>): boolean {
  const rule = task.recurrence;
  return (
    !!rule &&
    rule.type === 'annual_window' &&
    Array.isArray(rule.annualWindows) &&
    rule.annualWindows.length > 0
  );
}

/**
 * Approximate periodic routine. It stays off the calendar grid.
 * Custom lists it under Recurring while the window is open; Recurring lists it with the other routines.
 * Matches `type === 'after_completion'` (legacy rules normalized to a tight [N, N] window),
 * `type === 'annual_window'`, or any rule with `maxIntervalValue >= intervalValue`.
 */
export function isWindowPeriodic(task: Pick<Task, 'recurrence'>): boolean {
  const rule = task.recurrence;
  if (!rule) return false;
  if (rule.type === 'after_completion') return true;
  if (isAnnualWindow(task)) return true;
  return rule.maxIntervalValue != null && rule.maxIntervalValue >= rule.intervalValue;
}

/** Calendar-bound fixed-interval recurring task. */
export function isFixedRecurring(task: Pick<Task, 'recurrence'>): boolean {
  return !!task.recurrence && task.recurrence.type !== 'annual_window' && !isWindowPeriodic(task);
}

/** Far-future / uncommitted task belonging in the Someday view. */
export function isSomedayTask(task: Pick<Task, 'someday' | 'dueAt' | 'recurrence'>): boolean {
  return Boolean(task.someday) && !task.dueAt && !task.recurrence;
}

/** Undated one-time task belonging in the Soon view (and the Custom view's Soon section). */
export function isSoonTask(task: Pick<Task, 'dueAt' | 'recurrence' | 'someday'>): boolean {
  return !task.dueAt && !task.recurrence && !task.someday;
}

export function getWindowBounds(rule: RecurrenceRule): {
  min: number;
  max: number;
  unit: IntervalUnit;
} {
  const min = Math.max(1, Math.floor(rule.intervalValue || 1));
  const rawMax = rule.maxIntervalValue;
  const max =
    rawMax != null && Number.isFinite(rawMax) && rawMax >= min ? Math.floor(rawMax) : min;
  return { min, max, unit: rule.intervalUnit };
}

export function getLatestCompletionMs(task: Pick<Task, 'completionHistory'>): number | null {
  const history = task.completionHistory;
  if (!history || history.length === 0) return null;
  let maxTs = history[0];
  for (let i = 1; i < history.length; i++) {
    if (history[i] > maxTs) maxTs = history[i];
  }
  return maxTs;
}

/**
 * Latest completion timestamp falling on or before the local calendar date `maxDateStr` (YYYY-MM-DD).
 * Ignores future-dated completion records so clock skew or timezone shifts do not skew schedules.
 */
export function getLatestCompletionMsOnOrBefore(
  task: Pick<Task, 'completionHistory'>,
  maxDateStr: string
): number | null {
  const history = task.completionHistory;
  if (!history || history.length === 0) return null;
  const [, dayEndMs] = getDayBoundsMs(maxDateStr);
  let maxTs: number | null = null;
  for (let i = 0; i < history.length; i++) {
    const ts = history[i];
    if (ts < dayEndMs && (maxTs === null || ts > maxTs)) {
      maxTs = ts;
    }
  }
  return maxTs;
}

/** Whether a fixed recurring task is currently inside an active snooze period (`todayStr < snoozedUntil`). */
export function isFixedTaskActivelySnoozed(
  task: Pick<Task, 'recurrence' | 'snoozedUntil' | 'deletedAt'>,
  todayStr: string
): boolean {
  if (task.deletedAt || !isFixedRecurring(task)) return false;
  const snoozedUntil = normalizeSnoozedDate(task.snoozedUntil);
  return Boolean(snoozedUntil && todayStr < snoozedUntil);
}

/**
 * Whether a specific calendar date on a fixed recurring task is suppressed by a pause range `[snoozedFrom, snoozedUntil)`.
 * Completed dates remain visible.
 */
export function isFixedOccurrenceSnoozed(
  task: Pick<Task, 'recurrence' | 'snoozedFrom' | 'snoozedUntil' | 'completionHistory' | 'deletedAt'>,
  dateStr: string
): boolean {
  if (task.deletedAt || !isFixedRecurring(task)) return false;
  const snoozedFrom = normalizeSnoozedDate(task.snoozedFrom);
  const snoozedUntil = normalizeSnoozedDate(task.snoozedUntil);
  if (!snoozedFrom || !snoozedUntil || snoozedFrom >= snoozedUntil) return false;
  if (dateStr < snoozedFrom || dateStr >= snoozedUntil) return false;
  return !isCompletedOnDate(task, dateStr);
}

const INTERVAL_UNIT_DAYS: Record<IntervalUnit, number> = {
  days: 1,
  weeks: 7,
  months: 30.4375,
  years: 365.25,
};

/**
 * Approximate cycle length in days for a fixed-interval recurrence rule,
 * used to place overdue fixed tasks on the same relative scale as window tasks.
 */
export function getFixedIntervalCycleDays(rule: RecurrenceRule): number {
  const interval = Math.max(1, Math.floor(rule.intervalValue || 1));
  if (rule.weekdays && rule.weekdays.length > 0) {
    const uniqueDays = new Set(rule.weekdays).size;
    return Math.max(1, (interval * 7) / uniqueDays);
  }
  return interval * INTERVAL_UNIT_DAYS[rule.intervalUnit];
}

export function isCompleted(task: Pick<Task, 'completedAt' | 'recurrence'>): boolean {
  return !!task.completedAt;
}

const completedDateSetCache = new WeakMap<
  object,
  { history: readonly number[] | undefined; length: number; set: Set<string> }
>();

const skippedDateSetCache = new WeakMap<
  object,
  { skipped: readonly string[] | undefined; length: number; set: Set<string> }
>();

/**
 * Set of YYYY-MM-DD local calendar dates present in `task.completionHistory`.
 * Reused for the same task object until that history array changes, so a month
 * grid or overdue scan does not reformat every timestamp once per day.
 */
export function getCompletedDateSet(task: Pick<Task, 'completionHistory'>): Set<string> {
  const history = task.completionHistory;
  const length = history?.length ?? 0;
  const cached = completedDateSetCache.get(task);
  if (cached && cached.history === history && cached.length === length) return cached.set;

  const set = new Set<string>();
  if (history) {
    for (const ts of history) set.add(formatDate(new Date(ts)));
  }
  completedDateSetCache.set(task, { history, length, set });
  return set;
}

/**
 * Return the completion timestamp for `task` on `dateStr` (YYYY-MM-DD), or null if not completed on that day.
 */
export function getCompletionTimestampOnDate(
  task: Pick<Task, 'completionHistory' | 'completedAt' | 'recurrence' | 'dueAt'>,
  dateStr: string
): number | null {
  const [dayStartMs, dayEndMs] = getDayBoundsMs(dateStr);
  const history = task.completionHistory || [];
  for (let i = history.length - 1; i >= 0; i--) {
    const ts = history[i];
    if (ts >= dayStartMs && ts < dayEndMs) {
      return ts;
    }
  }
  if (!task.recurrence && task.completedAt) {
    if (
      (task.dueAt && getDueDatePart(task.dueAt) === dateStr) ||
      (task.completedAt >= dayStartMs && task.completedAt < dayEndMs)
    ) {
      return task.completedAt;
    }
  }
  return null;
}

/** Whether `task` is marked completed for the specific calendar date `dateStr` (YYYY-MM-DD). */
export function isCompletedOnDate(
  task: Pick<Task, 'completionHistory' | 'completedAt' | 'recurrence' | 'dueAt'>,
  dateStr: string
): boolean {
  if (getCompletedDateSet(task).has(dateStr)) return true;
  if (!task.recurrence && task.completedAt) {
    if (task.dueAt && getDueDatePart(task.dueAt) === dateStr) return true;
    const [dayStartMs, dayEndMs] = getDayBoundsMs(dateStr);
    if (task.completedAt >= dayStartMs && task.completedAt < dayEndMs) return true;
  }
  return false;
}

export function getSkippedDateSet(task: Pick<Task, 'skippedDates'>): Set<string> {
  const skipped = task.skippedDates;
  const length = skipped?.length ?? 0;
  const cached = skippedDateSetCache.get(task);
  if (cached && cached.skipped === skipped && cached.length === length) return cached.set;

  const set = new Set<string>(skipped);
  skippedDateSetCache.set(task, { skipped, length, set });
  return set;
}

/** Whether `task` has had its occurrence skipped for `dateStr` (YYYY-MM-DD). */
export function isSkippedOnDate(
  task: Pick<Task, 'skippedDates'>,
  dateStr: string
): boolean {
  if (!task.skippedDates || task.skippedDates.length === 0) return false;
  return getSkippedDateSet(task).has(dateStr);
}
