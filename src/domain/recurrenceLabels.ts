import {
  WEEKDAY_LABELS,
  type IntervalUnit,
  type NextWindowRange,
  type RecurrenceRule,
  type RecurrenceType,
  type Task,
  type WindowProgress,
} from '../types/task';
import {
  formatDate,
  formatDurationSpan,
  formatExpandedElapsed,
  formatShortMonthDay,
  formatShortSnoozeDate,
  localDaysBetween,
  normalizeSnoozedDate,
  parseDate,
  startOfDay,
} from './dateUtils';
import { formatAnnualWindowRange } from './annualWindow';
import {
  getLatestCompletionMsOnOrBefore,
  getWindowBounds,
  isAnnualWindow,
  isWindowPeriodic,
} from './taskPredicates';
import { formatExpandedPeriod } from './windowProgress';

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
 * Concise future-date subtitle explaining why an approximate or time-of-year task appears
 * inside a selected future day's range.
 */
export function formatNextWindowRangeSubtitle(
  task: Pick<Task, 'recurrence'>,
  range: NextWindowRange,
  now: Date = new Date()
): string {
  if (isAnnualWindow(task) && range.annualWindow && !range.snoozeClipped && !range.endClipped) {
    return `Due ${formatAnnualWindowRange(range.annualWindow)}`;
  }
  const refYear = startOfDay(now).getFullYear();
  const startLabel = formatShortMonthDay(parseDate(range.startStr), refYear);
  if (range.startStr === range.endStr) {
    return `Due ${startLabel}`;
  }
  const endLabel = formatShortMonthDay(parseDate(range.endStr), refYear);
  return `Due ${startLabel} – ${endLabel}`;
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
  const today = startOfDay(now);
  const lastDoneMs = getLatestCompletionMsOnOrBefore(task, formatDate(today));
  if (lastDoneMs == null) return null;
  const elapsedDays = localDaysBetween(startOfDay(new Date(lastDoneMs)), today);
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

