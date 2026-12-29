import { type IntervalUnit, type NextWindowRange, type Task, type WindowProgress } from '../types/task';
import {
  addDays,
  addInterval,
  formatDate,
  formatExpandedElapsed,
  formatShortMonthDay,
  localDaysBetween,
  normalizeFirstOpenDate,
  normalizeSnoozedDate,
  parseDate,
  startOfDay,
} from './dateUtils';
import {
  getLatestCompletionMsOnOrBefore,
  getWindowBounds,
  isAnnualWindow,
  isCompletedOnDate,
  isWindowPeriodic,
} from './taskPredicates';
import { getNextAnnualWindowRange, resolveAnnualProgress } from './annualWindow';

const UNIT_SINGULAR: Record<IntervalUnit, string> = {
  days: 'day',
  weeks: 'week',
  months: 'month',
  years: 'year',
};

const UNIT_PLURAL: Record<IntervalUnit, string> = {
  days: 'days',
  weeks: 'weeks',
  months: 'months',
  years: 'years',
};

export function formatExpandedPeriod(min: number, max: number, unit: IntervalUnit): string {
  if (min === max) {
    return min === 1 ? `every ${UNIT_SINGULAR[unit]}` : `every ${min} ${UNIT_PLURAL[unit]}`;
  }
  return `every ${min}–${max} ${UNIT_PLURAL[unit]}`;
}

export function isWindowStopped(
  task: Pick<Task, 'recurrence' | 'completionHistory'> &
    Partial<Pick<Task, 'completedAt' | 'dueAt' | 'createdAt'>>,
  now: Date = new Date()
): boolean {
  if (!isWindowPeriodic(task) || !task.recurrence?.endOnDate) return false;
  const todayStr = formatDate(startOfDay(now));
  const endOnDate = task.recurrence.endOnDate;
  if (todayStr > endOnDate) return true;
  if (todayStr === endOnDate && isCompletedOnDate(task, todayStr)) return true;
  if (isAnnualWindow(task)) {
    return resolveAnnualProgress(task, now).stage === 'stopped';
  }
  return false;
}

/**
 * First cycle of an approximate task that has no completion yet.
 * `openStr` is the first day the minimum has been reached. The window ends
 * `max - min` units later (same day when min === max).
 */
function progressFromFirstOpen(
  openStr: string,
  min: number,
  max: number,
  unit: IntervalUnit,
  today: Date,
  periodExpanded: string,
  doneToday: boolean
): WindowProgress {
  const open = parseDate(openStr);
  const width = Math.max(0, max - min);
  const maxBoundary = addInterval(open, width, unit);
  const windowDays = Math.max(0, localDaysBetween(open, maxBoundary));
  const nominalMaxDays = Math.max(1, localDaysBetween(open, addInterval(open, max, unit)));
  const nominalMinDays = Math.max(1, Math.min(nominalMaxDays, localDaysBetween(open, addInterval(open, min, unit))));
  const openLabel = formatShortMonthDay(open, today.getFullYear());

  if (today.getTime() < open.getTime()) {
    const daysUntilOpen = localDaysBetween(today, open);
    const daysUntilMax = localDaysBetween(today, maxBoundary);
    return {
      stage: 'before_min',
      visibleInCustom: false,
      sortScore: -1,
      ringFill: 0,
      overdueIntensity: 0,
      elapsedDays: null,
      minDays: nominalMinDays,
      maxDays: nominalMaxDays,
      lastDoneMs: null,
      doneToday,
      detailLabel: `Starts ${openLabel} · ${periodExpanded}`,
      daysUntilOpen,
      daysUntilMax,
      nextOpenDateStr: openStr,
      snoozedUntil: null,
    };
  }

  const daysInto = localDaysBetween(open, today);
  if (windowDays > 0 && daysInto < windowDays) {
    const w = daysInto / windowDays;
    const daysLeft = windowDays - daysInto;
    return {
      stage: 'in_window',
      visibleInCustom: true,
      sortScore: w,
      ringFill: Math.max(0.08, w),
      overdueIntensity: 0,
      elapsedDays: daysInto,
      minDays: nominalMinDays,
      maxDays: nominalMaxDays,
      lastDoneMs: null,
      doneToday,
      detailLabel: `${daysLeft === 1 ? '1 day left' : `${daysLeft} days left`} · ${periodExpanded}`,
      daysUntilOpen: 0,
      daysUntilMax: daysLeft,
      nextOpenDateStr: null,
      snoozedUntil: null,
    };
  }

  const daysOver = daysInto - windowDays;
  const extra = daysOver / nominalMaxDays;
  const onDueDay = daysOver === 0;
  return {
    stage: 'at_or_past_max',
    visibleInCustom: true,
    sortScore: 1.01 + extra,
    ringFill: 1,
    overdueIntensity: Math.min(1, extra),
    elapsedDays: daysInto,
    minDays: nominalMinDays,
    maxDays: nominalMaxDays,
    lastDoneMs: null,
    doneToday,
    detailLabel: onDueDay
      ? width === 0
        ? `Due today · ${periodExpanded}`
        : `Last day of window · ${periodExpanded}`
      : `${daysOver === 1 ? '1 day overdue' : `${daysOver} days overdue`} · ${periodExpanded}`,
    daysUntilOpen: 0,
    daysUntilMax: daysOver === 0 ? 0 : -daysOver,
    nextOpenDateStr: null,
    snoozedUntil: null,
  };
}

