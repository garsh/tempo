import type {
  RecurrenceRule,
  RecurrenceScheduleSegment,
  Task,
  Weekday,
} from '../types/task';
import {
  addDays,
  clampMonthDay,
  formatDate,
  getDueDatePart,
  localDaysBetween,
  nextMonthDayAfter,
  normalizeSnoozedDate,
  parseDate,
  startOfDay,
} from './dateUtils';
import {
  getCompletedDateSet,
  getCompletionTimestampOnDate,
  getSkippedDateSet,
  isCompleted,
  isCompletedOnDate,
  isFixedOccurrenceSnoozed,
  isFixedRecurring,
  isFixedTaskActivelySnoozed,
  isSkippedOnDate,
  isWindowPeriodic,
} from './taskPredicates';
import { getWindowProgress, isWindowStopped } from './windowProgress';

/**
 * Whether the recurrence has already ended (no more occurrences should be scheduled).
 */
export function isRecurrenceFinished(
  task: Pick<Task, 'recurrence' | 'completionHistory' | 'dueAt'> &
    Partial<
      Pick<
        Task,
        | 'completedAt'
        | 'startDate'
        | 'createdAt'
        | 'deletedAt'
        | 'skippedDates'
        | 'rescheduledDates'
        | 'scheduleHistory'
        | 'snoozedFrom'
        | 'snoozedUntil'
      >
    >,
  referenceDate: Date = new Date()
): boolean {
  if (!task.recurrence) return true;
  if (isWindowPeriodic(task)) {
    return isWindowStopped(task, referenceDate);
  }
  const rule = task.recurrence;
  if (rule.endAfterCount != null && rule.endAfterCount > 0) {
    if (getCompletedDateSet(task).size >= rule.endAfterCount) return true;
  }
  const effectiveEnd = getEffectiveEndOnDate(task);
  if (effectiveEnd) {
    const synthetic: Task = {
      id: '',
      title: '',
      createdAt: task.createdAt ?? 0,
      updatedAt: 0,
      completionHistory: task.completionHistory ?? [],
      recurrence: task.recurrence,
      dueAt: task.dueAt ?? null,
      startDate: task.startDate ?? null,
      completedAt: task.completedAt ?? null,
      deletedAt: task.deletedAt ?? null,
      skippedDates: task.skippedDates,
      rescheduledDates: task.rescheduledDates,
      scheduleHistory: task.scheduleHistory,
      snoozedFrom: task.snoozedFrom,
      snoozedUntil: task.snoozedUntil,
    };
    if (getNextUncompletedOccurrenceDate(synthetic, referenceDate) === null) {
      return true;
    }
  }
  return false;
}

/** Whether any recurring task (window-periodic or fixed) is actively snoozed as of `now`. */
export function isTaskActivelySnoozed(task: Task, now: Date = new Date()): boolean {
  if (task.deletedAt || !task.recurrence) return false;
  if (isWindowPeriodic(task)) {
    if (isWindowStopped(task, now)) return false;
    return getWindowProgress(task, now)?.stage === 'snoozed';
  }
  if (isFixedRecurring(task)) {
    if (isRecurrenceFinished(task, now)) return false;
    return isFixedTaskActivelySnoozed(task, formatDate(startOfDay(now)));
  }
  return false;
}

type EndAfterCountCacheEntry = {
  rule: RecurrenceRule;
  endAfterCount: number;
  anchorStr: string;
  earliestStart: string;
  scheduleHistory: readonly RecurrenceScheduleSegment[] | undefined;
  rescheduledDates: Readonly<Record<string, string>> | undefined;
  history: readonly number[] | undefined;
  historyLength: number;
  skippedDates: readonly string[] | undefined;
  skippedLength: number;
  scannedThrough: string | null;
  uncompletedCount: number;
  cutoffDateStr: string | null;
};

const endAfterCountCache = new WeakMap<object, EndAfterCountCacheEntry>();

/**
 * If `targetDateStr` is the rescheduled target of an earlier/original occurrence, returns that original YYYY-MM-DD key;
 * otherwise returns null.
 */
export function findRescheduledOrigin(
  task: Pick<Task, 'rescheduledDates'>,
  targetDateStr: string
): string | null {
  if (!task.rescheduledDates) return null;
  for (const [orig, target] of Object.entries(task.rescheduledDates)) {
    if (target === targetDateStr && orig !== target) {
      return orig;
    }
  }
  return null;
}

/**
 * Return the recurrence rule active on `dateStr` (checking historical scheduleHistory segments first).
 */
