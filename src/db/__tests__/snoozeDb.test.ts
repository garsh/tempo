import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Task } from '../../types/task';
import { db } from '../schema';
import { completeTask, logTaskCompletion } from '../taskCompletion';
import { saveTask } from '../taskSave';
import { restoreTaskSnapshot, restoreTaskSnapshots } from '../taskSnapshot';
import { setTaskSnoozedUntil, snoozeAllRecurringTasks, unsnoozeAllTasks } from '../taskSnooze';
describe('Snooze db operations', () => {
  let store: Map<string, Task>;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 10, 12, 0));
    store = new Map();
    vi.spyOn(db, 'transaction').mockImplementation((async (...args: unknown[]) => {
      const cb = args[args.length - 1] as () => Promise<unknown>;
      return cb();
    }) as never);
    vi.spyOn(db.tasks, 'get').mockImplementation(((id: string) =>
      Promise.resolve(store.get(id) ? structuredClone(store.get(id)) : undefined)) as never);
    vi.spyOn(db.tasks, 'put').mockImplementation(((t: Task) => {
      store.set(t.id, structuredClone(t));
      return Promise.resolve(t.id);
    }) as never);
    vi.spyOn(db.tasks, 'bulkPut').mockImplementation((async (items: Task[]) => {
      for (const item of items) {
        store.set(item.id, structuredClone(item));
      }
      return '';
    }) as never);
    vi.spyOn(db.tasks, 'bulkGet').mockImplementation((async (ids: string[]) =>
      ids.map((id) => (store.get(id) ? structuredClone(store.get(id)) : undefined))) as never);
    vi.spyOn(db.tasks, 'toArray').mockImplementation((() =>
      Promise.resolve(Array.from(store.values()).map((t) => structuredClone(t)))) as never);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('sets and clears snoozedUntil for after_completion tasks without setting snoozedFrom', async () => {
    const task = await saveTask({
      title: 'Water plants',
      recurrence: {
        type: 'after_completion',
        intervalValue: 5,
        maxIntervalValue: 7,
        intervalUnit: 'days',
      },
    });

    await setTaskSnoozedUntil(task.id, '2026-12-20', '2026-12-10');
    let saved = store.get(task.id)!;
    expect(saved.snoozedUntil).toBe('2026-12-20');
    expect(saved.snoozedFrom).toBeUndefined();

    await setTaskSnoozedUntil(task.id, null, '2026-12-10');
    saved = store.get(task.id)!;
    expect(saved.snoozedUntil).toBeNull();
    expect(saved.snoozedFrom).toBeUndefined();
  });

  it('sets snoozedFrom/snoozedUntil for fixed_interval tasks and preserves earlier snoozedFrom on extend', async () => {
    const task = await saveTask({
      title: 'Take trash out',
      dueAt: '2026-12-10',
      startDate: '2026-12-01',
      recurrence: { type: 'fixed_interval', intervalValue: 1, intervalUnit: 'days' },
    });

    await setTaskSnoozedUntil(task.id, '2026-12-15', '2026-12-10');
    let saved = store.get(task.id)!;
    expect(saved.snoozedFrom).toBe('2026-12-10');
    expect(saved.snoozedUntil).toBe('2026-12-15');

    // Extend on Dec 12 -> keeps Dec 10 snoozedFrom
    await setTaskSnoozedUntil(task.id, '2026-12-22', '2026-12-12');
    saved = store.get(task.id)!;
    expect(saved.snoozedFrom).toBe('2026-12-10');
    expect(saved.snoozedUntil).toBe('2026-12-22');

    await setTaskSnoozedUntil(task.id, null, '2026-12-12');
    saved = store.get(task.id)!;
    expect(saved.snoozedUntil).toBeNull();
    expect(saved.snoozedFrom).toBeNull();
  });

  it('snoozes all active recurring tasks, preserves longer snoozes, ignores new tasks afterward, and unsnoozes all', async () => {
    const approx = await saveTask({
      title: 'Plants',
      recurrence: {
        type: 'after_completion',
        intervalValue: 5,
        maxIntervalValue: 7,
        intervalUnit: 'days',
      },
    });
    const annual = await saveTask({
      title: 'Winter check',
      recurrence: {
        type: 'annual_window',
        intervalValue: 1,
        intervalUnit: 'years',
        annualWindows: [{ startMonth: 12, startDay: 1, endMonth: 12, endDay: 31 }],
      },
    });
    const fixed = await saveTask({
      title: 'Vitamins',
      dueAt: '2026-12-10',
      startDate: '2026-12-01',
      recurrence: { type: 'fixed_interval', intervalValue: 1, intervalUnit: 'days' },
    });
    const alreadyLonger = await saveTask({
      title: 'Long snooze',
      recurrence: {
        type: 'after_completion',
        intervalValue: 1,
        maxIntervalValue: 2,
        intervalUnit: 'months',
      },
      snoozedUntil: '2027-01-15',
    });
    const stopped = await saveTask({
      title: 'Stopped routine',
      recurrence: {
        type: 'after_completion',
        intervalValue: 1,
        maxIntervalValue: 2,
        intervalUnit: 'weeks',
        endOnDate: '2026-12-01',
      },
    });
    const oneTime = await saveTask({
      title: 'One-time errand',
      dueAt: '2026-12-10',
      recurrence: null,
    });

    const bulkRes = await snoozeAllRecurringTasks('2026-12-24', '2026-12-10');
    expect(bulkRes.updatedTasks.map((t) => t.id).sort()).toEqual(
      [approx.id, annual.id, fixed.id].sort()
    );
    expect(store.get(approx.id)!.snoozedUntil).toBe('2026-12-24');
    expect(store.get(annual.id)!.snoozedUntil).toBe('2026-12-24');
    expect(store.get(fixed.id)!.snoozedUntil).toBe('2026-12-24');
    expect(store.get(fixed.id)!.snoozedFrom).toBe('2026-12-10');
    expect(store.get(alreadyLonger.id)!.snoozedUntil).toBe('2027-01-15');
    expect(store.get(stopped.id)!.snoozedUntil).toBeUndefined();
    expect(store.get(oneTime.id)!.snoozedUntil).toBeUndefined();

    // Newly created recurring task is unaffected by previous Snooze All
    const newlyAdded = await saveTask({
      title: 'New routine',
      recurrence: {
        type: 'after_completion',
        intervalValue: 1,
        maxIntervalValue: 2,
        intervalUnit: 'weeks',
      },
    });
    expect(store.get(newlyAdded.id)!.snoozedUntil).toBeUndefined();

    const unsnoozeRes = await unsnoozeAllTasks('2026-12-10');
    expect(unsnoozeRes.updatedTasks).toHaveLength(4);
    expect(store.get(approx.id)!.snoozedUntil).toBeNull();
    expect(store.get(fixed.id)!.snoozedUntil).toBeNull();
    expect(store.get(fixed.id)!.snoozedFrom).toBeNull();
    expect(store.get(alreadyLonger.id)!.snoozedUntil).toBeNull();
  });

  it('writes sync-safe null on restoreTaskSnapshot and supports atomic restoreTaskSnapshots', async () => {
    const t1 = await saveTask({
      title: 'Approx',
      recurrence: {
        type: 'after_completion',
        intervalValue: 3,
        maxIntervalValue: 5,
        intervalUnit: 'days',
      },
    });
    const t2 = await saveTask({
      title: 'Fixed',
      dueAt: '2026-12-10',
      startDate: '2026-12-01',
      recurrence: { type: 'fixed_interval', intervalValue: 1, intervalUnit: 'days' },
    });

    const snooze1 = (await setTaskSnoozedUntil(t1.id, '2026-12-20', '2026-12-10'))!;
    await restoreTaskSnapshot(snooze1.previousTask, snooze1.task);
    expect(store.get(t1.id)!.snoozedUntil).toBeNull();
    expect(store.get(t1.id)!.snoozedFrom).toBeUndefined();

    const bulk = await snoozeAllRecurringTasks('2026-12-24', '2026-12-10');
    expect(store.get(t1.id)!.snoozedUntil).toBe('2026-12-24');
    expect(store.get(t2.id)!.snoozedUntil).toBe('2026-12-24');

    await restoreTaskSnapshots(
      bulk.previousTasks.map((prev, i) => ({
        previousTask: prev,
        currentTask: bulk.updatedTasks[i],
      }))
    );
    expect(store.get(t1.id)!.snoozedUntil).toBeNull();
    expect(store.get(t2.id)!.snoozedUntil).toBeNull();
    expect(store.get(t2.id)!.snoozedFrom).toBeNull();
  });

  it('clears snooze on completeTask and today logTaskCompletion, while preserving snooze on backdated log', async () => {
    const win = await saveTask({
      title: 'Window',
      recurrence: {
        type: 'after_completion',
        intervalValue: 5,
        maxIntervalValue: 7,
        intervalUnit: 'days',
      },
    });
    const fixed = await saveTask({
      title: 'Fixed',
      dueAt: '2026-12-10',
      startDate: '2026-12-01',
      recurrence: { type: 'fixed_interval', intervalValue: 1, intervalUnit: 'days' },
    });

    const futureDate = '2099-12-24';
    await setTaskSnoozedUntil(win.id, futureDate, '2026-12-10');
    await logTaskCompletion(win.id, '2020-01-05');
    expect(store.get(win.id)!.snoozedUntil).toBe(futureDate);

    await completeTask(win.id, '2026-12-10');
    expect(store.get(win.id)!.snoozedUntil).toBeNull();

    await setTaskSnoozedUntil(fixed.id, futureDate, '2026-12-10');
    await completeTask(fixed.id, '2026-12-10');
    expect(store.get(fixed.id)!.snoozedUntil).toBeNull();
    expect(store.get(fixed.id)!.snoozedFrom).toBeNull();
  });

  it('preserves snooze when completing outside [snoozedFrom, snoozedUntil) or backdating a window routine (Bug F)', async () => {
    const fixed = await saveTask({
      title: 'Fixed pause test',
      dueAt: '2026-12-09',
      startDate: '2026-12-01',
      snoozedFrom: '2026-12-10',
      snoozedUntil: '2026-12-20',
      recurrence: { type: 'fixed_interval', intervalValue: 1, intervalUnit: 'days' },
    });

    // Completing before snoozedFrom preserves the pause
    await completeTask(fixed.id, '2026-12-09');
    expect(store.get(fixed.id)!.snoozedFrom).toBe('2026-12-10');
    expect(store.get(fixed.id)!.snoozedUntil).toBe('2026-12-20');

    // Completing on/after snoozedUntil preserves the pause
    await completeTask(fixed.id, '2026-12-20');
    expect(store.get(fixed.id)!.snoozedFrom).toBe('2026-12-10');
    expect(store.get(fixed.id)!.snoozedUntil).toBe('2026-12-20');

    // Completing inside [snoozedFrom, snoozedUntil) clears the pause
    await completeTask(fixed.id, '2026-12-12');
    expect(store.get(fixed.id)!.snoozedFrom).toBeNull();
    expect(store.get(fixed.id)!.snoozedUntil).toBeNull();

    // Backdated completeTask on a window routine preserves snoozedUntil
    const win = await saveTask({
      title: 'Window backdate test',
      recurrence: {
        type: 'after_completion',
        intervalValue: 5,
        maxIntervalValue: 7,
        intervalUnit: 'days',
      },
      snoozedUntil: '2099-12-24',
    });
    await completeTask(win.id, '2020-01-05');
    expect(store.get(win.id)!.snoozedUntil).toBe('2099-12-24');

    // Exact boundary: snoozedUntil - 1 clears the pause, snoozedUntil preserves it
    const boundary = await saveTask({
      title: 'Boundary pause',
      dueAt: '2026-12-10',
      startDate: '2026-12-01',
      snoozedFrom: '2026-12-10',
      snoozedUntil: '2026-12-20',
      recurrence: { type: 'fixed_interval', intervalValue: 1, intervalUnit: 'days' },
    });
    await completeTask(boundary.id, '2026-12-20');
    expect(store.get(boundary.id)!.snoozedFrom).toBe('2026-12-10');
    expect(store.get(boundary.id)!.snoozedUntil).toBe('2026-12-20');
    await completeTask(boundary.id, '2026-12-19');
    expect(store.get(boundary.id)!.snoozedFrom).toBeNull();
    expect(store.get(boundary.id)!.snoozedUntil).toBeNull();

    // Legacy fixed task with snoozedUntil set and snoozedFrom undefined
    const legacy = await saveTask({
      title: 'Legacy pause',
      dueAt: '2026-12-10',
      startDate: '2026-12-01',
      snoozedUntil: '2026-12-20',
      recurrence: { type: 'fixed_interval', intervalValue: 1, intervalUnit: 'days' },
    });
    const rawLegacy = store.get(legacy.id)!;
    delete rawLegacy.snoozedFrom;
    store.set(legacy.id, rawLegacy);
    await completeTask(legacy.id, '2026-12-20');
    expect(store.get(legacy.id)!.snoozedUntil).toBe('2026-12-20');
    await completeTask(legacy.id, '2026-12-15');
    expect(store.get(legacy.id)!.snoozedUntil).toBeNull();
  });
});
