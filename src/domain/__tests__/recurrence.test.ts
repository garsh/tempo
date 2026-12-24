import { describe, it, expect } from 'vitest';
import {
  addDays,
  completionTimestampForDate,
  formatDate,
  getDaysDifference,
  getTaskUrgency,
  nextMonthDayAfter,
  parseDate,
} from '../dateUtils';
import {
  getLatestOverdueOccurrenceDate,
  getNextUncompletedOccurrenceDate,
  getRecurrenceAnchor,
  getSkipOccurrenceDate,
  isRecurrenceFinished,
  projectTaskForDate,
  taskOccursOnDate,
} from '../fixedRecurrence';
import { isCompleted, isCompletedOnDate, isRecurring, isSkippedOnDate } from '../taskPredicates';
import { formatRecurrenceLabel } from '../recurrenceLabels';
import type { Task } from '../../types/task';

describe('Recurrence Engine', () => {
  it('formats and parses date correctly', () => {
    const d = new Date(2026, 8, 25); // Sep 25, 2026
    const str = formatDate(d);
    expect(str).toBe('2026-09-25');
    const parsed = parseDate('2026-09-25');
    expect(parsed.getFullYear()).toBe(2026);
    expect(parsed.getMonth()).toBe(8);
    expect(parsed.getDate()).toBe(25);
  });

  describe('nextMonthDayAfter', () => {
    it('clamps monthly-by-date occurrences to the end of short months', () => {
      const jan31 = new Date(2026, 0, 31);
      const next = nextMonthDayAfter(jan31, 31, 1);
      expect(next.getMonth()).toBe(1);
      expect(next.getDate()).toBe(28);
    });
  });

  describe('Urgency & Labels', () => {
    const today = new Date(2026, 8, 25, 12, 0, 0);

    it('computes days difference accurately', () => {
      expect(getDaysDifference('2026-09-23', today)).toBe(-2);
      expect(getDaysDifference('2026-09-25', today)).toBe(0);
      expect(getDaysDifference('2026-09-25T18:00', today)).toBe(0);
      expect(getDaysDifference('2026-09-28', today)).toBe(3);
    });

    it('categorizes urgency buckets by calendar day regardless of legacy time', () => {
      expect(getTaskUrgency('2026-09-24', today)).toBe('overdue');
      expect(getTaskUrgency('2026-09-25', today)).toBe('due_today');
      expect(getTaskUrgency('2026-09-25T09:00', today)).toBe('due_today');
      expect(getTaskUrgency('2026-09-25T18:00', today)).toBe('due_today');
      expect(getTaskUrgency('2026-09-27', today)).toBe('upcoming');
      expect(getTaskUrgency('2026-10-05', today)).toBe('later');
      expect(getTaskUrgency(null, today)).toBe('none');
    });

    it('formats human friendly recurrence labels', () => {
      expect(formatRecurrenceLabel('fixed_interval', 1, 'days')).toBe('Every day');
      expect(formatRecurrenceLabel('fixed_interval', 1, 'years')).toBe('Every year');
      expect(formatRecurrenceLabel('after_completion', 5, 'days')).toBe('Every 5 days (approx)');
      expect(
        formatRecurrenceLabel({
          type: 'after_completion',
          intervalValue: 2,
          intervalUnit: 'weeks',
        })
      ).toBe('Every 2 weeks (approx)');
      expect(
        formatRecurrenceLabel({
          type: 'after_completion',
          intervalValue: 2,
          maxIntervalValue: 3,
          intervalUnit: 'months',
        })
      ).toBe('Every 2–3 months');
    });

    it('detects recurring vs completed one-off', () => {
      expect(
        isRecurring({
          recurrence: { type: 'after_completion', intervalValue: 1, intervalUnit: 'days' },
        })
      ).toBe(true);
      expect(isRecurring({ recurrence: null })).toBe(false);
      expect(isCompleted({ recurrence: null, completedAt: 123 })).toBe(true);
      expect(isCompleted({ recurrence: null, completedAt: null })).toBe(false);
    });
  });
});

function recurringTask(partial: Partial<Task> & Pick<Task, 'id' | 'title'>): Task {
  return {
    createdAt: new Date(2026, 9, 1, 8, 0).getTime(),
    updatedAt: new Date(2026, 9, 1, 8, 0).getTime(),
    completionHistory: [],
    recurrence: null,
    ...partial,
  };
}