export function getRuleActiveOnDate(
  task: Pick<
    Task,
    'startDate' | 'dueAt' | 'createdAt' | 'completionHistory' | 'recurrence' | 'scheduleHistory'
  >,
  dateStr: string
): RecurrenceRule | null {
  if (task.scheduleHistory && task.scheduleHistory.length > 0) {
    for (const seg of task.scheduleHistory) {
      if (dateStr >= seg.startDate && dateStr <= seg.endDate) {
        return seg.recurrence;
      }
    }
  }
  return task.recurrence ?? null;
}

/**
 * Earliest base schedule start date across `scheduleHistory` segments and the active recurrence anchor.
 */
function getEarliestBaseStart(
  task: Pick<Task, 'startDate' | 'dueAt' | 'createdAt' | 'completionHistory' | 'scheduleHistory'>
): string {
  let minStr = getRecurrenceAnchor(task);
  if (task.scheduleHistory) {
    for (const seg of task.scheduleHistory) {
      if (seg.startDate && seg.startDate < minStr) {
        minStr = seg.startDate;
      }
    }
  }
  return minStr;
}

/**
 * Earliest calendar date where `task` could appear, accounting for `scheduleHistory` and `rescheduledDates`.
 */
export function getEarliestOccurrenceBound(
  task: Pick<
    Task,
    'startDate' | 'dueAt' | 'createdAt' | 'completionHistory' | 'scheduleHistory' | 'rescheduledDates'
  >
): string {
  let minStr = getEarliestBaseStart(task);
  if (task.rescheduledDates) {
    for (const target of Object.values(task.rescheduledDates)) {
      if (target && target < minStr) {
        minStr = target;
      }
    }
  }
  return minStr;
}

/**
 * Effective end date (YYYY-MM-DD), extended when a scheduled occurrence on or before `endOnDate`
 * was moved past `endOnDate` via `rescheduledDates`.
 */
export function getEffectiveEndOnDate(
  task: Pick<Task, 'recurrence' | 'rescheduledDates'>
): string | null {
  const endOnDate = task.recurrence?.endOnDate;
  if (!endOnDate) return null;
  let maxEnd = endOnDate;
  if (task.rescheduledDates) {
    for (const [orig, target] of Object.entries(task.rescheduledDates)) {
      if (orig <= endOnDate && target > maxEnd) {
        maxEnd = target;
      }
    }
  }
  return maxEnd;
}

/**
 * Inception/start date (YYYY-MM-DD) for a recurring task.
 * Prioritizes task.startDate so that skipping occurrences or advancing dueAt does not
 * retroactively wipe out earlier uncompleted occurrences from the calendar.
 * Falls back to earliest completed date if earlier than current dueAt, or dueAt/createdAt.
 */
export function getRecurrenceAnchor(
  task: Pick<Task, 'startDate' | 'dueAt' | 'createdAt' | 'completionHistory'>
): string {
  if (task.startDate) return task.startDate;
  const duePart = task.dueAt ? getDueDatePart(task.dueAt) : null;

  if (task.completionHistory && task.completionHistory.length > 0) {
    let minTs = task.completionHistory[0];
    for (let i = 1; i < task.completionHistory.length; i++) {
      if (task.completionHistory[i] < minTs) minTs = task.completionHistory[i];
    }
    const earliestComp = formatDate(new Date(minTs));
    if (!duePart || earliestComp < duePart) {
      return earliestComp;
    }
  }

  return duePart || formatDate(new Date(task.createdAt));
}

function getIsoWeekStart(date: Date): Date {
  return addDays(date, -((date.getDay() + 6) % 7));
}