function applyWindowSnooze(
  base: WindowProgress,
  snoozedUntilRaw: string | null | undefined,
  today: Date
): WindowProgress {
  if (base.stage === 'stopped') {
    return { ...base, snoozedUntil: null };
  }
  const snoozedUntil = normalizeSnoozedDate(snoozedUntilRaw);
  const todayStr = formatDate(today);
  if (!snoozedUntil || snoozedUntil <= todayStr) {
    return { ...base, snoozedUntil: null };
  }
  const snoozeDate = parseDate(snoozedUntil);
  const daysUntilSnooze = localDaysBetween(today, snoozeDate);
  if (base.stage === 'before_min' && base.daysUntilOpen != null && daysUntilSnooze <= base.daysUntilOpen) {
    return { ...base, snoozedUntil: null };
  }
  const snoozeLabel = formatShortMonthDay(snoozeDate, today.getFullYear());
  return {
    ...base,
    stage: 'snoozed',
    visibleInCustom: false,
    sortScore: -1,
    ringFill: base.ringFill,
    overdueIntensity: 0,
    daysUntilOpen: daysUntilSnooze,
    daysUntilMax: base.daysUntilMax,
    nextOpenDateStr: snoozedUntil,
    snoozedUntil,
    detailLabel: `Snoozed until ${snoozeLabel} · ${base.detailLabel}`,
  };
}

/**
 * Compute continuous progress, Custom-view visibility, sort score, and radial ring fill
 * for an approximate min–max periodic task or an annual window task.
 * Returns null for non-window tasks.
 */