describe('Per-day recurrence occurrences & completion', () => {
  it('matches daily, weekly, weekday, and monthly recurring tasks on repeat days', () => {
    const daily = recurringTask({
      id: 'd1',
      title: 'Daily',
      dueAt: '2026-10-05',
      recurrence: { type: 'fixed_interval', intervalValue: 1, intervalUnit: 'days' },
    });
    expect(taskOccursOnDate(daily, '2026-10-04')).toBe(false);
    expect(taskOccursOnDate(daily, '2026-10-05')).toBe(true);
    expect(taskOccursOnDate(daily, '2026-10-06')).toBe(true);
    expect(taskOccursOnDate(daily, '2026-10-12')).toBe(true);

    const mwf = recurringTask({
      id: 'w1',
      title: 'Gym',
      dueAt: '2026-10-05', // Monday
      recurrence: {
        type: 'fixed_interval',
        intervalValue: 1,
        intervalUnit: 'weeks',
        weekdays: [1, 3, 5],
      },
    });
    expect(taskOccursOnDate(mwf, '2026-10-05')).toBe(true); // Mon
    expect(taskOccursOnDate(mwf, '2026-10-06')).toBe(false); // Tue
    expect(taskOccursOnDate(mwf, '2026-10-07')).toBe(true); // Wed
    expect(taskOccursOnDate(mwf, '2026-10-09')).toBe(true); // Fri
    expect(taskOccursOnDate(mwf, '2026-10-12')).toBe(true); // Next Mon

    const weekly = recurringTask({
      id: 'wk1',
      title: 'Weekly',
      dueAt: '2026-10-05',
      recurrence: { type: 'fixed_interval', intervalValue: 1, intervalUnit: 'weeks' },
    });
    expect(taskOccursOnDate(weekly, '2026-10-05')).toBe(true);
    expect(taskOccursOnDate(weekly, '2026-10-06')).toBe(false);
    expect(taskOccursOnDate(weekly, '2026-10-12')).toBe(true);

    const monthly = recurringTask({
      id: 'm1',
      title: 'Rent',
      dueAt: '2026-10-15',
      recurrence: {
        type: 'fixed_interval',
        intervalValue: 1,
        intervalUnit: 'months',
        monthDay: 15,
      },
    });
    expect(taskOccursOnDate(monthly, '2026-10-15')).toBe(true);
    expect(taskOccursOnDate(monthly, '2026-10-16')).toBe(false);
    expect(taskOccursOnDate(monthly, '2026-11-15')).toBe(true);
    expect(taskOccursOnDate(monthly, '2026-12-15')).toBe(true);
  });

  it('tracks completion per day and preserves time when projecting', () => {
    const tsOct6 = completionTimestampForDate('2026-10-06');
    const daily = recurringTask({
      id: 'd2',
      title: 'Vitamins',
      dueAt: '2026-10-05T08:30',
      recurrence: { type: 'fixed_interval', intervalValue: 1, intervalUnit: 'days' },
      completionHistory: [tsOct6],
    });

    expect(isCompletedOnDate(daily, '2026-10-05')).toBe(false);
    expect(isCompletedOnDate(daily, '2026-10-06')).toBe(true);
    expect(isCompletedOnDate(daily, '2026-10-07')).toBe(false);

    const oct6 = projectTaskForDate(daily, '2026-10-06');
    expect(oct6.dueAt).toBe('2026-10-06');
    expect(oct6.completedAt).toBe(tsOct6);
    expect(isCompleted(oct6)).toBe(true);

    const oct7 = projectTaskForDate(daily, '2026-10-07');
    expect(oct7.dueAt).toBe('2026-10-07');
    expect(oct7.completedAt).toBeNull();
    expect(isCompleted(oct7)).toBe(false);

    expect(getNextUncompletedOccurrenceDate(daily, new Date(2026, 9, 6, 10, 0))).toBe('2026-10-05');
    expect(
      getNextUncompletedOccurrenceDate(
        { ...daily, completionHistory: [completionTimestampForDate('2026-10-05'), tsOct6] },
        new Date(2026, 9, 6, 10, 0)
      )
    ).toBe('2026-10-07');
  });

  it('does not resurface uncompleted dates older than the latest past completion in completionHistory', () => {
    const daily = recurringTask({
      id: 'd-skip',
      title: 'Vitamins',
      dueAt: '2026-10-01T08:30',
      recurrence: { type: 'fixed_interval', intervalValue: 1, intervalUnit: 'days' },
      completionHistory: [completionTimestampForDate('2026-10-06')],
    });

    // On Oct 6, today is complete so yesterday's miss (Oct 5) remains surfaced
    expect(getNextUncompletedOccurrenceDate(daily, new Date(2026, 9, 6, 10, 0))).toBe('2026-10-05');

    // On Oct 7, Oct 6 is a past completion so Oct 1..5 are not resurfaced even if Oct 7 is skipped
    expect(getLatestOverdueOccurrenceDate(daily, new Date(2026, 9, 7, 10, 0))).toBeNull();
    expect(
      getNextUncompletedOccurrenceDate(
        { ...daily, skippedDates: ['2026-10-07'] },
        new Date(2026, 9, 7, 10, 0)
      )
    ).toBe('2026-10-08');
  });

  it('respects endOnDate and endAfterCount', () => {
    const limited = recurringTask({
      id: 'lim',
      title: 'Course',
      dueAt: '2026-10-05',
      recurrence: {
        type: 'fixed_interval',
        intervalValue: 1,
        intervalUnit: 'days',
        endOnDate: '2026-10-07',
        endAfterCount: 2,
      },
      completionHistory: [completionTimestampForDate('2026-10-05')],
    });
    expect(taskOccursOnDate(limited, '2026-10-05')).toBe(true);
    expect(taskOccursOnDate(limited, '2026-10-06')).toBe(true);
    expect(taskOccursOnDate(limited, '2026-10-07')).toBe(false);
  });

  describe('getSkipOccurrenceDate', () => {
    it('returns null for non-recurring tasks', () => {
      const oneoff: Task = {
        id: 'oneoff',
        title: 'Single Task',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        dueAt: '2026-11-16',
        priority: 'none',
        pinned: false,
        tags: [],
        subtasks: [],
        completionHistory: [],
        recurrence: null,
      };
      expect(getSkipOccurrenceDate(oneoff)).toBeNull();
    });

    it('skips a daily recurring task to the next day as date-only', () => {
      const daily = recurringTask({
        id: 'daily-bp',
        title: 'Blood Pressure',
        dueAt: '2026-11-16T08:00',
        recurrence: { type: 'fixed_interval', intervalValue: 1, intervalUnit: 'days' },
      });
      expect(getSkipOccurrenceDate(daily, '2026-11-16')).toBe('2026-11-17');
    });

    it('skips a weekly recurring task on Mon/Wed to the next scheduled weekday', () => {
      const mw = recurringTask({
        id: 'mw',
        title: 'Exercise',
        dueAt: '2026-11-16', // Mon Nov 16 2026
        recurrence: {
          type: 'fixed_interval',
          intervalValue: 1,
          intervalUnit: 'weeks',
          weekdays: [1, 3],
        },
      });
      // Skipping Monday Nov 16 should advance to Wednesday Nov 18
      expect(getSkipOccurrenceDate(mw, '2026-11-16')).toBe('2026-11-18');
    });

    it('returns null if the next occurrence exceeds endOnDate', () => {
      const ending = recurringTask({
        id: 'ending',
        title: 'Last Day',
        dueAt: '2026-11-16',
        recurrence: {
          type: 'fixed_interval',
          intervalValue: 1,
          intervalUnit: 'days',
          endOnDate: '2026-11-16',
        },
      });
      expect(getSkipOccurrenceDate(ending, '2026-11-16')).toBeNull();
    });

    it('skips over dates present in skippedDates when finding next occurrence', () => {
      const daily = recurringTask({
        id: 'daily-skipped',
        title: 'Daily Task',
        dueAt: '2026-11-16',
        recurrence: { type: 'fixed_interval', intervalValue: 1, intervalUnit: 'days' },
        skippedDates: ['2026-11-17', '2026-11-18'],
      });
      // Skipping Nov 16 should skip over 17 and 18 and land on Nov 19
      expect(getSkipOccurrenceDate(daily, '2026-11-16')).toBe('2026-11-19');
    });
  });

  describe('Decoupling recurrence inception anchor from dueAt (Item B) and skippedDates (Item A)', () => {
    it('preserves task occurrence for dates prior to dueAt when startDate is earlier', () => {
      const task = recurringTask({
        id: 'ab-ex',
        title: 'Ab Exercises',
        startDate: '2026-06-05',
        dueAt: '2026-11-23', // Pushed into the future
        recurrence: { type: 'fixed_interval', intervalValue: 1, intervalUnit: 'days' },
        completionHistory: [completionTimestampForDate('2026-11-16')],
      });

      // Recurrence anchor respects startDate
      expect(getRecurrenceAnchor(task)).toBe('2026-06-05');

      // Intermediate dates before dueAt (e.g. Nov 17, 18, 19, 20, 21, 22) must still occur
      expect(taskOccursOnDate(task, '2026-11-17')).toBe(true);
      expect(taskOccursOnDate(task, '2026-11-18')).toBe(true);
      expect(taskOccursOnDate(task, '2026-11-22')).toBe(true);
      expect(taskOccursOnDate(task, '2026-11-23')).toBe(true);

      // Date before startDate does not occur
      expect(taskOccursOnDate(task, '2026-06-04')).toBe(false);
    });

    it('derives recurrence anchor from earliest completionHistory when startDate is not set', () => {
      const task = recurringTask({
        id: 'ab-legacy',
        title: 'Ab Exercises Legacy',
        dueAt: '2026-11-23',
        recurrence: { type: 'fixed_interval', intervalValue: 1, intervalUnit: 'days' },
        completionHistory: [completionTimestampForDate('2026-11-16')],
      });

      expect(getRecurrenceAnchor(task)).toBe('2026-11-16');
      expect(taskOccursOnDate(task, '2026-11-17')).toBe(true);
      expect(taskOccursOnDate(task, '2026-11-18')).toBe(true);
    });

    it('suppresses occurrences on specific skippedDates while keeping earlier and later days active', () => {
      const task = recurringTask({
        id: 'daily-specific-skip',
        title: 'Morning Routine',
        startDate: '2026-11-01',
        dueAt: '2026-11-17',
        recurrence: { type: 'fixed_interval', intervalValue: 1, intervalUnit: 'days' },
        completionHistory: [completionTimestampForDate('2026-11-17')],
        skippedDates: ['2026-11-18', '2026-11-22'],
      });

      expect(isSkippedOnDate(task, '2026-11-17')).toBe(false);
      expect(isSkippedOnDate(task, '2026-11-18')).toBe(true);
      expect(isSkippedOnDate(task, '2026-11-19')).toBe(false);
      expect(isSkippedOnDate(task, '2026-11-22')).toBe(true);

      // getNextUncompletedOccurrenceDate skips Nov 18 if checking on Nov 18
      const nextFrom18 = getNextUncompletedOccurrenceDate(task, new Date(2026, 10, 18, 9, 0));
      expect(nextFrom18).toBe('2026-11-19');
    });
  });

  describe('Multi-year fixed schedules & edge cases (Items I & J)', () => {
    it('finds 5-year and 10-year next occurrences and checks endOnDate accurately (Item I)', () => {
      const fiveYear = recurringTask({
        id: '5y',
        title: 'Eye exam',
        startDate: '2026-06-15',
        dueAt: '2026-06-15',
        recurrence: {
          type: 'fixed_interval',
          intervalValue: 5,
          intervalUnit: 'years',
          endOnDate: '2040-01-01',
        },
        completionHistory: [completionTimestampForDate('2026-06-15')],
      });
      expect(getNextUncompletedOccurrenceDate(fiveYear, new Date(2026, 5, 15, 9, 0))).toBe('2031-06-15');
      expect(isRecurrenceFinished(fiveYear, new Date(2026, 5, 15, 9, 0))).toBe(false);
      expect(getSkipOccurrenceDate(fiveYear, '2026-06-15')).toBe('2031-06-15');

      const endedBeforeNext = {
        ...fiveYear,
        recurrence: { ...fiveYear.recurrence!, endOnDate: '2030-01-01' },
      };
      expect(getNextUncompletedOccurrenceDate(endedBeforeNext, new Date(2026, 5, 15, 9, 0))).toBeNull();
      expect(isRecurrenceFinished(endedBeforeNext, new Date(2026, 5, 15, 9, 0))).toBe(true);

      const tenYear = recurringTask({
        id: '10y',
        title: 'Renew passport',
        startDate: '2026-06-15',
        dueAt: '2026-06-15',
        recurrence: { type: 'fixed_interval', intervalValue: 10, intervalUnit: 'years' },
        completionHistory: [completionTimestampForDate('2026-06-15')],
      });
      expect(getNextUncompletedOccurrenceDate(tenYear, new Date(2026, 5, 15, 9, 0))).toBe('2036-06-15');
      expect(getSkipOccurrenceDate(tenYear, '2026-06-15')).toBe('2036-06-15');

      const leapFourYear = recurringTask({
        id: 'leap-4y',
        title: 'Leap day check',
        startDate: '2024-02-29',
        dueAt: '2024-02-29',
        recurrence: { type: 'fixed_interval', intervalValue: 4, intervalUnit: 'years' },
        completionHistory: [completionTimestampForDate('2024-02-29')],
      });
      expect(getNextUncompletedOccurrenceDate(leapFourYear, new Date(2024, 1, 29, 9, 0))).toBe('2028-02-29');

      const fortyEightMonths = recurringTask({
        id: '48m',
        title: 'Quadrennial filter',
        startDate: '2026-01-15',
        dueAt: '2026-01-15',
        recurrence: { type: 'fixed_interval', intervalValue: 48, intervalUnit: 'months' },
        completionHistory: [completionTimestampForDate('2026-01-15')],
      });
      expect(getNextUncompletedOccurrenceDate(fortyEightMonths, new Date(2026, 0, 15, 9, 0))).toBe('2030-01-15');

      const twoHundredWeeks = recurringTask({
        id: '200w',
        title: 'Long weekly cycle',
        startDate: '2026-01-05',
        dueAt: '2026-01-05',
        recurrence: { type: 'fixed_interval', intervalValue: 200, intervalUnit: 'weeks' },
        completionHistory: [completionTimestampForDate('2026-01-05')],
      });
      const expected200w = formatDate(addDays(parseDate('2026-01-05'), 200 * 7));
      expect(getNextUncompletedOccurrenceDate(twoHundredWeeks, new Date(2026, 0, 5, 9, 0))).toBe(expected200w);

      const rescheduledEarlier = recurringTask({
        ...tenYear,
        id: '10y-resched',
        completionHistory: [],
        rescheduledDates: { '2026-06-15': '2027-03-01' },
      });
      expect(getNextUncompletedOccurrenceDate(rescheduledEarlier, new Date(2026, 5, 16, 9, 0))).toBe('2027-03-01');
    });

    it('reports a multi-year miss that is more than a year overdue', () => {
      const biennial = recurringTask({
        id: '2y-late',
        title: 'Replace filters',
        startDate: '2023-06-01',
        dueAt: '2023-06-01',
        recurrence: { type: 'fixed_interval', intervalValue: 2, intervalUnit: 'years' },
        completionHistory: [completionTimestampForDate('2023-06-01')],
      });
      const askedOn = new Date(2026, 11, 12, 9, 0);
      expect(getNextUncompletedOccurrenceDate(biennial, askedOn)).toBe('2025-06-01');

      const twoMisses = recurringTask({
        id: '2y-two-misses',
        title: 'Replace filters',
        startDate: '2021-06-01',
        dueAt: '2021-06-01',
        recurrence: { type: 'fixed_interval', intervalValue: 2, intervalUnit: 'years' },
        completionHistory: [completionTimestampForDate('2021-06-01')],
      });
      expect(getNextUncompletedOccurrenceDate(twoMisses, askedOn)).toBe('2025-06-01');

      const skippedMiss = recurringTask({
        ...biennial,
        id: '2y-skipped',
        skippedDates: ['2025-06-01'],
      });
      expect(getNextUncompletedOccurrenceDate(skippedMiss, askedOn)).toBe('2027-06-01');

      const daily = recurringTask({
        id: 'daily-gap',
        title: 'Daily',
        startDate: '2025-11-07',
        dueAt: '2025-11-07',
        recurrence: { type: 'fixed_interval', intervalValue: 1, intervalUnit: 'days' },
        completionHistory: [completionTimestampForDate('2025-11-07')],
      });
      // Today is still an open occurrence, so a long gap does not surface the first missed day.
      expect(getNextUncompletedOccurrenceDate(daily, askedOn)).toBe('2026-12-12');

      const weekly = recurringTask({
        id: 'weekly-gap',
        title: 'Weekly',
        startDate: '2025-11-09',
        dueAt: '2025-11-09',
        recurrence: { type: 'fixed_interval', intervalValue: 1, intervalUnit: 'weeks' },
        completionHistory: [completionTimestampForDate('2025-11-09')],
      });
      // Saturday is not this task's day. The owed date stays the latest one inside the year.
      expect(getNextUncompletedOccurrenceDate(weekly, askedOn)).toBe('2026-12-06');
    });

    it('excludes skippedDates from endAfterCount budget, invalidates cache, and steps long queries fast (Item J)', () => {
      const series = recurringTask({
        id: 'count-with-skip',
        title: 'Five sessions',
        startDate: '2026-01-01',
        dueAt: '2026-01-01',
        recurrence: {
          type: 'fixed_interval',
          intervalValue: 1,
          intervalUnit: 'days',
          endAfterCount: 5,
        },
        skippedDates: ['2026-01-02'],
      });

      // Jan 1 (#1), Jan 2 (skipped), Jan 3 (#2), Jan 4 (#3), Jan 5 (#4), Jan 6 (#5), Jan 7 (ended)
      expect(taskOccursOnDate(series, '2026-01-01')).toBe(true);
      expect(taskOccursOnDate(series, '2026-01-03')).toBe(true);
      expect(taskOccursOnDate(series, '2026-01-06')).toBe(true);
      expect(taskOccursOnDate(series, '2026-01-07')).toBe(false);

      // Skipping the 5th actionable date pushes the 5th slot to Jan 7
      expect(getSkipOccurrenceDate(series, '2026-01-06')).toBe('2026-01-07');

      // Mutating skippedDates in place and by replacement invalidates progressive cache
      series.skippedDates!.push('2026-01-03');
      expect(taskOccursOnDate(series, '2026-01-07')).toBe(true);
      expect(taskOccursOnDate(series, '2026-01-08')).toBe(false);

      const replaced = { ...series, skippedDates: ['2026-01-02', '2026-01-03', '2026-01-04'] };
      expect(taskOccursOnDate(replaced, '2026-01-08')).toBe(true);
      expect(taskOccursOnDate(replaced, '2026-01-09')).toBe(false);

      // Far-future query on monthly endAfterCount completes rapidly
      const monthly = recurringTask({
        id: 'monthly-count',
        title: 'Trimestral',
        startDate: '2026-01-01',
        dueAt: '2026-01-01',
        recurrence: {
          type: 'fixed_interval',
          intervalValue: 1,
          intervalUnit: 'months',
          endAfterCount: 3,
        },
      });
      expect(taskOccursOnDate(monthly, '2036-01-01')).toBe(false);
    });

    it('keeps multi-week Sat+Sun occurrences paired in the same active week and honors monthly monthDay anchor (Item J)', () => {
      const biweeklyWeekend = recurringTask({
        id: 'weekend-2w',
        title: 'Biweekly weekend',
        startDate: '2026-10-03', // Saturday
        dueAt: '2026-10-03',
        recurrence: {
          type: 'fixed_interval',
          intervalValue: 2,
          intervalUnit: 'weeks',
          weekdays: [6, 0], // Sat, Sun
        },
      });
      expect(taskOccursOnDate(biweeklyWeekend, '2026-10-03')).toBe(true);
      expect(taskOccursOnDate(biweeklyWeekend, '2026-10-04')).toBe(true);
      expect(taskOccursOnDate(biweeklyWeekend, '2026-10-10')).toBe(false);
      expect(taskOccursOnDate(biweeklyWeekend, '2026-10-11')).toBe(false);
      expect(taskOccursOnDate(biweeklyWeekend, '2026-10-17')).toBe(true);
      expect(taskOccursOnDate(biweeklyWeekend, '2026-10-18')).toBe(true);

      const monthlyDay1 = recurringTask({
        id: 'monthly-d1',
        title: 'Pay rent',
        startDate: '2026-11-23',
        dueAt: '2026-12-01',
        recurrence: {
          type: 'fixed_interval',
          intervalValue: 1,
          intervalUnit: 'months',
          monthDay: 1,
        },
      });
      expect(taskOccursOnDate(monthlyDay1, '2026-11-23')).toBe(false);
      expect(taskOccursOnDate(monthlyDay1, '2026-12-01')).toBe(true);
      expect(getNextUncompletedOccurrenceDate(monthlyDay1, new Date(2026, 10, 23, 9, 0))).toBe('2026-12-01');
    });

    it('formats weekday and monthDay recurrence labels', () => {
      expect(
        formatRecurrenceLabel({
          type: 'fixed_interval',
          intervalValue: 1,
          intervalUnit: 'weeks',
          weekdays: [1, 2, 3, 4, 5],
        })
      ).toContain('Mon');
      expect(
        formatRecurrenceLabel({
          type: 'fixed_interval',
          intervalValue: 1,
          intervalUnit: 'months',
          monthDay: 1,
        })
      ).toContain('day 1');
    });

    it('counts distinct calendar days in isRecurrenceFinished for endAfterCount (Bug B)', () => {
      const morning = new Date(2026, 10, 1, 9, 0, 0).getTime();
      const evening = new Date(2026, 10, 1, 18, 0, 0).getTime();
      const twoSameDay = recurringTask({
        id: 'same-day-dup',
        title: 'Duplicated completion',
        startDate: '2026-11-01',
        dueAt: '2026-11-01',
        recurrence: {
          type: 'fixed_interval',
          intervalValue: 1,
          intervalUnit: 'days',
          endAfterCount: 2,
        },
        completionHistory: [morning, evening],
      });
      expect(taskOccursOnDate(twoSameDay, '2026-11-02')).toBe(true);
      expect(isRecurrenceFinished(twoSameDay, new Date(2026, 10, 2, 9, 0))).toBe(false);

      const doneSecondDay = {
        ...twoSameDay,
        completionHistory: [morning, evening, completionTimestampForDate('2026-11-02')],
      };
      expect(taskOccursOnDate(doneSecondDay, '2026-11-03')).toBe(false);
      expect(isRecurrenceFinished(doneSecondDay, new Date(2026, 10, 3, 9, 0))).toBe(true);
    });

    it('surfaces missed daily/weekly occurrences via getLatestOverdueOccurrenceDate even when today is open or done (Bug D)', () => {
      const today = new Date(2026, 11, 12, 9, 0); // 2026-12-12
      const daily = recurringTask({
        id: 'daily-overdue',
        title: 'Daily',
        startDate: '2026-12-09',
        dueAt: '2026-12-09',
        recurrence: { type: 'fixed_interval', intervalValue: 1, intervalUnit: 'days' },
        completionHistory: [completionTimestampForDate('2026-12-10')],
      });
      // Yesterday (Dec 11) is overdue even though today (Dec 12) is open
      expect(getNextUncompletedOccurrenceDate(daily, today)).toBe('2026-12-12');
      expect(getLatestOverdueOccurrenceDate(daily, today)).toBe('2026-12-11');

      // Checking off today still surfaces yesterday as overdue
      const dailyDoneToday = {
        ...daily,
        completionHistory: [...daily.completionHistory, completionTimestampForDate('2026-12-12')],
      };
      expect(getLatestOverdueOccurrenceDate(dailyDoneToday, today)).toBe('2026-12-11');

      // Checking off yesterday clears overdue
      const dailyCaughtUp = {
        ...daily,
        completionHistory: [...daily.completionHistory, completionTimestampForDate('2026-12-11')],
      };
      expect(getLatestOverdueOccurrenceDate(dailyCaughtUp, today)).toBeNull();

      // Active snooze suppresses overdue
      const snoozed = { ...daily, snoozedFrom: '2026-12-12', snoozedUntil: '2026-12-20' };
      expect(getLatestOverdueOccurrenceDate(snoozed, today)).toBeNull();

      // Skipped yesterday walks back to the prior uncompleted day (stops before completed Dec 9)
      const skippedYesterday = recurringTask({
        id: 'daily-skip-yday',
        title: 'Daily skip',
        startDate: '2026-12-09',
        dueAt: '2026-12-09',
        recurrence: { type: 'fixed_interval', intervalValue: 1, intervalUnit: 'days' },
        completionHistory: [completionTimestampForDate('2026-12-09')],
        skippedDates: ['2026-12-11'],
      });
      expect(getLatestOverdueOccurrenceDate(skippedYesterday, today)).toBe('2026-12-10');

      // Future completion does not hide yesterday's missed occurrence
      const futureDone = {
        ...daily,
        completionHistory: [...daily.completionHistory, completionTimestampForDate('2026-12-13')],
      };
      expect(getLatestOverdueOccurrenceDate(futureDone, today)).toBe('2026-12-11');

      // > 365-day lookback still finds the missed occurrence even when today is also due
      const biennialDueToday = recurringTask({
        id: 'biennial-overdue',
        title: 'Biennial check',
        startDate: '2022-06-01',
        dueAt: '2022-06-01',
        recurrence: { type: 'fixed_interval', intervalValue: 2, intervalUnit: 'years' },
        completionHistory: [completionTimestampForDate('2022-06-01')],
      });
      const june2026 = new Date(2026, 5, 1, 9, 0);
      expect(getLatestOverdueOccurrenceDate(biennialDueToday, june2026)).toBe('2024-06-01');
      expect(getNextUncompletedOccurrenceDate(biennialDueToday, june2026)).toBe('2026-06-01');

      // Occurrence rescheduled out of yesterday into the future is not overdue
      const movedOut = {
        ...daily,
        rescheduledDates: { '2026-12-11': '2026-12-15' },
      };
      expect(getLatestOverdueOccurrenceDate(movedOut, today)).toBeNull();
    });

    it('aligns multi-week weekday schedules to ISO Monday-Sunday weeks so weekends and mid-week sets stay together (Bug G)', () => {
      // Sat+Sun starting Sunday Oct 4, 2026 -> Oct 4, skip Oct 10-11, Oct 17-18, skip Oct 24-25, Oct 31-Nov 1
      const sunStartWeekend = recurringTask({
        id: 'weekend-2w-sun',
        title: 'Biweekly weekend (Sun anchor)',
        startDate: '2026-10-04', // Sunday
        dueAt: '2026-10-04',
        recurrence: {
          type: 'fixed_interval',
          intervalValue: 2,
          intervalUnit: 'weeks',
          weekdays: [6, 0],
        },
      });
      expect(taskOccursOnDate(sunStartWeekend, '2026-10-04')).toBe(true);
      expect(taskOccursOnDate(sunStartWeekend, '2026-10-10')).toBe(false);
      expect(taskOccursOnDate(sunStartWeekend, '2026-10-11')).toBe(false);
      expect(taskOccursOnDate(sunStartWeekend, '2026-10-17')).toBe(true);
      expect(taskOccursOnDate(sunStartWeekend, '2026-10-18')).toBe(true);
      expect(taskOccursOnDate(sunStartWeekend, '2026-10-24')).toBe(false);
      expect(taskOccursOnDate(sunStartWeekend, '2026-10-31')).toBe(true);
      expect(taskOccursOnDate(sunStartWeekend, '2026-11-01')).toBe(true);
      expect(
        getNextUncompletedOccurrenceDate(
          { ...sunStartWeekend, completionHistory: [completionTimestampForDate('2026-10-04')] },
          new Date(2026, 9, 5, 9, 0)
        )
      ).toBe('2026-10-17');

      // Mon/Wed/Fri every 2 weeks starting Wednesday Oct 7, 2026 -> Wed Oct 7, Fri Oct 9, skip week of Oct 12, then Oct 19/21/23
      const wedStartMwf = recurringTask({
        id: 'mwf-2w-wed',
        title: 'Biweekly MWF (Wed anchor)',
        startDate: '2026-10-07', // Wednesday
        dueAt: '2026-10-07',
        recurrence: {
          type: 'fixed_interval',
          intervalValue: 2,
          intervalUnit: 'weeks',
          weekdays: [1, 3, 5],
        },
      });
      expect(taskOccursOnDate(wedStartMwf, '2026-10-07')).toBe(true);
      expect(taskOccursOnDate(wedStartMwf, '2026-10-09')).toBe(true);
      expect(taskOccursOnDate(wedStartMwf, '2026-10-12')).toBe(false);
      expect(taskOccursOnDate(wedStartMwf, '2026-10-14')).toBe(false);
      expect(taskOccursOnDate(wedStartMwf, '2026-10-19')).toBe(true);
      expect(taskOccursOnDate(wedStartMwf, '2026-10-21')).toBe(true);
      expect(taskOccursOnDate(wedStartMwf, '2026-10-23')).toBe(true);
      expect(
        getNextUncompletedOccurrenceDate(
          {
            ...wedStartMwf,
            completionHistory: [
              completionTimestampForDate('2026-10-07'),
              completionTimestampForDate('2026-10-09'),
            ],
          },
          new Date(2026, 9, 10, 9, 0)
        )
      ).toBe('2026-10-19');

      // Mon/Wed every 2 weeks starting Friday Oct 9 -> first match is Mon Oct 12, then Wed Oct 14, skip Oct 19/21, then Oct 26/28
      const friStartMw = recurringTask({
        id: 'mw-2w-fri',
        title: 'Biweekly MW (Fri anchor)',
        startDate: '2026-10-09', // Friday
        dueAt: '2026-10-09',
        recurrence: {
          type: 'fixed_interval',
          intervalValue: 2,
          intervalUnit: 'weeks',
          weekdays: [1, 3],
        },
      });
      expect(taskOccursOnDate(friStartMw, '2026-10-12')).toBe(true);
      expect(taskOccursOnDate(friStartMw, '2026-10-14')).toBe(true);
      expect(taskOccursOnDate(friStartMw, '2026-10-19')).toBe(false);
      expect(taskOccursOnDate(friStartMw, '2026-10-26')).toBe(true);
      expect(taskOccursOnDate(friStartMw, '2026-10-28')).toBe(true);

      // Cross-year boundary & endAfterCount alignment on Sunday-started biweekly Sat+Sun
      const yearBoundaryWeekend = recurringTask({
        id: 'weekend-2w-year-boundary',
        title: 'Year boundary weekend',
        startDate: '2026-12-20', // Sunday
        dueAt: '2026-12-20',
        recurrence: {
          type: 'fixed_interval',
          intervalValue: 2,
          intervalUnit: 'weeks',
          weekdays: [6, 0],
        },
      });
      expect(taskOccursOnDate(yearBoundaryWeekend, '2026-12-20')).toBe(true);
      expect(taskOccursOnDate(yearBoundaryWeekend, '2026-12-26')).toBe(false);
      expect(taskOccursOnDate(yearBoundaryWeekend, '2026-12-27')).toBe(false);
      expect(taskOccursOnDate(yearBoundaryWeekend, '2027-01-02')).toBe(true);
      expect(taskOccursOnDate(yearBoundaryWeekend, '2027-01-03')).toBe(true);
      expect(taskOccursOnDate(yearBoundaryWeekend, '2027-01-09')).toBe(false);
      expect(taskOccursOnDate(yearBoundaryWeekend, '2027-01-10')).toBe(false);
      expect(taskOccursOnDate(yearBoundaryWeekend, '2027-01-16')).toBe(true);
      expect(taskOccursOnDate(yearBoundaryWeekend, '2027-01-17')).toBe(true);

      const boundedYearWeekend = {
        ...yearBoundaryWeekend,
        recurrence: { ...yearBoundaryWeekend.recurrence!, endAfterCount: 3 },
        completionHistory: [completionTimestampForDate('2026-12-20')],
      };
      expect(taskOccursOnDate(boundedYearWeekend, '2026-12-20')).toBe(true);
      expect(taskOccursOnDate(boundedYearWeekend, '2027-01-02')).toBe(true);
      expect(taskOccursOnDate(boundedYearWeekend, '2027-01-03')).toBe(true);
      expect(taskOccursOnDate(boundedYearWeekend, '2027-01-16')).toBe(false);
      expect(taskOccursOnDate(boundedYearWeekend, '2027-01-17')).toBe(false);
      expect(getNextUncompletedOccurrenceDate(boundedYearWeekend, new Date(2026, 11, 21, 9, 0))).toBe(
        '2027-01-02'
      );
    });

    it('keeps a series active in isRecurrenceFinished when dueAt > endOnDate but open occurrences remain before endOnDate (Bug I)', () => {
      const series = recurringTask({
        id: 'due-past-end',
        title: 'Weekly Mondays',
        startDate: '2026-02-02', // Mon
        dueAt: '2026-03-02', // later projected due date saved onto task
        recurrence: {
          type: 'fixed_interval',
          intervalValue: 1,
          intervalUnit: 'weeks',
          weekdays: [1],
          endOnDate: '2026-02-16',
        },
        completionHistory: [completionTimestampForDate('2026-02-02')],
      });
      expect(isRecurrenceFinished(series, new Date(2026, 2, 2, 9, 0))).toBe(false);

      const allDone = {
        ...series,
        completionHistory: [
          completionTimestampForDate('2026-02-02'),
          completionTimestampForDate('2026-02-09'),
          completionTimestampForDate('2026-02-16'),
        ],
      };
      expect(isRecurrenceFinished(allDone, new Date(2026, 2, 2, 9, 0))).toBe(true);
    });

    it('ignores future completion dates when checking overdue occurrences and endOnDate completion', () => {
      const daily = recurringTask({
        id: 'future-fixed',
        title: 'Daily routine',
        startDate: '2026-11-10',
        dueAt: '2026-11-10',
        recurrence: {
          type: 'fixed_interval',
          intervalValue: 1,
          intervalUnit: 'days',
          endOnDate: '2026-11-12',
        },
        completionHistory: [
          completionTimestampForDate('2026-11-10'),
          completionTimestampForDate('2026-11-20'), // future date from skewed clock
        ],
      });
      const today = new Date(2026, 10, 12, 9, 0); // 2026-11-12
      expect(getLatestOverdueOccurrenceDate(daily, today)).toBe('2026-11-11');
      expect(getNextUncompletedOccurrenceDate(daily, today)).toBe('2026-11-12');
      expect(isRecurrenceFinished(daily, today)).toBe(false);

      const skippedToday = { ...daily, skippedDates: ['2026-11-12'] };
      expect(getNextUncompletedOccurrenceDate(skippedToday, today)).toBe('2026-11-11');
      expect(getLatestOverdueOccurrenceDate(skippedToday, today)).toBe('2026-11-11');
      expect(isRecurrenceFinished(skippedToday, today)).toBe(false);

      const weeklyWithFuture = recurringTask({
        id: 'future-weekly',
        title: 'Weekly routine',
        startDate: '2026-11-05', // Thu
        dueAt: '2026-11-05',
        recurrence: { type: 'fixed_interval', intervalValue: 1, intervalUnit: 'weeks' },
        completionHistory: [
          completionTimestampForDate('2026-11-05'),
          completionTimestampForDate('2026-11-26'),
        ],
      });
      // Asking on Friday Nov 13: yesterday (Thu Nov 12) is overdue even with future completion on Nov 26
      const friday = new Date(2026, 10, 13, 9, 0);
      expect(getNextUncompletedOccurrenceDate(weeklyWithFuture, friday)).toBe('2026-11-12');
    });

    it('keeps today when open and still looks back past a skipped or completed today (Item E)', () => {
      const base = recurringTask({
        id: 'item-e-daily',
        title: 'Daily vitamins',
        startDate: '2026-11-10',
        dueAt: '2026-11-10',
        recurrence: { type: 'fixed_interval', intervalValue: 1, intervalUnit: 'days' },
        completionHistory: [completionTimestampForDate('2026-11-10')],
      });
      const today = new Date(2026, 10, 12, 9, 0); // 2026-11-12

      // Yesterday (Nov 11) and today (Nov 12) both open -> keep returning today
      expect(getNextUncompletedOccurrenceDate(base, today)).toBe('2026-11-12');

      // Today skipped -> look back and return yesterday
      const todaySkipped = { ...base, skippedDates: ['2026-11-12'] };
      expect(getNextUncompletedOccurrenceDate(todaySkipped, today)).toBe('2026-11-11');

      // Today completed -> look back and return yesterday
      const todayCompleted = {
        ...base,
        completionHistory: [
          completionTimestampForDate('2026-11-10'),
          completionTimestampForDate('2026-11-12'),
        ],
      };
      expect(getNextUncompletedOccurrenceDate(todayCompleted, today)).toBe('2026-11-11');
    });

    it('keeps a daily series unfinished on endOnDate when yesterday is missed and today is completed or skipped', () => {
      const base = recurringTask({
        id: 'end-today-missed-yday',
        title: 'Vitamins',
        startDate: '2026-11-10',
        dueAt: '2026-11-10',
        recurrence: {
          type: 'fixed_interval',
          intervalValue: 1,
          intervalUnit: 'days',
          endOnDate: '2026-11-12',
        },
        completionHistory: [completionTimestampForDate('2026-11-10')],
      });
      const today = new Date(2026, 10, 12, 9, 0);

      const todayDone = {
        ...base,
        completionHistory: [
          completionTimestampForDate('2026-11-10'),
          completionTimestampForDate('2026-11-12'),
        ],
      };
      expect(isRecurrenceFinished(todayDone, today)).toBe(false);

      const todaySkipped = {
        ...base,
        skippedDates: ['2026-11-12'],
      };
      expect(isRecurrenceFinished(todaySkipped, today)).toBe(false);

      const allDone = {
        ...base,
        completionHistory: [
          completionTimestampForDate('2026-11-10'),
          completionTimestampForDate('2026-11-11'),
          completionTimestampForDate('2026-11-12'),
        ],
      };
      expect(isRecurrenceFinished(allDone, today)).toBe(true);
    });
  });
});