function scheduleMatchesDate(
  rule: RecurrenceRule,
  baseStr: string,
  dateStr: string,
  anchorStr: string
): boolean {
  if (dateStr < baseStr) return false;
  const baseDate = parseDate(baseStr);
  const targetDate = parseDate(dateStr);
  const interval = Math.max(1, rule.intervalValue || 1);

  if (rule.weekdays && rule.weekdays.length > 0) {
    if (!rule.weekdays.includes(targetDate.getDay() as Weekday)) return false;
    const intervalWeeks = rule.intervalUnit === 'weeks' ? interval : 1;
    if (intervalWeeks <= 1) return true;

    let firstMatch: Date | null = null;
    for (let i = 0; i < 7; i++) {
      const candidate = addDays(baseDate, i);
      if (rule.weekdays.includes(candidate.getDay() as Weekday)) {
        firstMatch = candidate;
        break;
      }
    }
    if (!firstMatch || targetDate < firstMatch) return false;

    const weekAnchor = getIsoWeekStart(firstMatch);
    const daysSinceAnchor = localDaysBetween(weekAnchor, targetDate);
    return daysSinceAnchor >= 0 && Math.floor(daysSinceAnchor / 7) % intervalWeeks === 0;
  }

  if (rule.intervalUnit === 'days') {
    const daysDiff = localDaysBetween(baseDate, targetDate);
    return daysDiff >= 0 && daysDiff % interval === 0;
  }

  if (rule.intervalUnit === 'weeks') {
    const daysDiff = localDaysBetween(baseDate, targetDate);
    return daysDiff >= 0 && daysDiff % (interval * 7) === 0;
  }

  if (rule.intervalUnit === 'months') {
    if (rule.monthDay == null && dateStr === anchorStr) return true;
    const desiredDay =
      rule.monthDay != null ? Math.max(1, Math.min(31, rule.monthDay)) : baseDate.getDate();
    const expectedInTarget = clampMonthDay(
      targetDate.getFullYear(),
      targetDate.getMonth(),
      desiredDay
    );
    if (targetDate.getDate() !== expectedInTarget.getDate()) return false;
    const candidateInBaseMonth = clampMonthDay(
      baseDate.getFullYear(),
      baseDate.getMonth(),
      desiredDay
    );
    const firstCycleDate =
      candidateInBaseMonth >= baseDate
        ? candidateInBaseMonth
        : nextMonthDayAfter(baseDate, desiredDay, 1);
    if (targetDate < firstCycleDate) return false;
    const monthsDiff =
      (targetDate.getFullYear() - firstCycleDate.getFullYear()) * 12 +
      (targetDate.getMonth() - firstCycleDate.getMonth());
    return monthsDiff >= 0 && monthsDiff % interval === 0;
  }

  if (rule.intervalUnit === 'years') {
    const expected = clampMonthDay(targetDate.getFullYear(), baseDate.getMonth(), baseDate.getDate());
    if (
      targetDate.getMonth() !== expected.getMonth() ||
      targetDate.getDate() !== expected.getDate()
    ) {
      return false;
    }
    const yearsDiff = targetDate.getFullYear() - baseDate.getFullYear();
    return yearsDiff >= 0 && yearsDiff % interval === 0;
  }

  return false;
}

/**
 * Whether `dateStr` matches the task's base recurring schedule (prior `scheduleHistory` segments
 * or the current recurrence rule from `getRecurrenceAnchor`), ignoring single-occurrence overrides.
 */
function baseScheduleMatchesDate(
  task: Pick<
    Task,
    'startDate' | 'dueAt' | 'recurrence' | 'completionHistory' | 'createdAt' | 'scheduleHistory'
  >,
  dateStr: string
): boolean {
  const rule = task.recurrence;
  if (!rule) return false;
  if (task.scheduleHistory && task.scheduleHistory.length > 0) {
    for (const seg of task.scheduleHistory) {
      if (dateStr >= seg.startDate && dateStr <= seg.endDate) {
        return scheduleMatchesDate(seg.recurrence, seg.startDate, dateStr, seg.startDate);
      }
    }
  }
  const anchorStr = getRecurrenceAnchor(task);
  if (dateStr < anchorStr) return false;
  return scheduleMatchesDate(rule, anchorStr, dateStr, anchorStr);
}