export function getWindowProgress(
  task: Pick<Task, 'recurrence' | 'completionHistory'> &
    Partial<Pick<Task, 'completedAt' | 'dueAt' | 'createdAt' | 'firstOpenDate' | 'snoozedUntil'>>,
  now: Date = new Date()
): WindowProgress | null {
  if (!isWindowPeriodic(task) || !task.recurrence) return null;
  const today = startOfDay(now);
  if (isAnnualWindow(task)) {
    return applyWindowSnooze(resolveAnnualProgress(task, now), task.snoozedUntil, today);
  }

  const { min, max, unit } = getWindowBounds(task.recurrence);
  const periodExpanded = formatExpandedPeriod(min, max, unit);
  const todayStr = formatDate(today);
  const lastDoneMs = getLatestCompletionMsOnOrBefore(task, todayStr);
  const doneToday = isCompletedOnDate(task, todayStr);

  if (isWindowStopped(task, now)) {
    return {
      stage: 'stopped',
      visibleInCustom: false,
      sortScore: -2,
      ringFill: 0,
      overdueIntensity: 0,
      elapsedDays: lastDoneMs != null ? Math.max(0, localDaysBetween(startOfDay(new Date(lastDoneMs)), today)) : null,
      minDays: 1,
      maxDays: 1,
      lastDoneMs,
      doneToday,
      detailLabel: `Stopped · ${periodExpanded}`,
      daysUntilOpen: null,
      daysUntilMax: null,
      nextOpenDateStr: null,
      snoozedUntil: null,
    };
  }

  if (lastDoneMs == null) {
    const firstOpen = normalizeFirstOpenDate(task.firstOpenDate);
    if (firstOpen) {
      return applyWindowSnooze(
        progressFromFirstOpen(firstOpen, min, max, unit, today, periodExpanded, doneToday),
        task.snoozedUntil,
        today
      );
    }
    const minDays = Math.max(1, localDaysBetween(today, addInterval(today, min, unit)));
    const maxDays = Math.max(minDays, localDaysBetween(today, addInterval(today, max, unit)));
    return applyWindowSnooze(
      {
        stage: 'not_done_yet',
        visibleInCustom: true,
        sortScore: 1.0,
        ringFill: 1.0,
        overdueIntensity: 0,
        elapsedDays: null,
        minDays,
        maxDays,
        lastDoneMs: null,
        doneToday: false,
        detailLabel: `Not done yet · ${periodExpanded}`,
        daysUntilOpen: null,
        daysUntilMax: null,
        nextOpenDateStr: null,
        snoozedUntil: null,
      },
      task.snoozedUntil,
      today
    );
  }

  const anchor = startOfDay(new Date(lastDoneMs));
  const minDate = addInterval(anchor, min, unit);
  const maxDate = addInterval(anchor, max, unit);
  const minDays = Math.max(1, localDaysBetween(anchor, minDate));
  const maxDays = Math.max(minDays, localDaysBetween(anchor, maxDate));
  const elapsedDays = Math.max(0, localDaysBetween(anchor, today));
  const elapsedExpanded = formatExpandedElapsed(elapsedDays);

  if (elapsedDays < minDays) {
    return applyWindowSnooze(
      {
        stage: 'before_min',
        visibleInCustom: false,
        sortScore: -1 + elapsedDays / minDays,
        ringFill: elapsedDays / minDays,
        overdueIntensity: 0,
        elapsedDays,
        minDays,
        maxDays,
        lastDoneMs,
        doneToday,
        detailLabel: `${elapsedExpanded} · ${periodExpanded}`,
        daysUntilOpen: minDays - elapsedDays,
        daysUntilMax: maxDays - elapsedDays,
        nextOpenDateStr: null,
        snoozedUntil: null,
      },
      task.snoozedUntil,
      today
    );
  }

  if (elapsedDays < maxDays) {
    const w = (elapsedDays - minDays) / Math.max(1, maxDays - minDays);
    return applyWindowSnooze(
      {
        stage: 'in_window',
        visibleInCustom: true,
        sortScore: w,
        ringFill: Math.max(0.08, w),
        overdueIntensity: 0,
        elapsedDays,
        minDays,
        maxDays,
        lastDoneMs,
        doneToday,
        detailLabel: `${elapsedExpanded} · ${periodExpanded}`,
        daysUntilOpen: 0,
        daysUntilMax: maxDays - elapsedDays,
        nextOpenDateStr: null,
        snoozedUntil: null,
      },
      task.snoozedUntil,
      today
    );
  }

  const extra = (elapsedDays - maxDays) / Math.max(1, maxDays);
  return applyWindowSnooze(
    {
      stage: 'at_or_past_max',
      visibleInCustom: true,
      sortScore: 1.01 + extra,
      ringFill: 1.0,
      overdueIntensity: Math.min(1, extra),
      elapsedDays,
      minDays,
      maxDays,
      lastDoneMs,
      doneToday,
      detailLabel: `${elapsedExpanded} · ${periodExpanded}${extra > 0 ? ' (overdue)' : ''}`,
      daysUntilOpen: 0,
      daysUntilMax: maxDays - elapsedDays,
      nextOpenDateStr: null,
      snoozedUntil: null,
    },
    task.snoozedUntil,
    today
  );
}

