import { describe, expect, it } from 'vitest';
import type { RecurrenceRule, Task } from '../../types/task';
import { completionTimestampForDate, formatDate } from '../dateUtils';
import { getNextUncompletedOccurrenceDate, isTaskActivelySnoozed } from '../fixedRecurrence';
import { isFixedOccurrenceSnoozed, isFixedTaskActivelySnoozed } from '../taskPredicates';
import { formatFixedSnoozedSubtitle, formatRecurringDueSubtitle } from '../recurrenceLabels';
import { getMinimumSnoozeDate, getWindowProgress } from '../windowProgress';
import { compactSyncData, parseSyncPayload } from '../../sync/syncPayload';
import { tasksDueOnDate } from '../calendar';
import { sortRecurringByDueProximity, type RecurringSortEntry } from '../sorting';
import { searchTasks } from '../search';
function makeTask(
  id: string,
  title: string,
  recurrence: RecurrenceRule | null,
  completionHistory: number[] = [],
  overrides: Partial<Task> = {}
): Task {
  return {
    id,
    title,
    dueAt: null,
    startDate: null,
    recurrence,
    completionHistory,
    createdAt: 1000,
    updatedAt: 1000,
    ...overrides,
  };
}

describe('Snooze domain logic', () => {
  describe('Window-periodic (after_completion min 5 max 7 days)', () => {
    const rule: RecurrenceRule = {
      type: 'after_completion',
      intervalValue: 5,
      maxIntervalValue: 7,
      intervalUnit: 'days',
    };

    it('sets stage snoozed, hides from Tasks, preserves ringFill, and expires on snoozedUntil with true overdue status', () => {
      const doneMay10 = completionTimestampForDate('2026-05-10');
      const task = makeTask('w-1', 'Water plants', rule, [doneMay10], {
        snoozedUntil: '2026-05-25',
      });

      const may16 = new Date(2026, 4, 16, 12, 0); // 6 days elapsed (in_window: (6-5)/(7-5)=0.5)
      const snoozed = getWindowProgress(task, may16)!;
      expect(snoozed.stage).toBe('snoozed');
      expect(snoozed.visibleInCustom).toBe(false);
      expect(snoozed.ringFill).toBeCloseTo(0.5, 4);
      expect(snoozed.overdueIntensity).toBe(0);
      expect(snoozed.daysUntilOpen).toBe(9);
      expect(snoozed.nextOpenDateStr).toBe('2026-05-25');
      expect(snoozed.snoozedUntil).toBe('2026-05-25');
      expect(snoozed.detailLabel).toContain('Snoozed until May 25');
      expect(formatRecurringDueSubtitle(task, snoozed, may16)).toBe(
        'Snoozed until May 25 (in 9 days) · every 5–7 days'
      );

      // Expires automatically when today === snoozedUntil (15 days elapsed -> 8 days overdue)
      const may25 = new Date(2026, 4, 25, 12, 0);
      const expired = getWindowProgress(task, may25)!;
      expect(expired.stage).toBe('at_or_past_max');
      expect(expired.visibleInCustom).toBe(true);
      expect(expired.snoozedUntil).toBeNull();
      expect(expired.overdueIntensity).toBeGreaterThan(0);
    });

    it('hides not_done_yet and firstOpenDate routines until snoozedUntil without overwriting firstOpenDate', () => {
      const notDoneTask = makeTask('w-2', 'Clean filter', rule, [], {
        snoozedUntil: '2026-05-25',
      });
      const firstOpenTask = makeTask('w-3', 'Water orchids', rule, [], {
        firstOpenDate: '2026-05-15',
        snoozedUntil: '2026-05-25',
      });
      const may20 = new Date(2026, 4, 20, 12, 0);

      expect(getWindowProgress(notDoneTask, may20)!.stage).toBe('snoozed');
      expect(getWindowProgress(notDoneTask, may20)!.visibleInCustom).toBe(false);
      expect(getWindowProgress(firstOpenTask, may20)!.stage).toBe('snoozed');
      expect(firstOpenTask.firstOpenDate).toBe('2026-05-15');
    });

    it('enforces before_min guard and computes getMinimumSnoozeDate past natural open date', () => {
      const doneMay15 = completionTimestampForDate('2026-05-15');
      // min = 5 days -> opens 2026-05-20
      const task = makeTask('w-4', 'Clean coffee maker', rule, [doneMay15], {
        snoozedUntil: '2026-05-19',
      });
      const may17 = new Date(2026, 4, 17, 12, 0);
      const progress = getWindowProgress(task, may17)!;
      expect(progress.stage).toBe('before_min');
      expect(progress.snoozedUntil).toBeNull();
      expect(getMinimumSnoozeDate(task, may17)).toBe('2026-05-21');
    });

    it('keeps stopped routines as stopped even if snoozedUntil is set', () => {
      const task = makeTask(
        'w-5',
        'Mow lawn',
        { ...rule, endOnDate: '2026-05-15' },
        [],
        { snoozedUntil: '2026-05-25' }
      );
      const may20 = new Date(2026, 4, 20, 12, 0);
      expect(getWindowProgress(task, may20)!.stage).toBe('stopped');
    });
  });

  describe('Annual window', () => {
    const annualRule: RecurrenceRule = {
      type: 'annual_window',
      intervalValue: 1,
      intervalUnit: 'years',
      annualWindows: [{ startMonth: 5, startDay: 1, endMonth: 6, endDay: 30 }],
    };

    it('hides during active window while snoozed and resumes on snoozedUntil', () => {
      const task = makeTask('a-1', 'Annual checkup', annualRule, [], {
        snoozedUntil: '2026-06-01',
      });
      const may20 = new Date(2026, 4, 20, 12, 0);
      const snoozed = getWindowProgress(task, may20)!;
      expect(snoozed.stage).toBe('snoozed');
      expect(snoozed.visibleInCustom).toBe(false);
      expect(formatRecurringDueSubtitle(task, snoozed, may20)).toContain('Snoozed until Jun 1');

      const june1 = new Date(2026, 5, 1, 12, 0);
      const resumed = getWindowProgress(task, june1)!;
      expect(resumed.stage).toBe('in_window');
      expect(resumed.visibleInCustom).toBe(true);
    });
  });

  describe('Fixed recurring (Option A1 pause range [snoozedFrom, snoozedUntil))', () => {
    const dailyRule: RecurrenceRule = {
      type: 'fixed_interval',
      intervalValue: 1,
      intervalUnit: 'days',
    };

    it('isFixedTaskActivelySnoozed is true while todayStr < snoozedUntil and false on/after', () => {
      const task = makeTask('f-1', 'Daily vitamins', dailyRule, [], {
        startDate: '2026-05-01',
        snoozedFrom: '2026-05-20',
        snoozedUntil: '2026-05-25',
      });
      expect(isFixedTaskActivelySnoozed(task, '2026-05-24')).toBe(true);
      expect(isFixedTaskActivelySnoozed(task, '2026-05-25')).toBe(false);
    });

    it('tasksDueOnDate suppresses uncompleted occurrences in [snoozedFrom, snoozedUntil) while preserving completed/outside dates', () => {
      const task = makeTask(
        'f-2',
        'Daily vitamins',
        dailyRule,
        [completionTimestampForDate('2026-05-22')],
        {
          startDate: '2026-05-15',
          dueAt: '2026-05-15',
          snoozedFrom: '2026-05-20',
          snoozedUntil: '2026-05-25',
        }
      );

      expect(tasksDueOnDate([task], '2026-05-19')).toHaveLength(1);
      expect(tasksDueOnDate([task], '2026-05-20')).toHaveLength(0);
      expect(tasksDueOnDate([task], '2026-05-24')).toHaveLength(0);
      expect(tasksDueOnDate([task], '2026-05-25')).toHaveLength(1);
      expect(isFixedOccurrenceSnoozed(task, '2026-05-22')).toBe(false);
    });

    it('getNextUncompletedOccurrenceDate skips overdue/paused dates while away and on return', () => {
      const task = makeTask(
        'f-3',
        'Take out trash',
        dailyRule,
        [completionTimestampForDate('2026-05-17')],
        {
          startDate: '2026-05-01',
          dueAt: '2026-05-18',
          snoozedFrom: '2026-05-20',
          snoozedUntil: '2026-05-25',
        }
      );

      // While away on May 21: pre-existing May 18-19 overdue is suppressed and returns May 25
      expect(getNextUncompletedOccurrenceDate(task, new Date(2026, 4, 21, 12, 0))).toBe('2026-05-25');

      // Task completed May 19, snoozed [May 20, May 25): on return May 25, May 20..24 never pile up as overdue
      const cleanTrip = makeTask(
        'f-4',
        'Daily walk',
        dailyRule,
        [completionTimestampForDate('2026-05-19')],
        {
          startDate: '2026-05-01',
          dueAt: '2026-05-20',
          snoozedFrom: '2026-05-20',
          snoozedUntil: '2026-05-25',
        }
      );
      expect(getNextUncompletedOccurrenceDate(cleanTrip, new Date(2026, 4, 25, 12, 0))).toBe(
        '2026-05-25'
      );
    });

    it('formatFixedSnoozedSubtitle and isTaskActivelySnoozed handle active and ended routines', () => {
      const now = new Date(2026, 4, 20, 12, 0);
      const fixedTask = makeTask('f-5', 'Daily', dailyRule, [], {
        startDate: '2026-05-01',
        snoozedFrom: '2026-05-20',
        snoozedUntil: '2026-05-25',
      });
      expect(formatFixedSnoozedSubtitle(fixedTask, now)).toBe(
        'Snoozed until May 25 (in 5 days) · Every day'
      );

      const windowTask = makeTask(
        'w-6',
        'Filter',
        { type: 'after_completion', intervalValue: 5, maxIntervalValue: 7, intervalUnit: 'days' },
        [],
        { snoozedUntil: '2026-05-28' }
      );
      const stoppedTask = makeTask(
        's-6',
        'Stopped',
        {
          type: 'after_completion',
          intervalValue: 5,
          maxIntervalValue: 7,
          intervalUnit: 'days',
          endOnDate: '2026-05-19',
        },
        [],
        { snoozedUntil: '2026-05-28' }
      );
      const finishedFixed = makeTask(
        'f-6',
        'Ended',
        { ...dailyRule, endAfterCount: 1 },
        [completionTimestampForDate('2026-05-10')],
        { startDate: '2026-05-10', snoozedFrom: '2026-05-20', snoozedUntil: '2026-05-25' }
      );

      expect(isTaskActivelySnoozed(windowTask, now)).toBe(true);
      expect(isTaskActivelySnoozed(fixedTask, now)).toBe(true);
      expect(isTaskActivelySnoozed(stoppedTask, now)).toBe(false);
      expect(isTaskActivelySnoozed(finishedFixed, now)).toBe(false);
    });
  });

  describe('Sorting & Search', () => {
    it('places snoozed window and fixed entries in Upcoming tier 4 ordered by days until snoozedUntil', () => {
      const now = new Date(2026, 4, 20, 12, 0);
      const activeWin = makeTask(
        'w-active',
        'Active window',
        { type: 'after_completion', intervalValue: 5, maxIntervalValue: 7, intervalUnit: 'days' },
        []
      );
      const snoozedWinLater = makeTask(
        'w-later',
        'Snoozed later',
        { type: 'after_completion', intervalValue: 5, maxIntervalValue: 7, intervalUnit: 'days' },
        [],
        { snoozedUntil: '2026-05-28' }
      );
      const snoozedFixedEarlier = makeTask(
        'f-earlier',
        'Snoozed earlier',
        { type: 'fixed_interval', intervalValue: 1, intervalUnit: 'days' },
        [],
        { startDate: '2026-05-01', snoozedFrom: '2026-05-20', snoozedUntil: '2026-05-24' }
      );

      const entries: RecurringSortEntry[] = [
        {
          kind: 'window',
          raw: snoozedWinLater,
          progress: getWindowProgress(snoozedWinLater, now)!,
          subtitle: '',
        },
        {
          kind: 'fixed',
          raw: snoozedFixedEarlier,
          projected: snoozedFixedEarlier,
          nextDate: getNextUncompletedOccurrenceDate(snoozedFixedEarlier, now),
          subtitle: '',
        },
        {
          kind: 'window',
          raw: activeWin,
          progress: getWindowProgress(activeWin, now)!,
          subtitle: '',
        },
      ];

      const sorted = sortRecurringByDueProximity(entries, now);
      expect(sorted.map((e) => e.raw.id)).toEqual(['w-active', 'f-earlier', 'w-later']);
    });

    it('annotates snoozed recurring tasks in searchTasks results', () => {
      const now = new Date(2026, 4, 20, 12, 0);
      const windowTask = makeTask(
        'w-8',
        'Vacation plants',
        { type: 'after_completion', intervalValue: 5, maxIntervalValue: 7, intervalUnit: 'days' },
        [],
        { snoozedUntil: '2026-05-28' }
      );
      const fixedTask = makeTask(
        'f-8',
        'Vacation trash',
        { type: 'fixed_interval', intervalValue: 1, intervalUnit: 'weeks', weekdays: [1] },
        [],
        { startDate: '2026-05-04', snoozedFrom: '2026-05-20', snoozedUntil: '2026-05-30' }
      );

      const res = searchTasks([windowTask, fixedTask], 'Vacation', now);
      expect(res.active).toHaveLength(2);
      expect(res.active.find((item) => item.id === 'w-8')?.subtitle).toBe('Snoozed until May 28');
      expect(res.active.find((item) => item.id === 'f-8')?.subtitle).toBe('Snoozed until May 30');
    });
  });

  describe('Sync payload (parseSyncJson, compactSyncData)', () => {
    it('preserves valid snoozedUntil/snoozedFrom, explicit null, strips invalid strings and snoozedFrom on window tasks', () => {
      const payload = JSON.stringify({
        version: 1,
        exportedAt: 5000,
        tasks: [
          {
            id: 'win-sync',
            title: 'Window',
            recurrence: {
              type: 'after_completion',
              intervalValue: 5,
              maxIntervalValue: 7,
              intervalUnit: 'days',
            },
            snoozedUntil: '2026-06-01',
            snoozedFrom: '2026-05-20',
            completionHistory: [],
            createdAt: 100,
            updatedAt: 200,
          },
          {
            id: 'fixed-sync',
            title: 'Fixed',
            recurrence: {
              type: 'fixed_interval',
              intervalValue: 1,
              intervalUnit: 'weeks',
            },
            snoozedFrom: '2026-05-15',
            snoozedUntil: '2026-05-30',
            completionHistory: [],
            createdAt: 100,
            updatedAt: 200,
          },
          {
            id: 'cleared-sync',
            title: 'Cleared',
            recurrence: {
              type: 'fixed_interval',
              intervalValue: 1,
              intervalUnit: 'days',
            },
            snoozedFrom: null,
            snoozedUntil: null,
            completionHistory: [],
            createdAt: 100,
            updatedAt: 200,
          },
          {
            id: 'bogus-sync',
            title: 'Bogus',
            recurrence: {
              type: 'after_completion',
              intervalValue: 3,
              maxIntervalValue: 5,
              intervalUnit: 'days',
            },
            snoozedUntil: 'not-a-date',
            completionHistory: [],
            createdAt: 100,
            updatedAt: 200,
          },
        ],
      });

      const parsed = parseSyncPayload(payload, { now: 6000 });
      const byId = new Map(parsed.tasks.map((t) => [t.id, t]));
      expect(byId.get('win-sync')?.snoozedUntil).toBe('2026-06-01');
      expect(byId.get('win-sync')?.snoozedFrom).toBeUndefined();
      expect(byId.get('fixed-sync')?.snoozedFrom).toBe('2026-05-15');
      expect(byId.get('fixed-sync')?.snoozedUntil).toBe('2026-05-30');
      expect(byId.get('cleared-sync')?.snoozedFrom).toBeNull();
      expect(byId.get('cleared-sync')?.snoozedUntil).toBeNull();
      expect(byId.get('bogus-sync')?.snoozedUntil).toBeUndefined();

      const compacted = compactSyncData({ version: 1, exportedAt: 6000, tasks: parsed.tasks });
      const compactById = new Map(compacted.tasks.map((t) => [t.id, t]));
      expect(compactById.get('fixed-sync')?.snoozedUntil).toBe('2026-05-30');
      expect(compactById.get('cleared-sync')?.snoozedUntil).toBeNull();
      expect(formatDate(new Date(2026, 4, 20))).toBe('2026-05-20');
    });
  });
});