function nextScheduleMatchInSegment(
  rule: RecurrenceRule,
  baseStr: string,
  fromStr: string
): string | null {
  const effectiveFromStr = fromStr > baseStr ? fromStr : baseStr;
  const baseDate = parseDate(baseStr);
  const fromDate = parseDate(effectiveFromStr);
  if (Number.isNaN(baseDate.getTime()) || Number.isNaN(fromDate.getTime())) return null;

  const formatBounded = (cand: Date): string | null => {
    if (Number.isNaN(cand.getTime()) || cand.getFullYear() > 9999) return null;
    return formatDate(cand);
  };

  const interval = Math.max(1, rule.intervalValue || 1);

  if (rule.weekdays && rule.weekdays.length > 0) {
    let firstMatch: Date | null = null;
    for (let i = 0; i < 7; i++) {
      const cand = addDays(baseDate, i);
      if (rule.weekdays.includes(cand.getDay() as Weekday)) {
        firstMatch = cand;
        break;
      }
    }
    if (!firstMatch) return null;
    if (fromDate <= firstMatch) return formatBounded(firstMatch);

    const intervalWeeks = rule.intervalUnit === 'weeks' ? interval : 1;
    if (intervalWeeks <= 1) {
      for (let i = 0; i < 7; i++) {
        const cand = addDays(fromDate, i);
        if (rule.weekdays.includes(cand.getDay() as Weekday)) {
          return formatBounded(cand);
        }
      }
      return null;
    }

    const weekAnchor = getIsoWeekStart(firstMatch);
    const daysSinceAnchor = localDaysBetween(weekAnchor, fromDate);
    const w = Math.floor(daysSinceAnchor / 7);
    if (w % intervalWeeks === 0) {
      const blockEndOffset = (w + 1) * 7 - 1;
      for (let offset = daysSinceAnchor; offset <= blockEndOffset; offset++) {
        const cand = addDays(weekAnchor, offset);
        if (rule.weekdays.includes(cand.getDay() as Weekday)) {
          return formatBounded(cand);
        }
      }
    }

    const nextActiveWeek = (Math.floor(w / intervalWeeks) + 1) * intervalWeeks;
    for (let k = 0; k < 7; k++) {
      const cand = addDays(weekAnchor, nextActiveWeek * 7 + k);
      if (rule.weekdays.includes(cand.getDay() as Weekday)) {
        return formatBounded(cand);
      }
    }
    return null;
  }

  if (rule.intervalUnit === 'days') {
    const daysDiff = localDaysBetween(baseDate, fromDate);
    const rem = daysDiff % interval;
    const delta = rem === 0 ? 0 : interval - rem;
    return formatBounded(addDays(fromDate, delta));
  }

  if (rule.intervalUnit === 'weeks') {
    const step = interval * 7;
    const daysDiff = localDaysBetween(baseDate, fromDate);
    const rem = daysDiff % step;
    const delta = rem === 0 ? 0 : step - rem;
    return formatBounded(addDays(fromDate, delta));
  }

  if (rule.intervalUnit === 'months') {
    const desiredDay =
      rule.monthDay != null ? Math.max(1, Math.min(31, rule.monthDay)) : baseDate.getDate();
    const candidateInBaseMonth = clampMonthDay(
      baseDate.getFullYear(),
      baseDate.getMonth(),
      desiredDay
    );
    const firstCycleDate =
      candidateInBaseMonth >= baseDate
        ? candidateInBaseMonth
        : nextMonthDayAfter(baseDate, desiredDay, 1);
    if (fromDate <= firstCycleDate) return formatBounded(firstCycleDate);

    const monthsDiff =
      (fromDate.getFullYear() - firstCycleDate.getFullYear()) * 12 +
      (fromDate.getMonth() - firstCycleDate.getMonth());
    const rem = monthsDiff % interval;
    let k = rem === 0 ? monthsDiff : monthsDiff + (interval - rem);
    let cand = clampMonthDay(
      firstCycleDate.getFullYear(),
      firstCycleDate.getMonth() + k,
      desiredDay
    );
    if (cand.getFullYear() > 9999) return null;
    if (cand < fromDate) {
      k += interval;
      cand = clampMonthDay(
        firstCycleDate.getFullYear(),
        firstCycleDate.getMonth() + k,
        desiredDay
      );
    }
    return formatBounded(cand);
  }

  if (rule.intervalUnit === 'years') {
    const yearsDiff = fromDate.getFullYear() - baseDate.getFullYear();
    const rem = yearsDiff % interval;
    let k = rem === 0 ? yearsDiff : yearsDiff + (interval - rem);
    let cand = clampMonthDay(baseDate.getFullYear() + k, baseDate.getMonth(), baseDate.getDate());
    if (cand.getFullYear() > 9999) return null;
    if (cand < fromDate) {
      k += interval;
      cand = clampMonthDay(baseDate.getFullYear() + k, baseDate.getMonth(), baseDate.getDate());
    }
    return formatBounded(cand);
  }

  return null;
}

