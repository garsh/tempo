import {
  WEEKDAY_LABELS,
  type IntervalUnit,
  type RecurrenceRule,
  type RecurrenceType,
  type Task,
  type WindowProgress,
} from '../types/task';
import {
  addDays,
  addInterval,
  formatDate,
  formatDurationSpan,
  formatExpandedElapsed,
  formatShortMonthDay,
  formatShortSnoozeDate,
  localDaysBetween,
  normalizeFirstOpenDate,
  normalizeSnoozedDate,
  parseDate,
  startOfDay,
} from './dateUtils';
import {
  getLatestCompletionMs,
  getWindowBounds,
  isAnnualWindow,
  isCompletedOnDate,
  isWindowPeriodic,
} from './taskPredicates';
import { formatAnnualWindowRange, resolveAnnualProgress } from './annualWindow';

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

function formatExpandedPeriod(min: number, max: number, unit: IntervalUnit): string {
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
 * Compute continuous progress, Soon-list visibility, sort score, and radial ring fill
 * for an approximate min–max periodic task or annual time-of-year window task.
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
  const lastDoneMs = getLatestCompletionMs(task);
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

export function formatRecurrenceLabel(
  recurrenceType: RecurrenceType | RecurrenceRule,
  intervalValue?: number,
  intervalUnit?: IntervalUnit
): string {
  let rule: RecurrenceRule;

  if (typeof recurrenceType === 'object' && recurrenceType !== null) {
    rule = recurrenceType;
  } else {
    rule = {
      type: recurrenceType,
      intervalValue: intervalValue ?? 1,
      intervalUnit: intervalUnit ?? 'days',
    };
  }

  const value = rule.intervalValue;
  const unit = rule.intervalUnit;
  const unitSingular = unit.replace(/s$/, '');
  const unitText = value === 1 ? unitSingular : unit;

  if (isAnnualWindow({ recurrence: rule })) {
    const ranges = rule.annualWindows!.map(formatAnnualWindowRange).join(', ');
    const base = `Every ${ranges}`;
    return rule.endOnDate ? `${base} (until ${rule.endOnDate})` : base;
  }

  if (isWindowPeriodic({ recurrence: rule })) {
    const { min, max } = getWindowBounds(rule);
    const base =
      min === max
        ? min === 1
          ? `Every ${unitSingular} (approx)`
          : `Every ${min} ${unit} (approx)`
        : `Every ${min}–${max} ${unit}`;
    return rule.endOnDate ? `${base} (until ${rule.endOnDate})` : base;
  }

  let base: string;
  if (rule.weekdays && rule.weekdays.length > 0) {
    const days = [...rule.weekdays]
      .sort((a, b) => a - b)
      .map((d) => WEEKDAY_LABELS[d])
      .join(', ');
    base = value === 1 ? `Every ${days}` : `Every ${value} weeks on ${days}`;
  } else if (rule.monthDay != null && unit === 'months') {
    const dom = rule.monthDay;
    base = value === 1 ? `Monthly on day ${dom}` : `Every ${value} months on day ${dom}`;
  } else {
    base = value === 1 ? `Every ${unitSingular}` : `Every ${value} ${unitText}`;
  }

  const ends: string[] = [];
  if (rule.endOnDate) ends.push(`until ${rule.endOnDate}`);
  if (rule.endAfterCount) ends.push(`${rule.endAfterCount}x`);
  if (ends.length) return `${base} (${ends.join(', ')})`;
  return base;
}

/**
 * Concise countdown + cadence subtitle for window/annual tasks in the Recurring view.
 */
export function formatRecurringDueSubtitle(
  task: Pick<Task, 'recurrence'>,
  progress: WindowProgress,
  now: Date = new Date()
): string {
  if (!task.recurrence) return '';

  if (isAnnualWindow(task)) {
    const scheduleLabel = task.recurrence.annualWindows!.map(formatAnnualWindowRange).join(', ');
    switch (progress.stage) {
      case 'stopped':
        return `Stopped · ${scheduleLabel}`;
      case 'snoozed': {
        const until = Math.max(1, progress.daysUntilOpen ?? 1);
        const label = progress.snoozedUntil
          ? formatShortSnoozeDate(progress.snoozedUntil, now)
          : '';
        return label
          ? `Snoozed until ${label} (in ${formatDurationSpan(until)}) · ${scheduleLabel}`
          : `Snoozed · ${scheduleLabel}`;
      }
      case 'at_or_past_max': {
        if ((progress.daysUntilMax ?? 0) < 0) {
          const overdue = -progress.daysUntilMax!;
          return `${overdue === 1 ? '1 day' : `${overdue} days`} overdue · ${scheduleLabel}`;
        }
        return `Last day of window · ${scheduleLabel}`;
      }
      case 'in_window': {
        const left = Math.max(1, progress.daysUntilMax ?? 1);
        return `${left === 1 ? '1 day' : `${left} days`} left · ${scheduleLabel}`;
      }
      case 'before_min': {
        const nextStartLabel = progress.nextOpenDateStr
          ? formatShortMonthDay(parseDate(progress.nextOpenDateStr), startOfDay(now).getFullYear())
          : null;
        const until = Math.max(0, progress.daysUntilOpen ?? 0);
        if (nextStartLabel && until > 0) {
          return `Starts ${nextStartLabel} (in ${formatDurationSpan(until)}) · ${scheduleLabel}`;
        }
        if (nextStartLabel) {
          return `Starts ${nextStartLabel} · ${scheduleLabel}`;
        }
        return `Opens in ${formatDurationSpan(Math.max(1, until))} · ${scheduleLabel}`;
      }
      default:
        return `Not done yet · ${scheduleLabel}`;
    }
  }

  if (isWindowPeriodic(task)) {
    const { min, max, unit } = getWindowBounds(task.recurrence);
    const period = formatExpandedPeriod(min, max, unit);
    switch (progress.stage) {
      case 'stopped':
        return `Stopped · ${period}`;
      case 'snoozed': {
        const until = Math.max(1, progress.daysUntilOpen ?? 1);
        const label = progress.snoozedUntil
          ? formatShortSnoozeDate(progress.snoozedUntil, now)
          : '';
        return label
          ? `Snoozed until ${label} (in ${formatDurationSpan(until)}) · ${period}`
          : `Snoozed · ${period}`;
      }
      case 'not_done_yet':
        return `Not done yet · ${period}`;
      case 'at_or_past_max': {
        if ((progress.daysUntilMax ?? 0) < 0) {
          const overdue = -progress.daysUntilMax!;
          return `${overdue === 1 ? '1 day' : `${overdue} days`} overdue · ${period}`;
        }
        return min === max ? `Due today · ${period}` : `Last day of window · ${period}`;
      }
      case 'in_window': {
        const left = Math.max(1, progress.daysUntilMax ?? 1);
        return `${left === 1 ? '1 day' : `${left} days`} left · ${period}`;
      }
      case 'before_min': {
        const until = Math.max(1, progress.daysUntilOpen ?? 1);
        if (progress.nextOpenDateStr) {
          const label = formatShortMonthDay(
            parseDate(progress.nextOpenDateStr),
            startOfDay(now).getFullYear()
          );
          return `Starts ${label} (in ${formatDurationSpan(until)}) · ${period}`;
        }
        return `Opens in ${formatDurationSpan(until)} · ${period}`;
      }
    }
  }

  return formatRecurrenceLabel(task.recurrence);
}

/**
 * Relative last-completion phrase for the Recurring list.
 * Matches the window detail wording: "Done today", "Last done yesterday", "Last done 4 days ago".
 * Returns null when the routine has never been completed.
 */
export function formatLastDonePhrase(
  task: Pick<Task, 'completionHistory'>,
  now: Date = new Date()
): string | null {
  const lastDoneMs = getLatestCompletionMs(task);
  if (lastDoneMs == null) return null;
  const elapsedDays = localDaysBetween(startOfDay(new Date(lastDoneMs)), startOfDay(now));
  return formatExpandedElapsed(elapsedDays < 0 ? 0 : elapsedDays);
}

/**
 * Recurring-list subtitle. Last done leads, except a snooze clause stays first so the row
 * still explains why the routine is paused. `status` is the existing cadence / countdown line.
 */
export function formatRecurringListSubtitle(
  task: Pick<Task, 'completionHistory'>,
  status: string,
  now: Date = new Date()
): string {
  const lastDone = formatLastDonePhrase(task, now);
  if (!lastDone) return status;
  if (!status) return lastDone;
  if (status.startsWith('Snoozed')) {
    const splitAt = status.indexOf(' · ');
    if (splitAt === -1) return `${status} · ${lastDone}`;
    return `${status.slice(0, splitAt)} · ${lastDone} · ${status.slice(splitAt + 3)}`;
  }
  return `${lastDone} · ${status}`;
}

/**
 * Fixed-routine row: last done, days past the next occurrence, and the cadence.
 * Future occurrences stay on the cadence alone; lateness is the extra fact.
 */
export function formatFixedRecurringListSubtitle(
  task: Pick<Task, 'recurrence' | 'completionHistory'>,
  nextDate: string | null,
  now: Date = new Date()
): string {
  if (!task.recurrence) return '';
  const cadence = formatRecurrenceLabel(task.recurrence);
  let overdue: string | null = null;
  if (nextDate) {
    const delta = localDaysBetween(startOfDay(now), parseDate(nextDate));
    if (delta < 0) {
      const days = -delta;
      overdue = days === 1 ? '1 day overdue' : `${days} days overdue`;
    }
  }
  const status = [overdue, cadence].filter((part): part is string => Boolean(part)).join(' · ');
  return formatRecurringListSubtitle(task, status, now);
}

/** Concise countdown + cadence subtitle for an actively snoozed fixed recurring task in Recurring view. */
export function formatFixedSnoozedSubtitle(
  task: Pick<Task, 'recurrence' | 'snoozedUntil' | 'completionHistory'>,
  now: Date = new Date()
): string {
  if (!task.recurrence) return '';
  const cadence = formatRecurrenceLabel(task.recurrence);
  const snoozedUntil = normalizeSnoozedDate(task.snoozedUntil);
  if (!snoozedUntil) return formatRecurringListSubtitle(task, cadence, now);
  const today = startOfDay(now);
  const until = Math.max(1, localDaysBetween(today, parseDate(snoozedUntil)));
  const label = formatShortSnoozeDate(snoozedUntil, now);
  return formatRecurringListSubtitle(
    task,
    `Snoozed until ${label} (in ${formatDurationSpan(until)}) · ${cadence}`,
    now
  );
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