/**
 * Compute the effective inclusive due-date range `[startStr, endStr]` for a window-periodic
 * task's current (if still open and not overdue) or next upcoming cycle, applying `endOnDate`
 * and active `snoozedUntil` clipping. Returns null if not applicable, stopped, overdue,
 * `not_done_yet` (no `firstOpenDate`), or snoozed past the entire range.
 */
export function getNextWindowRange(
  task: Pick<Task, 'recurrence' | 'completionHistory'> &
    Partial<Pick<Task, 'completedAt' | 'dueAt' | 'createdAt' | 'firstOpenDate' | 'snoozedUntil'>>,
  now: Date = new Date()
): NextWindowRange | null {
  if (!isWindowPeriodic(task) || !task.recurrence) return null;
  const today = startOfDay(now);
  if (isWindowStopped(task, today)) return null;
  const todayStr = formatDate(today);

  let range: NextWindowRange | null;
  if (isAnnualWindow(task)) {
    range = getNextAnnualWindowRange(task, today);
  } else {
    const { min, max, unit } = getWindowBounds(task.recurrence);
    const lastDoneMs = getLatestCompletionMsOnOrBefore(task, todayStr);
    let startStr: string;
    let endStr: string;
    if (lastDoneMs != null) {
      const anchor = startOfDay(new Date(lastDoneMs));
      startStr = formatDate(addInterval(anchor, min, unit));
      endStr = formatDate(addInterval(anchor, max, unit));
    } else {
      const firstOpen = normalizeFirstOpenDate(task.firstOpenDate);
      if (!firstOpen) return null;
      startStr = firstOpen;
      endStr = formatDate(addInterval(parseDate(firstOpen), Math.max(0, max - min), unit));
    }

    if (todayStr > endStr) return null;

    const endOnDate = task.recurrence.endOnDate ?? null;
    if (endOnDate && startStr > endOnDate) return null;
    const endClipped = !!(endOnDate && endStr > endOnDate);
    if (endClipped) {
      endStr = endOnDate!;
    }
    range = {
      startStr,
      endStr,
      ...(endClipped ? { endClipped: true } : {}),
    };
  }

  if (!range) return null;

  const snoozedUntil = normalizeSnoozedDate(task.snoozedUntil);
  if (snoozedUntil && snoozedUntil > todayStr) {
    if (snoozedUntil > range.endStr) return null;
    if (snoozedUntil > range.startStr) {
      range = {
        ...range,
        startStr: snoozedUntil,
        snoozeClipped: true,
      };
    }
  }

  return range;
}

/** Earliest valid snooze date (`YYYY-MM-DD`) for `task`, respecting natural `before_min` open dates. */
export function getMinimumSnoozeDate(task: Task | null, today: Date = new Date()): string {
  const start = startOfDay(today);
  const tomorrowStr = formatDate(addDays(start, 1));
  if (!task || !isWindowPeriodic(task)) return tomorrowStr;
  const baseProgress = getWindowProgress({ ...task, snoozedUntil: null }, start);
  if (baseProgress?.stage === 'before_min' && baseProgress.daysUntilOpen != null && baseProgress.daysUntilOpen > 0) {
    return formatDate(addDays(start, baseProgress.daysUntilOpen + 1));
  }
  return tomorrowStr;
}