function nextBaseScheduleDateOnOrAfter(
  task: Pick<
    Task,
    'startDate' | 'dueAt' | 'recurrence' | 'completionHistory' | 'createdAt' | 'scheduleHistory'
  >,
  fromStr: string
): string | null {
  const rule = task.recurrence;
  if (!rule) return null;

  let best: string | null = null;
  const pickEarlier = (cand: string | null) => {
    if (cand && (!best || cand < best)) {
      best = cand;
    }
  };

  if (task.scheduleHistory && task.scheduleHistory.length > 0) {
    for (const seg of task.scheduleHistory) {
      if (seg.endDate < fromStr) continue;
      let probe = fromStr > seg.startDate ? fromStr : seg.startDate;
      for (let guard = 0; guard < 100 && probe <= seg.endDate; guard++) {
        const hit = nextScheduleMatchInSegment(seg.recurrence, seg.startDate, probe);
        if (!hit || hit > seg.endDate) break;
        if (baseScheduleMatchesDate(task, hit)) {
          pickEarlier(hit);
          break;
        }
        const shadow = task.scheduleHistory.find((s) => hit >= s.startDate && hit <= s.endDate);
        const jumpBase = shadow ? shadow.endDate : hit;
        const nextProbe = formatDate(addDays(parseDate(jumpBase), 1));
        probe = nextProbe > hit ? nextProbe : formatDate(addDays(parseDate(hit), 1));
      }
    }
  }

  const anchorStr = getRecurrenceAnchor(task);
  let probe = fromStr > anchorStr ? fromStr : anchorStr;
  for (let guard = 0; guard < 100; guard++) {
    const hit = nextScheduleMatchInSegment(rule, anchorStr, probe);
    if (!hit) break;
    const shadow = task.scheduleHistory?.find((s) => hit >= s.startDate && hit <= s.endDate);
    if (!shadow) {
      pickEarlier(hit);
      break;
    }
    const nextProbe = formatDate(addDays(parseDate(shadow.endDate), 1));
    probe = nextProbe > hit ? nextProbe : formatDate(addDays(parseDate(hit), 1));
  }

  return best;
}

function passesEndAfterCount(
  task: Pick<
    Task,
    | 'startDate'
    | 'dueAt'
    | 'recurrence'
    | 'completionHistory'
    | 'createdAt'
    | 'skippedDates'
    | 'rescheduledDates'
    | 'scheduleHistory'
  >,
  baseDateStr: string,
  completedDates: Set<string>
): boolean {
  const rule = task.recurrence;
  if (!rule || rule.endAfterCount == null || rule.endAfterCount <= 0) return true;

  const remaining = rule.endAfterCount - completedDates.size;
  if (remaining <= 0) return false;

  const anchorStr = getRecurrenceAnchor(task);
  const earliestStart = getEarliestBaseStart(task);
  const history = task.completionHistory;
  const historyLength = history?.length ?? 0;
  const skippedDates = task.skippedDates;
  const skippedLength = skippedDates?.length ?? 0;
  const scheduleHistory = task.scheduleHistory;
  const rescheduledDates = task.rescheduledDates;

  let entry = endAfterCountCache.get(task);
  if (
    !entry ||
    entry.rule !== rule ||
    entry.endAfterCount !== rule.endAfterCount ||
    entry.anchorStr !== anchorStr ||
    entry.earliestStart !== earliestStart ||
    entry.scheduleHistory !== scheduleHistory ||
    entry.rescheduledDates !== rescheduledDates ||
    entry.history !== history ||
    entry.historyLength !== historyLength ||
    entry.skippedDates !== skippedDates ||
    entry.skippedLength !== skippedLength
  ) {
    entry = {
      rule,
      endAfterCount: rule.endAfterCount,
      anchorStr,
      earliestStart,
      scheduleHistory,
      rescheduledDates,
      history,
      historyLength,
      skippedDates,
      skippedLength,
      scannedThrough: null,
      uncompletedCount: 0,
      cutoffDateStr: null,
    };
    endAfterCountCache.set(task, entry);
  }

  if (entry.cutoffDateStr !== null) {
    return baseDateStr <= entry.cutoffDateStr;
  }
  if (entry.scannedThrough !== null && baseDateStr <= entry.scannedThrough) {
    return true;
  }

  const skippedSet = getSkippedDateSet(task);
  let probeStr = entry.scannedThrough
    ? formatDate(addDays(parseDate(entry.scannedThrough), 1))
    : earliestStart;

  for (let steps = 0; steps < 100_000 && probeStr <= baseDateStr; steps++) {
    const dStr = nextBaseScheduleDateOnOrAfter(task, probeStr);
    if (!dStr || dStr > baseDateStr) {
      entry.scannedThrough = baseDateStr;
      break;
    }
    entry.scannedThrough = dStr;
    const effectiveDate = rescheduledDates?.[dStr] ?? dStr;
    if (
      !completedDates.has(dStr) &&
      !completedDates.has(effectiveDate) &&
      !skippedSet.has(dStr) &&
      !skippedSet.has(effectiveDate)
    ) {
      entry.uncompletedCount++;
      if (entry.uncompletedCount === remaining) {
        entry.cutoffDateStr = dStr;
        return baseDateStr <= dStr;
      }
    }
    probeStr = formatDate(addDays(parseDate(dStr), 1));
  }

  return true;
}

