import { sanitizeAnnualWindow } from '../../domain/annualWindow';
import type { IntervalUnit, RecurrenceRule, RecurrenceType, Weekday } from '../../types/task';

export interface QuickAddRecurrenceInput {
  isRecurring: boolean;
  recurrenceType: RecurrenceType;
  intervalValue: number;
  intervalUnit: IntervalUnit;
  weekdays: Weekday[];
  useMonthDay: boolean;
  monthDay: number;
  endMode: 'never' | 'on_date' | 'after_count';
  endOnDate: string;
  endAfterCount: string;
  annualStartMonth: number;
  annualStartDay: number;
  annualEndMonth: number;
  annualEndDay: number;
  minInput: string;
  maxInput: string;
}

export interface QuickAddRecurrenceBuild {
  draftFixedRecurrence: RecurrenceRule;
  recurrence: RecurrenceRule | null;
}

/** Pure repeat-rule object for Quick Add. The form hook keeps the state. */
export function buildQuickAddRecurrence(input: QuickAddRecurrenceInput): QuickAddRecurrenceBuild {
  const safeMin = Math.min(999, Math.max(1, input.intervalValue));
  const parsedEndOnDate =
    input.endMode === 'on_date' && input.endOnDate.trim() ? input.endOnDate.trim() : null;
  let parsedEndAfterCount: number | null = null;
  if (input.endMode === 'after_count' && input.endAfterCount.trim()) {
    const countNum = parseInt(input.endAfterCount, 10);
    if (!Number.isNaN(countNum) && countNum > 0) {
      parsedEndAfterCount = countNum;
    }
  }
  const draftFixedRecurrence: RecurrenceRule = {
    type: 'fixed_interval',
    intervalValue: safeMin,
    intervalUnit: input.intervalUnit,
    weekdays: input.intervalUnit === 'weeks' && input.weekdays.length > 0 ? input.weekdays : undefined,
    monthDay: input.intervalUnit === 'months' && input.useMonthDay ? input.monthDay : undefined,
    endOnDate: parsedEndOnDate,
    endAfterCount: parsedEndAfterCount,
  };

  let recurrence: RecurrenceRule | null = null;
  if (input.isRecurring) {
    if (input.recurrenceType === 'annual_window') {
      recurrence = {
        type: 'annual_window',
        intervalValue: 1,
        intervalUnit: 'years',
        annualWindows: [
          sanitizeAnnualWindow({
            startMonth: input.annualStartMonth,
            startDay: input.annualStartDay,
            endMonth: input.annualEndMonth,
            endDay: input.annualEndDay,
          }),
        ],
        endOnDate: parsedEndOnDate,
      };
    } else if (input.recurrenceType === 'after_completion') {
      const parsedMin = parseInt(input.minInput.trim(), 10);
      const hasMin = !Number.isNaN(parsedMin) && parsedMin >= 1;
      const parsedMax = parseInt(input.maxInput.trim(), 10);
      const hasMax = !Number.isNaN(parsedMax) && parsedMax >= 1;
      const approxMin = hasMin ? Math.min(999, parsedMin) : 1;
      const approxMax = hasMax
        ? Math.min(999, Math.max(approxMin, parsedMax))
        : hasMin
          ? approxMin
          : 2;
      recurrence = {
        type: 'after_completion',
        intervalValue: approxMin,
        maxIntervalValue: approxMax,
        intervalUnit: input.intervalUnit,
        endOnDate: parsedEndOnDate,
      };
    } else {
      recurrence = draftFixedRecurrence;
    }
  }

  return { draftFixedRecurrence, recurrence };
}
