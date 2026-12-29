import { describe, expect, it } from 'vitest';
import { findMidpointReorderUpdate } from '../../db/taskReorder';
import { addInterval, formatDate } from '../dateUtils';
import {
  getNextUncompletedOccurrenceDate,
  getSkipOccurrenceDate,
  taskOccursOnDate,
} from '../fixedRecurrence';
import { formatLastDonePhrase, formatRecurringDueSubtitle } from '../recurrenceLabels';
import { getNextWindowRange, getWindowProgress, isWindowStopped } from '../windowProgress';
import { parseSyncPayload } from '../../sync/syncPayload';
import { completedTasksOnDate, tasksDueOnDate } from '../calendar';
import { sortManuallyOrderedTasks, sortWindowTasks } from '../sorting';
import { searchTasks } from '../search';
import type { RecurrenceRule, Task } from '../../types/task';

function makeWindowTask(
  id: string,
  title: string,
  recurrence: RecurrenceRule,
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

function makeUndatedOneTime(id: string, title: string, overrides: Partial<Task> = {}): Task {
  return {
    id,
    title,
    dueAt: null,
    recurrence: null,
    completionHistory: [],
    createdAt: 1000,
    updatedAt: 1000,
    ...overrides,
  };
}

describe('Approximate Window Periodic & Undated One-Time Domain Logic', () => {
  describe('getWindowProgress', () => {
    const rule: RecurrenceRule = {
      type: 'after_completion',
      intervalValue: 3,
      maxIntervalValue: 5,
      intervalUnit: 'days',
    };

    it('treats never-completed routines as not_done_yet (visible in Tasks, 1.0 ring fill)', () => {
      const task = makeWindowTask('w-1', 'Clean filter', rule, []);
      const progress = getWindowProgress(task, new Date(2026, 4, 20, 12, 0));
      expect(progress).not.toBeNull();
      expect(progress!.stage).toBe('not_done_yet');
      expect(progress!.visibleInCustom).toBe(true);
      expect(progress!.ringFill).toBe(1);
      expect(progress!.lastDoneMs).toBeNull();
      expect(progress!.detailLabel).toBe('Not done yet · every 3–5 days');
    });

    it('hides before_min from Tasks while providing muted partial elapsed/min ringFill', () => {
      const lastDone = new Date(2026, 4, 18, 9, 0).getTime();
      const task = makeWindowTask('w-2', 'Wash sheets', rule, [lastDone]);
      const day0 = getWindowProgress(task, new Date(2026, 4, 18, 20, 0))!;
      expect(day0.stage).toBe('before_min');
      expect(day0.visibleInCustom).toBe(false);
      expect(day0.doneToday).toBe(true);
      expect(day0.ringFill).toBe(0);

      const day2 = getWindowProgress(task, new Date(2026, 4, 20, 10, 0))!;
      expect(day2.stage).toBe('before_min');
      expect(day2.visibleInCustom).toBe(false);
      expect(day2.ringFill).toBeCloseTo(2 / 3, 4);
    });

    it('shows in_window starting at min with 0.08 minimum ring floor and fills linearly toward max', () => {
      const lastDone = new Date(2026, 4, 10, 12, 0).getTime();
      const task = makeWindowTask('w-3', 'Water orchids', rule, [lastDone]);

      const onMin = getWindowProgress(task, new Date(2026, 4, 13, 12, 0))!;
      expect(onMin.stage).toBe('in_window');
      expect(onMin.visibleInCustom).toBe(true);
      expect(onMin.ringFill).toBe(0.08);
      expect(onMin.sortScore).toBe(0);

      const mid = getWindowProgress(task, new Date(2026, 4, 14, 12, 0))!;
      expect(mid.stage).toBe('in_window');
      expect(mid.ringFill).toBe(0.5);
      expect(mid.sortScore).toBe(0.5);
    });

    it('escalates past max with full ring and overdueIntensity > 0', () => {
      const lastDone = new Date(2026, 4, 10, 12, 0).getTime();
      const task = makeWindowTask('w-4', 'Clean coffee maker', rule, [lastDone]);

      const atMax = getWindowProgress(task, new Date(2026, 4, 15, 12, 0))!;
      expect(atMax.stage).toBe('at_or_past_max');
      expect(atMax.visibleInCustom).toBe(true);
      expect(atMax.ringFill).toBe(1);
      expect(atMax.overdueIntensity).toBe(0);

      const pastMax = getWindowProgress(task, new Date(2026, 4, 18, 12, 0))!;
      expect(pastMax.stage).toBe('at_or_past_max');
      expect(pastMax.ringFill).toBe(1);
      expect(pastMax.overdueIntensity).toBeCloseTo(3 / 5, 4);
      expect(pastMax.sortScore).toBeGreaterThan(atMax.sortScore);
    });

    it('supports tight [N, N] window and normalizes legacy after_completion without maxIntervalValue', () => {
      const lastDone = new Date(2026, 4, 1, 12, 0).getTime();
      const tight = makeWindowTask(
        'w-5',
        'Tight window',
        { type: 'after_completion', intervalValue: 14, maxIntervalValue: 14, intervalUnit: 'days' },
        [lastDone]
      );
      const day13 = getWindowProgress(tight, new Date(2026, 4, 14, 12, 0))!;
      expect(day13.stage).toBe('before_min');
      expect(day13.visibleInCustom).toBe(false);

      const day14 = getWindowProgress(tight, new Date(2026, 4, 15, 12, 0))!;
      expect(day14.stage).toBe('at_or_past_max');
      expect(day14.visibleInCustom).toBe(true);
      expect(day14.ringFill).toBe(1);

      const legacy = makeWindowTask(
        'w-legacy',
        'Legacy after completion',
        { type: 'after_completion', intervalValue: 14, intervalUnit: 'days' },
        [lastDone]
      );
      const legacyDay14 = getWindowProgress(legacy, new Date(2026, 4, 15, 12, 0))!;
      expect(legacyDay14.stage).toBe('at_or_past_max');
      expect(legacyDay14.minDays).toBe(14);
      expect(legacyDay14.maxDays).toBe(14);
    });

    it('formats expanded detailLabel text with full unit names and clear elapsed wording', () => {
      const now = new Date(2026, 4, 20, 12, 0);

      const neverMonths = makeWindowTask(
        'd-months',
        'Flush water heater',
        { type: 'after_completion', intervalValue: 11, maxIntervalValue: 13, intervalUnit: 'months' },
        []
      );
      expect(getWindowProgress(neverMonths, now)!.detailLabel).toBe(
        'Not done yet · every 11–13 months'
      );

      const day0 = makeWindowTask('d-0', 'Filter', rule, [new Date(2026, 4, 20, 8, 0).getTime()]);
      expect(getWindowProgress(day0, now)!.detailLabel).toBe('Done today · every 3–5 days');

      const day2 = makeWindowTask('d-2', 'Filter', rule, [new Date(2026, 4, 18, 8, 0).getTime()]);
      expect(getWindowProgress(day2, now)!.detailLabel).toBe('Last done 2 days ago · every 3–5 days');

      const inWin = makeWindowTask('d-4', 'Filter', rule, [new Date(2026, 4, 16, 8, 0).getTime()]);
      expect(getWindowProgress(inWin, now)!.detailLabel).toBe('Last done 4 days ago · every 3–5 days');

      const atMax = makeWindowTask('d-5', 'Filter', rule, [new Date(2026, 4, 15, 8, 0).getTime()]);
      expect(getWindowProgress(atMax, now)!.detailLabel).toBe('Last done 5 days ago · every 3–5 days');

      const overdue = makeWindowTask('d-8', 'Filter', rule, [new Date(2026, 4, 12, 8, 0).getTime()]);
      expect(getWindowProgress(overdue, now)!.detailLabel).toBe(
        'Last done 8 days ago · every 3–5 days (overdue)'
      );

      const stopped = makeWindowTask(
        'd-stop',
        'Mow',
        {
          type: 'after_completion',
          intervalValue: 7,
          maxIntervalValue: 10,
          intervalUnit: 'days',
          endOnDate: '2026-05-01',
        },
        [new Date(2026, 4, 1, 8, 0).getTime()]
      );
      expect(getWindowProgress(stopped, now)!.detailLabel).toBe('Stopped · every 7–10 days');
    });

    it('exposes daysUntilOpen, daysUntilMax, null nextOpenDateStr, and formats concise due subtitles', () => {
      const now = new Date(2026, 4, 20, 12, 0);

      const notDone = makeWindowTask('sub-never', 'Clean filter', rule, []);
      const pNotDone = getWindowProgress(notDone, now)!;
      expect(pNotDone.daysUntilOpen).toBeNull();
      expect(pNotDone.daysUntilMax).toBeNull();
      expect(pNotDone.nextOpenDateStr).toBeNull();
      expect(formatRecurringDueSubtitle(notDone, pNotDone, now)).toBe(
        'Not done yet · every 3–5 days'
      );

      const openIn1 = makeWindowTask('sub-open1', 'Filter', rule, [
        new Date(2026, 4, 18, 9, 0).getTime(),
      ]);
      const pOpen1 = getWindowProgress(openIn1, now)!;
      expect(pOpen1.daysUntilOpen).toBe(1);
      expect(pOpen1.daysUntilMax).toBe(3);
      expect(pOpen1.nextOpenDateStr).toBeNull();
      expect(formatRecurringDueSubtitle(openIn1, pOpen1, now)).toBe(
        'Opens in 1 day · every 3–5 days'
      );

      const openIn2 = makeWindowTask('sub-open2', 'Filter', rule, [
        new Date(2026, 4, 19, 9, 0).getTime(),
      ]);
      const pOpen2 = getWindowProgress(openIn2, now)!;
      expect(pOpen2.daysUntilOpen).toBe(2);
      expect(pOpen2.daysUntilMax).toBe(4);
      expect(formatRecurringDueSubtitle(openIn2, pOpen2, now)).toBe(
        'Opens in 2 days · every 3–5 days'
      );

      const longWait = makeWindowTask(
        'sub-months',
        'Flush water heater',
        { type: 'after_completion', intervalValue: 11, maxIntervalValue: 13, intervalUnit: 'months' },
        [new Date(2026, 4, 20, 8, 0).getTime()]
      );
      const pLong = getWindowProgress(longWait, now)!;
      expect(pLong.daysUntilOpen).toBeGreaterThanOrEqual(330);
      expect(formatRecurringDueSubtitle(longWait, pLong, now)).toBe(
        'Opens in 11 months · every 11–13 months'
      );

      const left2 = makeWindowTask('sub-left2', 'Filter', rule, [
        new Date(2026, 4, 17, 9, 0).getTime(),
      ]);
      const pLeft2 = getWindowProgress(left2, now)!;
      expect(pLeft2.daysUntilOpen).toBe(0);
      expect(pLeft2.daysUntilMax).toBe(2);
      expect(formatRecurringDueSubtitle(left2, pLeft2, now)).toBe('2 days left · every 3–5 days');

      const left1 = makeWindowTask('sub-left1', 'Filter', rule, [
        new Date(2026, 4, 16, 9, 0).getTime(),
      ]);
      const pLeft1 = getWindowProgress(left1, now)!;
      expect(pLeft1.daysUntilOpen).toBe(0);
      expect(pLeft1.daysUntilMax).toBe(1);
      expect(formatRecurringDueSubtitle(left1, pLeft1, now)).toBe('1 day left · every 3–5 days');

      const lastDayRange = makeWindowTask('sub-max', 'Filter', rule, [
        new Date(2026, 4, 15, 9, 0).getTime(),
      ]);
      const pMaxRange = getWindowProgress(lastDayRange, now)!;
      expect(pMaxRange.daysUntilOpen).toBe(0);
      expect(pMaxRange.daysUntilMax).toBe(0);
      expect(formatRecurringDueSubtitle(lastDayRange, pMaxRange, now)).toBe(
        'Last day of window · every 3–5 days'
      );

      const tightDue = makeWindowTask(
        'sub-tight',
        'Exact approx',
        { type: 'after_completion', intervalValue: 14, maxIntervalValue: 14, intervalUnit: 'days' },
        [new Date(2026, 4, 6, 9, 0).getTime()]
      );
      const pTight = getWindowProgress(tightDue, now)!;
      expect(pTight.daysUntilOpen).toBe(0);
      expect(pTight.daysUntilMax).toBe(0);
      expect(formatRecurringDueSubtitle(tightDue, pTight, now)).toBe(
        'Due today · every 14 days'
      );

      const overdue1 = makeWindowTask('sub-over1', 'Filter', rule, [
        new Date(2026, 4, 14, 9, 0).getTime(),
      ]);
      const pOver1 = getWindowProgress(overdue1, now)!;
      expect(pOver1.daysUntilOpen).toBe(0);
      expect(pOver1.daysUntilMax).toBe(-1);
      expect(formatRecurringDueSubtitle(overdue1, pOver1, now)).toBe(
        '1 day overdue · every 3–5 days'
      );

      const overdue3 = makeWindowTask('sub-over3', 'Filter', rule, [
        new Date(2026, 4, 12, 9, 0).getTime(),
      ]);
      const pOver3 = getWindowProgress(overdue3, now)!;
      expect(pOver3.daysUntilOpen).toBe(0);
      expect(pOver3.daysUntilMax).toBe(-3);
      expect(formatRecurringDueSubtitle(overdue3, pOver3, now)).toBe(
        '3 days overdue · every 3–5 days'
      );

      const stopped = makeWindowTask(
        'sub-stop',
        'Mow',
        {
          type: 'after_completion',
          intervalValue: 7,
          maxIntervalValue: 10,
          intervalUnit: 'days',
          endOnDate: '2026-05-01',
        },
        [new Date(2026, 4, 1, 8, 0).getTime()]
      );
      const pStopped = getWindowProgress(stopped, now)!;
      expect(pStopped.daysUntilOpen).toBeNull();
      expect(pStopped.daysUntilMax).toBeNull();
      expect(pStopped.nextOpenDateStr).toBeNull();
      expect(formatRecurringDueSubtitle(stopped, pStopped, now)).toBe(
        'Stopped · every 7–10 days'
      );
    });
  });

  describe('addInterval with years, unconstrained months, and month/leap clamping', () => {
    it('adds years and months > 12 while clamping shorter months and leap days', () => {
      expect(formatDate(addInterval(new Date(2026, 0, 15), 2, 'years'))).toBe('2028-01-15');
      expect(formatDate(addInterval(new Date(2026, 0, 15), 18, 'months'))).toBe('2027-07-15');
      expect(formatDate(addInterval(new Date(2026, 0, 31), 1, 'months'))).toBe('2026-02-28');
      expect(formatDate(addInterval(new Date(2024, 1, 29), 1, 'years'))).toBe('2025-02-28');
      expect(formatDate(addInterval(new Date(2024, 1, 29), 4, 'years'))).toBe('2028-02-29');
    });
  });

  describe('isWindowStopped with seasonal / explicit endOnDate', () => {
    const seasonalRule: RecurrenceRule = {
      type: 'after_completion',
      intervalValue: 7,
      maxIntervalValue: 10,
      intervalUnit: 'days',
      endOnDate: '2026-10-31',
    };

    it('remains active up to endOnDate until completed on endOnDate or date advances past endOnDate', () => {
      const doneOct10 = new Date(2026, 9, 10, 12, 0).getTime();
      const task = makeWindowTask('mow', 'Mow lawn', seasonalRule, [doneOct10]);

      expect(isWindowStopped(task, new Date(2026, 9, 30, 12, 0))).toBe(false);
      expect(isWindowStopped(task, new Date(2026, 9, 31, 12, 0))).toBe(false);

      const doneOnEnd = {
        ...task,
        completionHistory: [doneOct10, new Date(2026, 9, 31, 14, 0).getTime()],
      };
      expect(isWindowStopped(doneOnEnd, new Date(2026, 9, 31, 18, 0))).toBe(true);
      expect(isWindowStopped(task, new Date(2026, 10, 1, 9, 0))).toBe(true);
    });
  });

  describe('Zero calendar leakage & Calendar Completed projection', () => {
    it('keeps undated one-time and window tasks off due lists/occurrences while showing completions on calendar dates', () => {
      const doneMay12 = new Date(2026, 4, 12, 15, 0).getTime();
      const windowTask = makeWindowTask(
        'win-cal',
        'Descaler',
        { type: 'after_completion', intervalValue: 1, maxIntervalValue: 2, intervalUnit: 'months' },
        [doneMay12],
        { dueAt: '2026-05-20' } // Even if stale dueAt is present, it must not leak
      );
      const openUndated = makeUndatedOneTime('u-open', 'Organize cables');
      const doneUndated = makeUndatedOneTime('u-done', 'Replace batteries', {
        dueAt: '2026-05-12',
        completedAt: doneMay12,
        completionHistory: [doneMay12],
      });

      expect(taskOccursOnDate(windowTask, '2026-05-20')).toBe(false);
      expect(taskOccursOnDate(openUndated, '2026-05-20')).toBe(false);
      expect(getNextUncompletedOccurrenceDate(windowTask, new Date(2026, 4, 20))).toBeNull();
      expect(getNextUncompletedOccurrenceDate(openUndated, new Date(2026, 4, 20))).toBeNull();
      expect(getSkipOccurrenceDate(windowTask, '2026-05-20')).toBeNull();

      expect(tasksDueOnDate([windowTask, openUndated], '2026-05-20')).toEqual([]);

      const completedMay12 = completedTasksOnDate([windowTask, openUndated, doneUndated], '2026-05-12');
      expect(completedMay12.map((t) => t.id)).toEqual(['win-cal', 'u-done']);
      expect(completedMay12[0].dueAt).toBeNull();
      expect(completedMay12[0].completedAt).toBe(doneMay12);
    });
  });

  describe('Sorting & Search', () => {
    it('sortWindowTasks orders overdue/urgent first, then in_window/not_done_yet, then before_min', () => {
      const now = new Date(2026, 4, 20, 12, 0);
      const rule: RecurrenceRule = {
        type: 'after_completion',
        intervalValue: 3,
        maxIntervalValue: 5,
        intervalUnit: 'days',
      };
      const beforeMin = makeWindowTask('t-before', 'Fresh', rule, [new Date(2026, 4, 19, 12, 0).getTime()]);
      const inWin = makeWindowTask('t-win', 'In Window', rule, [new Date(2026, 4, 16, 12, 0).getTime()]);
      const notDone = makeWindowTask('t-never', 'Never Done', rule, []);
      const overdue = makeWindowTask('t-over', 'Overdue', rule, [new Date(2026, 4, 10, 12, 0).getTime()]);

      const sorted = sortWindowTasks([beforeMin, inWin, notDone, overdue], now);
      expect(sorted.map((t) => t.id)).toEqual(['t-over', 't-never', 't-win', 't-before']);
    });

    it('sortManuallyOrderedTasks respects sortOrder ascending and falls back to createdAt with nulls last', () => {
      const u1 = makeUndatedOneTime('u1', 'Third unordered', { createdAt: 300 });
      const u2 = makeUndatedOneTime('u2', 'Second ordered', { sortOrder: 2000, createdAt: 50 });
      const u3 = makeUndatedOneTime('u3', 'First ordered', { sortOrder: 1000, createdAt: 500 });
      const u4 = makeUndatedOneTime('u4', 'First unordered', { createdAt: 100 });

      const sorted = sortManuallyOrderedTasks([u1, u2, u3, u4]);
      expect(sorted.map((t) => t.id)).toEqual(['u3', 'u2', 'u4', 'u1']);
    });

    it('searchTasks finds active and stopped window tasks without phantom future dates', () => {
      const now = new Date(2026, 4, 20, 12, 0);
      const doneMay10 = new Date(2026, 4, 10, 12, 0).getTime();
      const activeWin = makeWindowTask(
        's-active',
        'Clean coffee grinder',
        { type: 'after_completion', intervalValue: 2, maxIntervalValue: 3, intervalUnit: 'weeks' },
        [doneMay10]
      );
      const stoppedWin = makeWindowTask(
        's-stopped',
        'Clean patio coffee table',
        {
          type: 'after_completion',
          intervalValue: 1,
          maxIntervalValue: 2,
          intervalUnit: 'weeks',
          endOnDate: '2026-05-10',
        },
        [doneMay10]
      );

      const res = searchTasks([activeWin, stoppedWin], 'coffee', now);
      expect(res.active.map((r) => r.id)).toEqual(['s-active']);
      expect(res.active[0].jumpDateStr).toBeNull();
      expect(res.active[0].task.dueAt).toBeNull();

      expect(res.completed.map((r) => r.id)).toEqual(['s-stopped']);
      expect(res.completed[0].completable).toBe(false);
      expect(res.completed[0].jumpDateStr).toBe('2026-05-10');
    });
  });

  describe('parseSyncPayload', () => {
    it('validates years unit, normalizes legacy after_completion, preserves removedCompletions, and clears dueAt/startDate', () => {
      const payload = JSON.stringify({
        version: 1,
        exportedAt: 5000,
        tasks: [
          {
            id: 'win-sync-1',
            title: 'Smoke detector battery',
            dueAt: '2026-06-01',
            startDate: '2026-01-01',
            recurrence: {
              type: 'after_completion',
              intervalValue: 6,
              maxIntervalValue: 3, // smaller than min -> clamped to 6
              intervalUnit: 'months',
            },
            completionHistory: [1000, 2000],
            removedCompletions: [500],
            createdAt: 100,
            updatedAt: 200,
          },
          {
            id: 'legacy-after',
            title: 'Annual checkup',
            recurrence: {
              type: 'after_completion',
              intervalValue: 1,
              intervalUnit: 'years',
            },
            completionHistory: [],
            createdAt: 100,
            updatedAt: 200,
          },
        ],
      });

      const parsed = parseSyncPayload(payload, { now: 6000 });
      expect(parsed.tasks).toHaveLength(2);

      const t1 = parsed.tasks[0];
      expect(t1.recurrence?.maxIntervalValue).toBe(6);
      expect(t1.dueAt).toBeNull();
      expect(t1.startDate).toBeNull();
      expect(t1.removedCompletions).toEqual([500]);

      const t2 = parsed.tasks[1];
      expect(t2.recurrence?.intervalUnit).toBe('years');
      expect(t2.recurrence?.maxIntervalValue).toBe(1);
    });
  });

  describe('findMidpointReorderUpdate', () => {
    it('updates only the single moved item across top, bottom, middle, and trailing-null cases', () => {
      const a = makeUndatedOneTime('a', 'A', { sortOrder: 1000 });
      const b = makeUndatedOneTime('b', 'B', { sortOrder: 2000 });
      const c = makeUndatedOneTime('c', 'C', { sortOrder: 3000 });
      const d = makeUndatedOneTime('d', 'D', { sortOrder: undefined });

      // Move C to top: [c, a, b] -> c gets 1000 - 1000 = 0
      const top = findMidpointReorderUpdate([c, a, b], ['c', 'a', 'b']);
      expect(top).toEqual({ task: c, nextOrder: 0 });

      // Move A to bottom: [b, c, a] -> a gets 3000 + 1000 = 4000
      const bottom = findMidpointReorderUpdate([b, c, a], ['b', 'c', 'a']);
      expect(bottom).toEqual({ task: a, nextOrder: 4000 });

      // Move C between A and B: [a, c, b] -> c gets floor((1000 + 2000)/2) = 1500
      const mid = findMidpointReorderUpdate([a, c, b], ['a', 'c', 'b']);
      expect(mid).toEqual({ task: c, nextOrder: 1500 });

      // Move unordered D between A and B: [a, d, b] -> d gets 1500
      const insertUnordered = findMidpointReorderUpdate([a, d, b], ['a', 'd', 'b']);
      expect(insertUnordered).toEqual({ task: d, nextOrder: 1500 });

      // Placing an item after unordered items triggers full rebalance (null)
      const d2 = makeUndatedOneTime('d2', 'D2', { sortOrder: undefined });
      const afterNull = findMidpointReorderUpdate([d, d2, a], ['d', 'd2', 'a']);
      expect(afterNull).toBeNull();

      // Gap < 2 between tightly packed neighbors triggers full rebalance (null)
      const tightA = makeUndatedOneTime('ta', 'TA', { sortOrder: 1000 });
      const tightB = makeUndatedOneTime('tb', 'TB', { sortOrder: 1001 });
      const tightD = makeUndatedOneTime('td', 'TD', { sortOrder: 1002 });
      const noRoom = findMidpointReorderUpdate([tightA, c, tightB, tightD], ['ta', 'c', 'tb', 'td']);
      expect(noRoom).toBeNull();

      // 1 ordered + 3 unordered dragged within tail -> must trigger full rebalance (null)
      const u1 = makeUndatedOneTime('u1', 'U1', { sortOrder: undefined });
      const u2 = makeUndatedOneTime('u2', 'U2', { sortOrder: undefined });
      const u3 = makeUndatedOneTime('u3', 'U3', { sortOrder: undefined });
      expect(findMidpointReorderUpdate([a, u1, u3, u2], ['a', 'u1', 'u3', 'u2'])).toBeNull();
      expect(findMidpointReorderUpdate([a, u2, u3, u1], ['a', 'u2', 'u3', 'u1'])).toBeNull();

      // 2 ordered with non-1000 gap + 2 unordered swapped -> updates moved unordered task (u2 -> 3000), does not rewrite first item
      const g1 = makeUndatedOneTime('g1', 'G1', { sortOrder: 500 });
      const g2 = makeUndatedOneTime('g2', 'G2', { sortOrder: 2000 });
      expect(findMidpointReorderUpdate([g1, g2, u2, u1], ['g1', 'g2', 'u2', 'u1'])).toEqual({
        task: u2,
        nextOrder: 3000,
      });

      // 2 ordered with non-1000 gap + 3 unordered -> must trigger full rebalance (null)
      expect(findMidpointReorderUpdate([g1, g2, u1, u3, u2], ['g1', 'g2', 'u1', 'u3', 'u2'])).toBeNull();

      // Equal sortOrder tie -> updates tied item or rebalances cleanly (never leaves a tie)
      const tie1 = makeUndatedOneTime('tie1', 'Tie 1', { sortOrder: 1000 });
      const tie2 = makeUndatedOneTime('tie2', 'Tie 2', { sortOrder: 1000 });
      const tie3 = makeUndatedOneTime('tie3', 'Tie 3', { sortOrder: 2000 });
      expect(findMidpointReorderUpdate([tie1, tie2, tie3], ['tie1', 'tie2', 'tie3'])).toEqual({
        task: tie1,
        nextOrder: 0,
      });

      // Already ordered + 1 trailing unordered -> assigns 3000 to trailing item without rewriting g1
      expect(findMidpointReorderUpdate([g1, g2, u1], ['g1', 'g2', 'u1'])).toEqual({
        task: u1,
        nextOrder: 3000,
      });
    });
  });
});

describe('first open date for approximate tasks', () => {
  const months: RecurrenceRule = {
    type: 'after_completion',
    intervalValue: 3,
    maxIntervalValue: 6,
    intervalUnit: 'months',
  };

  it('waits until the first open day, then runs a window of max minus min', () => {
    const task = makeWindowTask('filter', 'Replace filter', months, [], {
      firstOpenDate: '2026-06-01',
    });
    const may20 = new Date(2026, 4, 20, 12, 0);
    const before = getWindowProgress(task, may20)!;
    expect(before.stage).toBe('before_min');
    expect(before.visibleInCustom).toBe(false);
    expect(before.ringFill).toBe(0);
    expect(before.daysUntilOpen).toBe(12);
    expect(before.nextOpenDateStr).toBe('2026-06-01');
    expect(formatRecurringDueSubtitle(task, before, may20)).toBe(
      'Starts Jun 1 (in 12 days) · every 3–6 months'
    );
    expect(taskOccursOnDate(task, '2026-06-01')).toBe(false);

    const june1 = new Date(2026, 5, 1, 12, 0);
    const opened = getWindowProgress(task, june1)!;
    expect(opened.stage).toBe('in_window');
    expect(opened.visibleInCustom).toBe(true);
    expect(opened.daysUntilOpen).toBe(0);
    expect(opened.daysUntilMax).toBe(92);
    expect(opened.ringFill).toBe(0.08);
    expect(formatRecurringDueSubtitle(task, opened, june1)).toBe('92 days left · every 3–6 months');

    const sept1 = new Date(2026, 8, 1, 12, 0);
    const lastDay = getWindowProgress(task, sept1)!;
    expect(lastDay.stage).toBe('at_or_past_max');
    expect(lastDay.daysUntilMax).toBe(0);
    expect(formatRecurringDueSubtitle(task, lastDay, sept1)).toBe(
      'Last day of window · every 3–6 months'
    );

    const sept2 = new Date(2026, 8, 2, 12, 0);
    const overdue = getWindowProgress(task, sept2)!;
    expect(overdue.stage).toBe('at_or_past_max');
    expect(overdue.daysUntilMax).toBe(-1);
    expect(formatRecurringDueSubtitle(task, overdue, sept2)).toBe('1 day overdue · every 3–6 months');
  });

  it('treats a tight min and max as due on the open day', () => {
    const task = makeWindowTask(
      'tight',
      'Tight',
      { type: 'after_completion', intervalValue: 3, maxIntervalValue: 3, intervalUnit: 'days' },
      [],
      { firstOpenDate: '2026-06-01' }
    );
    const may31 = new Date(2026, 4, 31, 9, 0);
    expect(getWindowProgress(task, may31)!.stage).toBe('before_min');
    const june1 = new Date(2026, 5, 1, 9, 0);
    const due = getWindowProgress(task, june1)!;
    expect(due.stage).toBe('at_or_past_max');
    expect(due.daysUntilMax).toBe(0);
    expect(formatRecurringDueSubtitle(task, due, june1)).toBe('Due today · every 3 days');
    const june2 = new Date(2026, 5, 2, 9, 0);
    expect(getWindowProgress(task, june2)!.daysUntilMax).toBe(-1);
  });

  it('keeps an undated approximate task as not done yet, and ignores a bad date', () => {
    const bare = makeWindowTask('bare', 'Bare', months, []);
    expect(getWindowProgress(bare, new Date(2026, 5, 1, 12, 0))!.stage).toBe('not_done_yet');
    const bad = makeWindowTask('bad', 'Bad', months, [], { firstOpenDate: 'June 1' });
    expect(getWindowProgress(bad, new Date(2026, 5, 1, 12, 0))!.stage).toBe('not_done_yet');
  });

  it('lets a completion override the first open date', () => {
    const doneOnJune20 = new Date(2026, 5, 20, 12, 0).getTime();
    const task = makeWindowTask('done', 'Filter', months, [doneOnJune20], {
      firstOpenDate: '2026-06-01',
    });
    const progress = getWindowProgress(task, new Date(2026, 5, 20, 15, 0))!;
    expect(progress.stage).toBe('before_min');
    expect(progress.lastDoneMs).toBe(doneOnJune20);
    expect(progress.nextOpenDateStr).toBeNull();
    expect(progress.visibleInCustom).toBe(false);
  });

  it('stops when the end date has passed, even if the first open day is later', () => {
    const task = makeWindowTask(
      'ended',
      'Ended',
      { ...months, endOnDate: '2026-05-01' },
      [],
      { firstOpenDate: '2026-06-01' }
    );
    expect(getWindowProgress(task, new Date(2026, 5, 2, 12, 0))!.stage).toBe('stopped');
    expect(getWindowProgress(task, new Date(2026, 3, 15, 12, 0))!.stage).toBe('before_min');
  });

  it('uses addInterval for the first window end, including a short month', () => {
    const task = makeWindowTask(
      'jan',
      'January',
      { type: 'after_completion', intervalValue: 1, maxIntervalValue: 3, intervalUnit: 'months' },
      [],
      { firstOpenDate: '2026-01-31' }
    );
    expect(getWindowProgress(task, new Date(2026, 2, 30, 12, 0))!.stage).toBe('in_window');
    const march31 = getWindowProgress(task, new Date(2026, 2, 31, 12, 0))!;
    expect(march31.stage).toBe('at_or_past_max');
    expect(march31.daysUntilMax).toBe(0);
  });

  it('does not move the open day when the maximum changes', () => {
    const task = makeWindowTask(
      'shorter',
      'Shorter',
      { ...months, maxIntervalValue: 4 },
      [],
      { firstOpenDate: '2026-06-01' }
    );
    expect(getWindowProgress(task, new Date(2026, 4, 20, 12, 0))!.stage).toBe('before_min');
    const july1 = new Date(2026, 6, 1, 12, 0);
    const last = getWindowProgress(task, july1)!;
    expect(last.stage).toBe('at_or_past_max');
    expect(last.daysUntilMax).toBe(0);
  });

  it('ignores future completion dates when computing approximate window progress and last-done label', () => {
    const today = new Date(2026, 4, 20, 12, 0); // 2026-05-20
    const pastDone = new Date(2026, 4, 10, 10, 0).getTime(); // 10 days ago
    const futureDone = new Date(2026, 4, 27, 10, 0).getTime(); // 7 days ahead

    const withPast = makeWindowTask(
      'future-approx-past',
      'Furnace filter',
      { type: 'after_completion', intervalValue: 5, maxIntervalValue: 8, intervalUnit: 'days' },
      [pastDone, futureDone]
    );
    const prog = getWindowProgress(withPast, today)!;
    expect(prog.lastDoneMs).toBe(pastDone);
    expect(prog.elapsedDays).toBe(10);
    expect(prog.stage).toBe('at_or_past_max');
    expect(prog.detailLabel).toContain('Last done 10 days ago');
    expect(formatLastDonePhrase(withPast, today)).toBe('Last done 10 days ago');

    const onlyFuture = makeWindowTask(
      'future-approx-only',
      'Air filter',
      { type: 'after_completion', intervalValue: 5, maxIntervalValue: 8, intervalUnit: 'days' },
      [futureDone]
    );
    const onlyProg = getWindowProgress(onlyFuture, today)!;
    expect(onlyProg.lastDoneMs).toBeNull();
    expect(onlyProg.stage).toBe('not_done_yet');
    expect(onlyProg.detailLabel).toBe('Not done yet · every 5–8 days');
    expect(formatLastDonePhrase(onlyFuture, today)).toBeNull();
  });

  describe('getNextWindowRange (approximate tasks)', () => {
    const today = new Date(2026, 11, 28, 12, 0); // 2026-12-28

    it('returns [lastDone + min, lastDone + max] when before_min', () => {
      const task = makeWindowTask(
        'approx-before',
        'Swap water filter',
        { type: 'after_completion', intervalValue: 14, maxIntervalValue: 21, intervalUnit: 'days' },
        [new Date(2026, 11, 20, 10, 0).getTime()]
      );
      expect(getNextWindowRange(task, today)).toEqual({
        startStr: '2027-01-03',
        endStr: '2027-01-10',
      });
    });

    it('returns the full current window when currently in_window or on max day', () => {
      const inWindow = makeWindowTask(
        'approx-in',
        'Clean kettle',
        { type: 'after_completion', intervalValue: 10, maxIntervalValue: 20, intervalUnit: 'days' },
        [new Date(2026, 11, 15, 10, 0).getTime()]
      );
      expect(getNextWindowRange(inWindow, today)).toEqual({
        startStr: '2026-12-25',
        endStr: '2027-01-04',
      });

      const onMaxDay = makeWindowTask(
        'approx-max',
        'Wipe counter',
        { type: 'after_completion', intervalValue: 5, maxIntervalValue: 10, intervalUnit: 'days' },
        [new Date(2026, 11, 18, 10, 0).getTime()]
      );
      expect(getNextWindowRange(onMaxDay, today)).toEqual({
        startStr: '2026-12-23',
        endStr: '2026-12-28',
      });
    });

    it('returns a single-day range when min === max', () => {
      const task = makeWindowTask(
        'approx-single',
        'Check tires',
        { type: 'after_completion', intervalValue: 10, maxIntervalValue: 10, intervalUnit: 'days' },
        [new Date(2026, 11, 25, 10, 0).getTime()]
      );
      expect(getNextWindowRange(task, today)).toEqual({
        startStr: '2027-01-04',
        endStr: '2027-01-04',
      });
    });

    it('supports firstOpenDate before and during the first cycle', () => {
      const beforeFirst = makeWindowTask(
        'approx-first-before',
        'Clean oven',
        { type: 'after_completion', intervalValue: 1, maxIntervalValue: 3, intervalUnit: 'weeks' },
        [],
        { firstOpenDate: '2027-01-05' }
      );
      expect(getNextWindowRange(beforeFirst, today)).toEqual({
        startStr: '2027-01-05',
        endStr: '2027-01-19',
      });

      const duringFirst = makeWindowTask(
        'approx-first-in',
        'Wash curtains',
        { type: 'after_completion', intervalValue: 1, maxIntervalValue: 2, intervalUnit: 'weeks' },
        [],
        { firstOpenDate: '2026-12-24' }
      );
      expect(getNextWindowRange(duringFirst, today)).toEqual({
        startStr: '2026-12-24',
        endStr: '2026-12-31',
      });
    });

    it('returns null when not_done_yet or already overdue', () => {
      const notDoneYet = makeWindowTask('approx-ndy', 'Air ducts', {
        type: 'after_completion',
        intervalValue: 3,
        maxIntervalValue: 6,
        intervalUnit: 'months',
      });
      expect(getNextWindowRange(notDoneYet, today)).toBeNull();

      const overdue = makeWindowTask(
        'approx-overdue',
        'Change oil',
        { type: 'after_completion', intervalValue: 2, maxIntervalValue: 4, intervalUnit: 'days' },
        [new Date(2026, 11, 20, 10, 0).getTime()]
      );
      expect(getNextWindowRange(overdue, today)).toBeNull();
    });

    it('clips or excludes range based on endOnDate', () => {
      const clipped = makeWindowTask(
        'approx-end-clip',
        'Water seedlings',
        {
          type: 'after_completion',
          intervalValue: 5,
          maxIntervalValue: 15,
          intervalUnit: 'days',
          endOnDate: '2027-01-06',
        },
        [new Date(2026, 11, 26, 10, 0).getTime()]
      );
      expect(getNextWindowRange(clipped, today)).toEqual({
        startStr: '2026-12-31',
        endStr: '2027-01-06',
        endClipped: true,
      });

      const pastEnd = makeWindowTask(
        'approx-end-past',
        'Water seedlings 2',
        {
          type: 'after_completion',
          intervalValue: 10,
          maxIntervalValue: 15,
          intervalUnit: 'days',
          endOnDate: '2027-01-04',
        },
        [new Date(2026, 11, 26, 10, 0).getTime()]
      );
      expect(getNextWindowRange(pastEnd, today)).toBeNull();

      const stopped = makeWindowTask(
        'approx-stopped',
        'Ended task',
        {
          type: 'after_completion',
          intervalValue: 2,
          maxIntervalValue: 5,
          intervalUnit: 'days',
          endOnDate: '2026-12-27',
        },
        [new Date(2026, 11, 26, 10, 0).getTime()]
      );
      expect(getNextWindowRange(stopped, today)).toBeNull();
    });

    it('handles snoozedUntil before start, inside range, on endStr, and past endStr', () => {
      const baseHistory = [new Date(2026, 11, 20, 10, 0).getTime()]; // range 2027-01-03 .. 2027-01-10
      const baseRule = {
        type: 'after_completion' as const,
        intervalValue: 14,
        maxIntervalValue: 21,
        intervalUnit: 'days' as const,
      };

      expect(
        getNextWindowRange(
          makeWindowTask('s-before', 'Before', baseRule, baseHistory, { snoozedUntil: '2027-01-01' }),
          today
        )
      ).toEqual({ startStr: '2027-01-03', endStr: '2027-01-10' });

      expect(
        getNextWindowRange(
          makeWindowTask('s-inside', 'Inside', baseRule, baseHistory, { snoozedUntil: '2027-01-06' }),
          today
        )
      ).toEqual({ startStr: '2027-01-06', endStr: '2027-01-10', snoozeClipped: true });

      expect(
        getNextWindowRange(
          makeWindowTask('s-on-end', 'On end', baseRule, baseHistory, { snoozedUntil: '2027-01-10' }),
          today
        )
      ).toEqual({ startStr: '2027-01-10', endStr: '2027-01-10', snoozeClipped: true });

      expect(
        getNextWindowRange(
          makeWindowTask('s-past-end', 'Past end', baseRule, baseHistory, { snoozedUntil: '2027-01-11' }),
          today
        )
      ).toBeNull();
    });
  });
});