/**
 * Whether `task` occurs on the local calendar date `dateStr` (YYYY-MM-DD).
 * Returns true for every scheduled repeat day as well as any day already in `completionHistory`.
 */
export function taskOccursOnDate(
  task: Pick<Task, 'startDate' | 'dueAt' | 'recurrence' | 'completionHistory' | 'createdAt' | 'deletedAt'> &
    Partial<Pick<Task, 'skippedDates' | 'rescheduledDates' | 'scheduleHistory'>>,
  dateStr: string
): boolean {
  if (task.deletedAt) return false;
  if (!task.recurrence) {
    return !!task.dueAt && getDueDatePart(task.dueAt) === dateStr;
  }
  if (isWindowPeriodic(task)) {
    return false;
  }

  const rule = task.recurrence;
  const completedDates = getCompletedDateSet(task);
  if (completedDates.has(dateStr)) return true;

  if (rule.endAfterCount != null && rule.endAfterCount > 0 && completedDates.size >= rule.endAfterCount) {
    return false;
  }

  const rescheduledOrigin = findRescheduledOrigin(task, dateStr);
  if (rescheduledOrigin) {
    if (rule.endOnDate && rescheduledOrigin > rule.endOnDate) return false;
    if (!baseScheduleMatchesDate(task, rescheduledOrigin)) return false;
    if (rule.endAfterCount != null && rule.endAfterCount > 0) {
      return passesEndAfterCount(task, rescheduledOrigin, completedDates);
    }
    return true;
  }

  if (
    task.rescheduledDates &&
    Object.prototype.hasOwnProperty.call(task.rescheduledDates, dateStr) &&
    task.rescheduledDates[dateStr] !== dateStr
  ) {
    return false;
  }

  if (rule.endOnDate && dateStr > rule.endOnDate) return false;
  if (!baseScheduleMatchesDate(task, dateStr)) return false;

  if (rule.endAfterCount != null && rule.endAfterCount > 0) {
    return passesEndAfterCount(task, dateStr, completedDates);
  }

  return true;
}

/**
 * Resolve the effective `sortOrder` for a task on `dateStr` (YYYY-MM-DD):
 * fixed-interval recurring tasks check `sortOrderByDate[dateStr]` first and fall back to series-wide `sortOrder`.
 */
export function getEffectiveSortOrderForDate(
  task: Pick<Task, 'recurrence' | 'sortOrder' | 'sortOrderByDate'>,
  dateStr?: string | null
): number | undefined {
  if (dateStr && isFixedRecurring(task) && task.sortOrderByDate) {
    const perDate = task.sortOrderByDate[dateStr];
    if (typeof perDate === 'number' && Number.isFinite(perDate)) {
      return perDate;
    }
  }
  return task.sortOrder;
}

/**
 * Project a task onto a specific calendar date `dateStr` (YYYY-MM-DD)
 * and set `completedAt` based on whether that particular day was completed.
 */
export function projectTaskForDate(task: Task, dateStr: string): Task {
  if (isWindowPeriodic(task)) {
    const compTs = getCompletionTimestampOnDate(task, dateStr);
    return {
      ...task,
      dueAt: null,
      completedAt: compTs,
    };
  }
  if (task.recurrence) {
    const compTs = getCompletionTimestampOnDate(task, dateStr);
    return {
      ...task,
      dueAt: dateStr,
      completedAt: compTs,
      sortOrder: getEffectiveSortOrderForDate(task, dateStr),
    };
  }
  if (!task.dueAt) {
    return task;
  }
  return task.dueAt === dateStr ? task : { ...task, dueAt: dateStr };
}

