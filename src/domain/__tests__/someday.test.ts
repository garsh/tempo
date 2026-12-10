import { describe, it, expect } from 'vitest';
import type { Task } from '../../types/task';
import { isSomedayTask, isUndatedOneTime } from '../recurrence';
import { buildDiagnosticsSummary } from '../diagnostics';
import { compactSyncData, parseSyncPayload } from '../syncPayload';
import { mergeTasks } from '../merge';
import {
  ACTIVE_VIEW_STORAGE_KEY,
  readStoredActiveView,
  resolveNewTaskDefaults,
  saveStoredActiveView,
} from '../calendarUi';
import { searchTasks } from '../search';

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: 't1',
    title: 'Sample task',
    dueAt: null,
    recurrence: null,
    completionHistory: [],
    createdAt: 1000,
    updatedAt: 1000,
    completedAt: null,
    deletedAt: null,
    ...overrides,
  };
}

describe('Someday domain logic', () => {
  describe('isSomedayTask & isUndatedOneTime', () => {
    it('classifies Someday, Soon, Dated, and Recurring mutually exclusively', () => {
      const someday = makeTask({ someday: true, dueAt: null, recurrence: null });
      const soon = makeTask({ someday: false, dueAt: null, recurrence: null });
      const dated = makeTask({ dueAt: '2026-12-15' });
      const fixed = makeTask({
        dueAt: '2026-12-15',
        recurrence: { type: 'fixed_interval', intervalValue: 1, intervalUnit: 'weeks' },
      });
      const approx = makeTask({
        recurrence: { type: 'after_completion', intervalValue: 2, maxIntervalValue: 4, intervalUnit: 'days' },
      });
      const annual = makeTask({
        recurrence: {
          type: 'annual_window',
          intervalValue: 1,
          intervalUnit: 'years',
          annualWindows: [{ startMonth: 3, startDay: 1, endMonth: 3, endDay: 31 }],
        },
      });

      expect(isSomedayTask(someday)).toBe(true);
      expect(isUndatedOneTime(someday)).toBe(false);

      expect(isSomedayTask(soon)).toBe(false);
      expect(isUndatedOneTime(soon)).toBe(true);

      for (const nonSomeday of [dated, fixed, approx, annual]) {
        expect(isSomedayTask(nonSomeday)).toBe(false);
        expect(isUndatedOneTime(nonSomeday)).toBe(false);
      }
    });

    it('rejects malformed records that combine someday: true with dueAt or recurrence', () => {
      const malformedDated = makeTask({ someday: true, dueAt: '2026-12-20' });
      const malformedRecurring = makeTask({
        someday: true,
        recurrence: { type: 'fixed_interval', intervalValue: 1, intervalUnit: 'days' },
      });
      expect(isSomedayTask(malformedDated)).toBe(false);
      expect(isSomedayTask(malformedRecurring)).toBe(false);
    });
  });

  describe('buildDiagnosticsSummary', () => {
    it('counts somedayTasks separately from datedOneTimeTasks and undatedOneTimeTasks', () => {
      const tasks: Task[] = [
        makeTask({ id: 's1', someday: true }),
        makeTask({ id: 's2', someday: true }),
        makeTask({ id: 'u1' }),
        makeTask({ id: 'd1', dueAt: '2026-12-15' }),
        makeTask({ id: 'c1', dueAt: '2026-12-10', completedAt: 2000 }),
        makeTask({ id: 'del1', someday: true, deletedAt: 3000 }),
      ];

      const { counts } = buildDiagnosticsSummary(tasks);
      expect(counts.somedayTasks).toBe(2);
      expect(counts.undatedOneTimeTasks).toBe(1);
      expect(counts.datedOneTimeTasks).toBe(1);
      expect(counts.completedTasks).toBe(1);
      expect(counts.tombstonedTasks).toBe(1);
    });
  });

  describe('syncPayload & mergeTasks', () => {
    it('round-trips someday: true, omits it on non-someday tasks, and strips invalid combinations', () => {
      const someday = makeTask({ id: 's1', title: 'Someday', someday: true });
      const soon = makeTask({ id: 'u1', title: 'Soon', someday: false });
      const invalid = makeTask({ id: 'bad', title: 'Dated', dueAt: '2026-12-20', someday: true });

      const compacted = compactSyncData({
        version: 1,
        exportedAt: 5000,
        tasks: [someday, soon, invalid],
      });
      expect(compacted.tasks[0].someday).toBe(true);
      expect('someday' in compacted.tasks[1]).toBe(false);
      expect('someday' in compacted.tasks[2]).toBe(false);

      const parsed = parseSyncPayload(JSON.stringify(compacted), { now: 6000 });
      expect(parsed.tasks[0].someday).toBe(true);
      expect(parsed.tasks[1].someday).toBeUndefined();
      expect(parsed.tasks[2].someday).toBeUndefined();

      // Raw payload with invalid someday + recurrence is also stripped by sanitizeTask
      const rawMalformed = JSON.stringify({
        version: 1,
        exportedAt: 5000,
        tasks: [
          {
            id: 'bad-rec',
            title: 'Bad',
            dueAt: null,
            someday: true,
            recurrence: { type: 'fixed_interval', intervalValue: 1, intervalUnit: 'weeks' },
            completionHistory: [],
            createdAt: 1000,
            updatedAt: 1000,
          },
        ],
      });
      const parsedMalformed = parseSyncPayload(rawMalformed, { now: 6000 });
      expect(parsedMalformed.tasks[0].someday).toBeUndefined();
    });

    it('merges Someday -> Soon/Dated promotions and demotions via LWW updatedAt', () => {
      const localPromoted = makeTask({
        id: 't1',
        title: 'Solar panels',
        dueAt: '2026-12-22',
        updatedAt: 5000,
      });
      const remoteSomeday = makeTask({
        id: 't1',
        title: 'Solar panels',
        dueAt: null,
        someday: true,
        updatedAt: 2000,
      });
      const mergedPromoted = mergeTasks([localPromoted], [remoteSomeday])[0]!;
      expect(mergedPromoted.dueAt).toBe('2026-12-22');
      expect(mergedPromoted.someday).toBeUndefined();

      const localSoon = makeTask({ id: 't2', title: 'Organize garage', dueAt: null, updatedAt: 2000 });
      const remoteDemoted = makeTask({
        id: 't2',
        title: 'Organize garage',
        dueAt: null,
        someday: true,
        updatedAt: 6000,
      });
      const mergedDemoted = mergeTasks([localSoon], [remoteDemoted])[0]!;
      expect(mergedDemoted.dueAt).toBeNull();
      expect(mergedDemoted.someday).toBe(true);
    });
  });

  describe('activeView & resolveNewTaskDefaults', () => {
    it('reads/saves all 4 views and maps legacy tasks to calendar', () => {
      const map = new Map<string, string>();
      const storage = {
        getItem: (k: string) => map.get(k) ?? null,
        setItem: (k: string, v: string) => {
          map.set(k, v);
        },
      };

      expect(readStoredActiveView(storage)).toBe('calendar');
      storage.setItem(ACTIVE_VIEW_STORAGE_KEY, 'tasks');
      expect(readStoredActiveView(storage)).toBe('calendar');

      for (const view of ['calendar', 'soon', 'someday', 'recurring'] as const) {
        saveStoredActiveView(view, storage);
        expect(readStoredActiveView(storage)).toBe(view);
      }
    });

    it('resolves defaults across Calendar, Soon, Someday, and Recurring', () => {
      expect(
        resolveNewTaskDefaults({
          activeView: 'someday',
          showUndated: true,
          newTaskDefaultDate: 'dated',
          selectedDateStr: '2026-12-10',
        })
      ).toEqual({ dueAt: null, someday: true });

      expect(
        resolveNewTaskDefaults({
          activeView: 'soon',
          showUndated: false,
          newTaskDefaultDate: 'dated',
          selectedDateStr: '2026-12-10',
        })
      ).toEqual({ dueAt: null, someday: false });

      expect(
        resolveNewTaskDefaults({
          activeView: 'calendar',
          showUndated: false,
          newTaskDefaultDate: 'undated',
          selectedDateStr: '2026-12-10',
        })
      ).toEqual({ dueAt: '2026-12-10', someday: false });

      expect(
        resolveNewTaskDefaults({
          activeView: 'calendar',
          showUndated: true,
          newTaskDefaultDate: 'undated',
          selectedDateStr: '2026-12-10',
        })
      ).toEqual({ dueAt: null, someday: false });
    });
  });

  describe('searchTasks', () => {
    it('returns Someday tasks under Active with subtitle "Someday" and jumpDateStr null', () => {
      const tasks: Task[] = [
        makeTask({ id: 's1', title: 'Learn woodworking', someday: true }),
        makeTask({ id: 'u1', title: 'Learn TypeScript', dueAt: null }),
        makeTask({ id: 'd1', title: 'Learn piano', dueAt: '2026-12-15' }),
      ];

      const res = searchTasks(tasks, 'learn', new Date(2026, 11, 10));
      const somedayHit = res.active.find((item) => item.id === 's1');
      const soonHit = res.active.find((item) => item.id === 'u1');
      const datedHit = res.active.find((item) => item.id === 'd1');

      expect(somedayHit?.subtitle).toBe('Someday');
      expect(somedayHit?.jumpDateStr).toBeNull();
      expect(somedayHit?.completable).toBe(true);
      expect(soonHit?.subtitle).toBeUndefined();
      expect(soonHit?.jumpDateStr).toBeNull();
      expect(datedHit?.subtitle).toBeUndefined();
      expect(datedHit?.jumpDateStr).toBe('2026-12-15');
    });
  });
});
