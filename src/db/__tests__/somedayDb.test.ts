import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Task } from '../../types/task';
import { db } from '../schema';
import { completeTask, undoCompleteSoonTask } from '../taskCompletion';
import { reorderTasks } from '../taskReorder';
import { saveTask, softDeleteTask } from '../taskSave';
import { restoreTaskSnapshot } from '../taskSnapshot';
import { formatDate } from '../../domain/dateUtils';
describe('Someday db operations', () => {
  let store: Map<string, Task>;

  beforeEach(() => {
    store = new Map();
    vi.spyOn(db, 'transaction').mockImplementation((async (...args: unknown[]) => {
      const cb = args[args.length - 1] as () => Promise<unknown>;
      return cb();
    }) as never);
    vi.spyOn(db.tasks, 'get').mockImplementation(((id: string) =>
      Promise.resolve(store.get(id))) as never);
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
      ids.map((id) => store.get(id))) as never);
    vi.spyOn(db.tasks, 'toArray').mockImplementation((() =>
      Promise.resolve(Array.from(store.values()))) as never);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('enforces mutual exclusion on saveTask and preserves someday/sortOrder on title/notes edits', async () => {
    const created = await saveTask({
      title: 'Build garden shed',
      notes: 'Measure backyard corner',
      dueAt: '2026-12-20',
      someday: true,
      recurrence: { type: 'fixed_interval', intervalValue: 1, intervalUnit: 'weeks' },
      firstOpenDate: '2026-12-01',
    });

    expect(created.someday).toBe(true);
    expect(created.dueAt).toBeNull();
    expect(created.recurrence).toBeNull();
    expect(created.startDate).toBeNull();
    expect(created.sortOrder).toBe(1000);

    const edited = await saveTask({
      id: created.id,
      title: 'Build cedar garden shed',
      notes: 'Measure backyard corner + concrete pad',
    });
    expect(edited.someday).toBe(true);
    expect(edited.sortOrder).toBe(1000);

    // Scheduling a Someday task clears someday
    const scheduled = await saveTask({
      id: created.id,
      title: edited.title,
      dueAt: '2026-12-24',
    });
    expect(scheduled.dueAt).toBe('2026-12-24');
    expect(scheduled.someday).toBeUndefined();

    // Demoting back to Someday sets someday and clears dueAt
    const demoted = await saveTask({
      id: created.id,
      title: edited.title,
      dueAt: null,
      someday: true,
    });
    expect(demoted.someday).toBe(true);
    expect(demoted.dueAt).toBeNull();

    // Adding recurrence to a Someday task clears someday
    const recurring = await saveTask({
      id: created.id,
      title: edited.title,
      dueAt: null,
      recurrence: {
        type: 'after_completion',
        intervalValue: 2,
        maxIntervalValue: 3,
        intervalUnit: 'weeks',
      },
    });
    expect(recurring.someday).toBeUndefined();
    expect(recurring.recurrence?.type).toBe('after_completion');
  });

  it('completes a Someday task onto today and restores someday: true on undo', async () => {
    const someday = await saveTask({
      title: 'Try sourdough recipe',
      dueAt: null,
      someday: true,
    });
    expect(someday.someday).toBe(true);

    const todayStr = formatDate(new Date());
    const completed = await completeTask(someday.id);
    expect(completed).not.toBeNull();
    expect(completed!.someday).toBeUndefined();
    expect(completed!.dueAt).toBe(todayStr);
    expect(completed!.completedAt).toEqual(expect.any(Number));
    expect(completed!.completionHistory).toHaveLength(1);

    const undone = await undoCompleteSoonTask(someday.id, { restoreSomeday: true });
    expect(undone).not.toBeNull();
    expect(undone!.someday).toBe(true);
    expect(undone!.dueAt).toBeNull();
    expect(undone!.completedAt).toBeNull();
    expect(undone!.completionHistory).toEqual([]);
    expect(undone!.removedCompletions).toHaveLength(1);
  });

  it('reorders Someday tasks independently of Soon and Dated tasks', async () => {
    const s1 = await saveTask({ title: 'S1', dueAt: null, someday: true });
    const s2 = await saveTask({ title: 'S2', dueAt: null, someday: true });
    const s3 = await saveTask({ title: 'S3', dueAt: null, someday: true });
    const soon = await saveTask({ title: 'Soon 1', dueAt: null });
    const dated = await saveTask({ title: 'Dated 1', dueAt: '2026-12-20' });

    const soonOrderBefore = soon.sortOrder;
    const datedOrderBefore = dated.sortOrder;

    await reorderTasks([s3.id, s1.id, s2.id]);

    expect(store.get(s3.id)!.sortOrder).toBeLessThan(store.get(s1.id)!.sortOrder!);
    expect(store.get(s1.id)!.sortOrder).toBeLessThan(store.get(s2.id)!.sortOrder!);
    expect(store.get(soon.id)!.sortOrder).toBe(soonOrderBefore);
    expect(store.get(dated.id)!.sortOrder).toBe(datedOrderBefore);
  });

  it('restores someday: true and prior sortOrder via restoreTaskSnapshot after Move to Soon, Set Date, or Delete', async () => {
    const initial = await saveTask({
      title: 'Learn pottery',
      dueAt: null,
      someday: true,
    });
    const initialSnapshot = structuredClone(initial);

    // 1. Move to Soon -> Undo
    const movedSoon = await saveTask({
      id: initial.id,
      title: initial.title,
      dueAt: null,
      someday: false,
    });
    expect(movedSoon.someday).toBe(false);
    const restoredFromSoon = await restoreTaskSnapshot(initialSnapshot, movedSoon);
    expect(restoredFromSoon.someday).toBe(true);
    expect(restoredFromSoon.dueAt).toBeNull();
    expect(restoredFromSoon.sortOrder).toBe(initial.sortOrder);

    // 2. Set Date -> Undo
    const scheduled = await saveTask({
      id: initial.id,
      title: initial.title,
      dueAt: '2026-12-25',
      someday: false,
    });
    expect(scheduled.someday).toBeUndefined();
    const restoredFromDate = await restoreTaskSnapshot(initialSnapshot, scheduled);
    expect(restoredFromDate.someday).toBe(true);
    expect(restoredFromDate.dueAt).toBeNull();

    // 3. Soft Delete -> Undo
    await softDeleteTask(initial.id);
    expect(store.get(initial.id)?.deletedAt).toEqual(expect.any(Number));
    const restoredFromDelete = await restoreTaskSnapshot(initialSnapshot);
    expect(restoredFromDelete.deletedAt).toBeNull();
    expect(restoredFromDelete.someday).toBe(true);
    expect(restoredFromDelete.sortOrder).toBe(initial.sortOrder);
  });
});