function findNextUncompletedForward(
  task: Task,
  startDate: Date
): string | null {
  const rule = task.recurrence;
  if (!rule) return null;

  const startStr = formatDate(startDate);
  const effectiveEnd = getEffectiveEndOnDate(task);

  let bestRescheduled: string | null = null;
  if (task.rescheduledDates) {
    const targets = Array.from(
      new Set(
        Object.entries(task.rescheduledDates)
          .filter(
            ([orig, target]) =>
              orig !== target &&
              target >= startStr &&
              (!effectiveEnd || target <= effectiveEnd)
          )
          .map(([, target]) => target)
      )
    ).sort();
    for (const target of targets) {
      if (
        !isCompletedOnDate(task, target) &&
        !isSkippedOnDate(task, target) &&
        !isFixedOccurrenceSnoozed(task, target) &&
        taskOccursOnDate(task, target)
      ) {
        bestRescheduled = target;
        break;
      }
    }
  }

  let bestBase: string | null = null;
  let probeStr = startStr;
  for (let steps = 0; steps < 5000; steps++) {
    const dStr = nextBaseScheduleDateOnOrAfter(task, probeStr);
    if (!dStr) break;
    if (rule.endOnDate && dStr > rule.endOnDate) break;
    if (effectiveEnd && dStr > effectiveEnd) break;
    if (bestRescheduled && dStr >= bestRescheduled) break;

    const movedTo = task.rescheduledDates?.[dStr];
    if (movedTo && movedTo !== dStr) {
      probeStr = formatDate(addDays(parseDate(dStr), 1));
      continue;
    }
    if (isCompletedOnDate(task, dStr) || isSkippedOnDate(task, dStr) || isFixedOccurrenceSnoozed(task, dStr)) {
      probeStr = formatDate(addDays(parseDate(dStr), 1));
      continue;
    }
    if (taskOccursOnDate(task, dStr)) {
      bestBase = dStr;
      break;
    }
    break;
  }

  if (bestRescheduled && bestBase) {
    return bestRescheduled < bestBase ? bestRescheduled : bestBase;
  }
  return bestRescheduled ?? bestBase;
}

/**
 * Latest open occurrence strictly before `windowStartStr`.
 * The caller already scanned that day through yesterday.
 */
function latestOpenOccurrenceBefore(
  task: Task,
  notBeforeStr: string,
  windowStartStr: string
): string | null {
  if (notBeforeStr >= windowStartStr) return null;
  let lo = parseDate(notBeforeStr);
  let hi = addDays(parseDate(windowStartStr), -1);

  let best: string | null = null;
  for (let steps = 0; steps < 48 && lo.getTime() <= hi.getTime(); steps++) {
    const span = localDaysBetween(lo, hi);
    const mid = span > 0 ? addDays(lo, Math.floor(span / 2)) : lo;
    const hit = findNextUncompletedForward(task, mid);
    if (hit && hit < windowStartStr) {
      best = hit;
      const next = addDays(parseDate(hit), 1);
      if (next.getTime() <= lo.getTime()) break;
      lo = next;
    } else if (mid.getTime() <= lo.getTime()) {
      break;
    } else {
      hi = addDays(mid, -1);
    }
  }
  return best;
}

/**
 * Find the most recent uncompleted, unskipped, unsnoozed occurrence strictly before `fromDate`
 * for a fixed recurring task—even if today itself is open or completed.
 */
export function getLatestOverdueOccurrenceDate(
  task: Task,
  fromDate: Date = new Date()
): string | null {
  if (task.deletedAt || isWindowPeriodic(task) || !task.recurrence) return null;

  const today = startOfDay(fromDate);
  const todayStr = formatDate(today);
  if (isFixedTaskActivelySnoozed(task, todayStr)) return null;

  const earliestStr = getEarliestOccurrenceBound(task);
  if (earliestStr >= todayStr) return null;

  const completedDates = getCompletedDateSet(task);
  let latestPastCompletedStr: string | null = null;
  for (const c of completedDates) {
    if (c < todayStr && (!latestPastCompletedStr || c > latestPastCompletedStr)) {
      latestPastCompletedStr = c;
    }
  }

  const earliestDate = parseDate(earliestStr);
  const minLookback = addDays(today, -365);
  const windowStart = earliestDate > minLookback ? earliestDate : minLookback;
  let stoppedOnCompletion = false;
  for (let cursor = addDays(today, -1); cursor >= windowStart; cursor = addDays(cursor, -1)) {
    const dStr = formatDate(cursor);
    if (completedDates.has(dStr) || (latestPastCompletedStr && dStr <= latestPastCompletedStr)) {
      stoppedOnCompletion = true;
      break;
    }
    if (
      !isSkippedOnDate(task, dStr) &&
      !isFixedOccurrenceSnoozed(task, dStr) &&
      taskOccursOnDate(task, dStr)
    ) {
      return dStr;
    }
  }

  if (!stoppedOnCompletion) {
    const notBeforeStr = latestPastCompletedStr
      ? formatDate(addDays(parseDate(latestPastCompletedStr), 1))
      : earliestStr;
    return latestOpenOccurrenceBefore(task, notBeforeStr, formatDate(windowStart));
  }

  return null;
}

