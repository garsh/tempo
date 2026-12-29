import { describe, expect, it } from 'vitest';
import {
  formatFixedRecurringListSubtitle,
  formatFixedSnoozedSubtitle,
  formatLastDonePhrase,
  formatNextWindowRangeSubtitle,
  formatRecurringListSubtitle,
} from '../recurrenceLabels';
describe('Recurring list subtitles', () => {
  const now = new Date(2026, 4, 20, 12, 0); // 2026-05-20 local

  it('formatLastDonePhrase: no completion history', () => {
    expect(formatLastDonePhrase({ completionHistory: [] }, now)).toBeNull();
  });

  it('formatLastDonePhrase: done today', () => {
    expect(formatLastDonePhrase({ completionHistory: [new Date(2026, 4, 20, 8, 0).getTime()] }, now)).toBe('Done today');
  });

  it('formatLastDonePhrase: last done yesterday', () => {
    expect(formatLastDonePhrase({ completionHistory: [new Date(2026, 4, 19, 10, 0).getTime()] }, now)).toBe('Last done yesterday');
  });

  it('formatLastDonePhrase: last done 4 days ago', () => {
    expect(formatLastDonePhrase({ completionHistory: [new Date(2026, 4, 16, 8, 0).getTime()] }, now)).toBe('Last done 4 days ago');
  });

  const biweekly = { type: 'fixed_interval' as const, intervalValue: 2, intervalUnit: 'weeks' as const };
  const doneMay6 = { recurrence: biweekly, completionHistory: [new Date(2026, 4, 6, 8, 0).getTime()] };

  it('formatFixedRecurringListSubtitle: last done 14 days ago · 12 days overdue · Every 2 weeks', () => {
    expect(formatFixedRecurringListSubtitle(doneMay6, '2026-05-08', now)).toBe('Last done 14 days ago · 12 days overdue · Every 2 weeks');
  });

  it('formatFixedRecurringListSubtitle: due today keeps last done and the cadence', () => {
    expect(formatFixedRecurringListSubtitle(doneMay6, '2026-05-20', now)).toBe('Last done 14 days ago · Every 2 weeks');
  });

  it('formatFixedRecurringListSubtitle: a future occurrence does not add a countdown', () => {
    expect(formatFixedRecurringListSubtitle(doneMay6, '2026-05-27', now)).toBe('Last done 14 days ago · Every 2 weeks');
  });

  it('formatFixedRecurringListSubtitle: 1 day overdue · Every 2 weeks', () => {
    expect(formatFixedRecurringListSubtitle({ recurrence: biweekly, completionHistory: [] }, '2026-05-19', now)).toBe('1 day overdue · Every 2 weeks');
  });

  it('formatFixedRecurringListSubtitle: Every 2 weeks', () => {
    expect(formatFixedRecurringListSubtitle({ recurrence: biweekly, completionHistory: [] }, null, now)).toBe('Every 2 weeks');
  });

  it('formatRecurringListSubtitle: Last done 6 days ago · 1 day overdue · every 3–5 days', () => {
    expect(formatRecurringListSubtitle({ completionHistory: [new Date(2026, 4, 14, 9, 0).getTime()] }, '1 day overdue · every 3–5 days', now)).toBe('Last done 6 days ago · 1 day overdue · every 3–5 days');
  });

  it('formatRecurringListSubtitle: Snoozed until Jun 1 (in 12 days) · Last done 2 days ago · every 3–5 days', () => {
    expect(formatRecurringListSubtitle({ completionHistory: [new Date(2026, 4, 18, 9, 0).getTime()] }, 'Snoozed until Jun 1 (in 12 days) · every 3–5 days', now)).toBe('Snoozed until Jun 1 (in 12 days) · Last done 2 days ago · every 3–5 days');
  });

  it('formatRecurringListSubtitle: Not done yet · every 3–5 days', () => {
    expect(formatRecurringListSubtitle({ completionHistory: [] }, 'Not done yet · every 3–5 days', now)).toBe('Not done yet · every 3–5 days');
  });

  it('formatRecurringListSubtitle: Done today · Opens in 1 day · every 3–5 days', () => {
    expect(formatRecurringListSubtitle({ completionHistory: [new Date(2026, 4, 20, 8, 0).getTime()] }, 'Opens in 1 day · every 3–5 days', now)).toBe('Done today · Opens in 1 day · every 3–5 days');
  });

  const daily = { type: 'fixed_interval' as const, intervalValue: 1, intervalUnit: 'days' as const };

  it('formatFixedSnoozedSubtitle: Snoozed until May 25 (in 5 days) · Every day', () => {
    expect(formatFixedSnoozedSubtitle({ recurrence: daily, snoozedUntil: '2026-05-25', completionHistory: [] }, now)).toBe('Snoozed until May 25 (in 5 days) · Every day');
  });

  it('formatFixedSnoozedSubtitle: Snoozed until May 25 (in 5 days) · Last done 4 days ago · Every day', () => {
    expect(formatFixedSnoozedSubtitle({ recurrence: daily, snoozedUntil: '2026-05-25', completionHistory: [new Date(2026, 4, 16, 8, 0).getTime()] }, now)).toBe('Snoozed until May 25 (in 5 days) · Last done 4 days ago · Every day');
  });

  describe('formatNextWindowRangeSubtitle', () => {
    const approx = {
      type: 'after_completion' as const,
      intervalValue: 2,
      maxIntervalValue: 4,
      intervalUnit: 'weeks' as const,
    };
    const spring = { startMonth: 3, startDay: 1, endMonth: 5, endDay: 31 };
    const annual = {
      type: 'annual_window' as const,
      intervalValue: 1,
      intervalUnit: 'years' as const,
      annualWindows: [spring],
    };

    it('formats same-year, cross-year, and single-day approximate ranges', () => {
      expect(
        formatNextWindowRangeSubtitle(
          { recurrence: approx },
          { startStr: '2026-06-01', endStr: '2026-06-15' },
          now
        )
      ).toBe('Due Jun 1 – Jun 15');

      expect(
        formatNextWindowRangeSubtitle(
          { recurrence: approx },
          { startStr: '2026-12-28', endStr: '2027-01-12' },
          now
        )
      ).toBe('Due Dec 28 – Jan 12, 2027');

      expect(
        formatNextWindowRangeSubtitle(
          { recurrence: approx },
          { startStr: '2026-06-10', endStr: '2026-06-10' },
          now
        )
      ).toBe('Due Jun 10');
    });

    it('formats unclipped annual windows cleanly and switches to date range when clipped', () => {
      expect(
        formatNextWindowRangeSubtitle(
          { recurrence: annual },
          { startStr: '2026-03-01', endStr: '2026-05-31', annualWindow: spring },
          now
        )
      ).toBe('Due Mar–May');

      expect(
        formatNextWindowRangeSubtitle(
          { recurrence: annual },
          {
            startStr: '2026-04-10',
            endStr: '2026-05-31',
            annualWindow: spring,
            snoozeClipped: true,
          },
          now
        )
      ).toBe('Due Apr 10 – May 31');

      expect(
        formatNextWindowRangeSubtitle(
          { recurrence: annual },
          {
            startStr: '2026-03-01',
            endStr: '2026-05-15',
            annualWindow: spring,
            endClipped: true,
          },
          now
        )
      ).toBe('Due Mar 1 – May 15');
    });
  });
});