/**
 * Find the next (or currently overdue) uncompleted occurrence date (YYYY-MM-DD) for `task`,
 * relative to `fromDate`. Returns null if the task is completed or its recurrence has ended.
 */
export function getNextUncompletedOccurrenceDate(
  task: Task,
  fromDate: Date = new Date()
): string | null {
  if (task.deletedAt) return null;
  if (isWindowPeriodic(task)) return null;
  if (!task.recurrence) {
    if (isCompleted(task) || !task.dueAt) return null;
    return getDueDatePart(task.dueAt);
  }

  const today = startOfDay(fromDate);
  const todayStr = formatDate(today);
  const earliestStr = getEarliestOccurrenceBound(task);

  if (isFixedTaskActivelySnoozed(task, todayStr)) {
    const snoozedUntil = normalizeSnoozedDate(task.snoozedUntil)!;
    const forwardStartStr = earliestStr > snoozedUntil ? earliestStr : snoozedUntil;
    return findNextUncompletedForward(task, parseDate(forwardStartStr));
  }

  if (
    !isCompletedOnDate(task, todayStr) &&
    !isSkippedOnDate(task, todayStr) &&
    !isFixedOccurrenceSnoozed(task, todayStr) &&
    taskOccursOnDate(task, todayStr)
  ) {
    return todayStr;
  }

  const completedDates = getCompletedDateSet(task);
  let latestCompletedStr: string | null = null;
  for (const c of completedDates) {
    if (!latestCompletedStr || c > latestCompletedStr) latestCompletedStr = c;
  }

  if (!isCompletedOnDate(task, todayStr) && !isSkippedOnDate(task, todayStr) && earliestStr < todayStr) {
    const earliestDate = parseDate(earliestStr);
    const minLookback = addDays(today, -365);
    const windowStart = earliestDate > minLookback ? earliestDate : minLookback;
    let stoppedOnCompletion = false;
    for (let cursor = addDays(today, -1); cursor >= windowStart; cursor = addDays(cursor, -1)) {
      const dStr = formatDate(cursor);
      if (completedDates.has(dStr) || (latestCompletedStr && dStr <= latestCompletedStr)) {
        stoppedOnCompletion = true;
        break;
      }
      if (
        !isCompletedOnDate(task, dStr) &&
        !isSkippedOnDate(task, dStr) &&
        !isFixedOccurrenceSnoozed(task, dStr) &&
        taskOccursOnDate(task, dStr)
      ) {
        return dStr;
      }
    }
    // A miss older than a year is outside this walk. That is normal for a
    // multi-year interval, and for a short interval whose recent days are closed.
    if (!stoppedOnCompletion) {
      const notBeforeStr = latestCompletedStr
        ? formatDate(addDays(parseDate(latestCompletedStr), 1))
        : earliestStr;
      const older = latestOpenOccurrenceBefore(task, notBeforeStr, formatDate(windowStart));
      if (older) return older;
    }
  }

  const startForward = earliestStr > todayStr ? parseDate(earliestStr) : addDays(today, 1);
  return findNextUncompletedForward(task, startForward);
}

/**
 * Calculates the next occurrence date for a recurring task after skipping the current one.
 * If referenceDateStr is given, skips that occurrence and returns the next scheduled date.
 * Returns null if the task does not recur or has reached its end condition.
 */
export function getSkipOccurrenceDate(
  task: Task,
  referenceDateStr?: string
): string | null {
  if (!isFixedRecurring(task) || !task.recurrence) return null;
  const curDateStr =
    referenceDateStr || (task.dueAt ? getDueDatePart(task.dueAt) : formatDate(new Date()));
  const fromDate = parseDate(curDateStr);

  const origDate = findRescheduledOrigin(task, curDateStr);
  const skipKey = origDate ?? curDateStr;
  let nextRescheduled = task.rescheduledDates ? { ...task.rescheduledDates } : undefined;
  if (origDate && nextRescheduled) {
    delete nextRescheduled[origDate];
    if (Object.keys(nextRescheduled).length === 0) {
      nextRescheduled = undefined;
    }
  }
  const existingSkipped = task.skippedDates ?? [];
  const taskWithSkip: Task = {
    ...task,
    skippedDates: existingSkipped.includes(skipKey)
      ? existingSkipped
      : [...existingSkipped, skipKey],
    rescheduledDates: nextRescheduled,
  };

  // Search forward strictly after curDateStr
  const startForward = addDays(fromDate, 1);
  const nextForward = findNextUncompletedForward(taskWithSkip, startForward);
  return nextForward;
}
