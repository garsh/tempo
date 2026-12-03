import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Task } from '../../types/task';
import { db, findMidpointReorderUpdate, moveRecurringSeries, saveTask } from '../db';
import { sortTasksForDailyView, sortUndatedOneTimeTasks } from '../../domain/sorting';

function makeStoredTask(id: string, overrides: Partial<Task> = {}): Task {
  return {
    id,
    title: `Task ${id}`,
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

describe('saveTask newTaskPosition placement', () => {
  let store: Map<string, Task>;

  beforeEach(() => {
    store = new Map();
    vi.spyOn(db.tasks, 'get').mockImplementation(((id: string) =>
      Promise.resolve(store.get(id))) as never);
    vi.spyOn(db.tasks, 'put').mockImplementation(((t: Task) => {
      store.set(t.id, structuredClone(t));
      return Promise.resolve(t.id);
    }) as never);
    vi.spyOn(db.tasks, 'toArray').mockImplementation((() =>
      Promise.resolve(Array.from(store.values()))) as never);
    vi.spyOn(db, 'transaction').mockImplementation(((_mode: unknown, _table: unknown, cb: () => Promise<unknown>) =>
      cb()) as never);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('defaults to bottom (leaves sortOrder undefined so new tasks appear after existing ones)', async () => {
    const existing1 = makeStoredTask('e1', { createdAt: 100 });
    const existing2 = makeStoredTask('e2', { createdAt: 200 });
    store.set(existing1.id, existing1);
    store.set(existing2.id, existing2);

    vi.spyOn(Date, 'now').mockReturnValueOnce(1000).mockReturnValueOnce(2000);
    const created = await saveTask({ title: 'New bottom task' });
    expect(created.sortOrder).toBeUndefined();

    const createdExplicitBottom = await saveTask(
      { title: 'Explicit bottom task' },
      { newTaskPosition: 'bottom' }
    );
    expect(createdExplicitBottom.sortOrder).toBeUndefined();

    const sortedUndated = sortUndatedOneTimeTasks([createdExplicitBottom, created, existing2, existing1]);
    expect(sortedUndated.slice(0, 2).map((t) => t.id)).toEqual(['e1', 'e2']);
    expect(sortedUndated.slice(2).map((t) => t.title)).toEqual([
      'New bottom task',
      'Explicit bottom task',
    ]);
  });

  it('assigns decreasing sortOrder values when newTaskPosition is "top" so consecutive new tasks stack at top', async () => {
    const oldUndated = makeStoredTask('old-u', { title: 'Old undated', createdAt: 100 });
    const oldDated = makeStoredTask('old-d', {
      title: 'Old dated',
      dueAt: '2026-11-21',
      createdAt: 100,
    });
    store.set(oldUndated.id, oldUndated);
    store.set(oldDated.id, oldDated);

    const firstTop = await saveTask(
      { title: 'First top', dueAt: null },
      { newTaskPosition: 'top' }
    );
    expect(firstTop.sortOrder).toBe(0);

    const secondTop = await saveTask(
      { title: 'Second top', dueAt: null },
      { newTaskPosition: 'top' }
    );
    expect(secondTop.sortOrder).toBe(-1000);

    const thirdTopDated = await saveTask(
      { title: 'Third top dated', dueAt: '2026-11-21' },
      { newTaskPosition: 'top' }
    );
    expect(thirdTopDated.sortOrder).toBe(-2000);

    const undatedList = sortUndatedOneTimeTasks([oldUndated, firstTop, secondTop]);
    expect(undatedList.map((t) => t.title)).toEqual([
      'Second top',
      'First top',
      'Old undated',
    ]);

    const dailyList = sortTasksForDailyView([oldDated, thirdTopDated]);
    expect(dailyList.map((t) => t.title)).toEqual(['Third top dated', 'Old dated']);
  });

  it('places above existing ordered tasks while ignoring soft-deleted tasks and supports midpoint reordering', async () => {
    const ordered1 = makeStoredTask('o1', { sortOrder: 1000 });
    const ordered2 = makeStoredTask('o2', { sortOrder: 2000 });
    const deletedLow = makeStoredTask('del', { sortOrder: -99999, deletedAt: 500 });
    store.set(ordered1.id, ordered1);
    store.set(ordered2.id, ordered2);
    store.set(deletedLow.id, deletedLow);

    const added = await saveTask({ title: 'Top above ordered' }, { newTaskPosition: 'top' });
    expect(added.sortOrder).toBe(0);

    const sorted = sortUndatedOneTimeTasks([ordered2, ordered1, added]);
    expect(sorted.map((t) => t.id)).toEqual([added.id, 'o1', 'o2']);

    // Dragging ordered2 between added (0) and ordered1 (1000) yields a midpoint of 500
    const reordered = [added, ordered2, ordered1];
    const midpoint = findMidpointReorderUpdate(
      reordered,
      reordered.map((t) => t.id)
    );
    expect(midpoint).toEqual({ task: ordered2, nextOrder: 500 });
  });

  it('preserves an explicit task.sortOrder on creation even when newTaskPosition is "top"', async () => {
    const existing = makeStoredTask('o1', { sortOrder: 1000 });
    store.set(existing.id, existing);

    const created = await saveTask(
      { title: 'Explicit order', sortOrder: 2500 },
      { newTaskPosition: 'top' }
    );
    expect(created.sortOrder).toBe(2500);
  });

  it('does not assign sortOrder to approximate window periodic tasks', async () => {
    const existing = makeStoredTask('o1', { sortOrder: 1000 });
    store.set(existing.id, existing);

    const periodic = await saveTask(
      {
        title: 'Water plants',
        recurrence: {
          type: 'after_completion',
          intervalValue: 3,
          maxIntervalValue: 5,
          intervalUnit: 'days',
        },
      },
      { newTaskPosition: 'top' }
    );
    expect(periodic.sortOrder).toBeUndefined();
  });

  it('preserves existing sortOrder when updating an existing task even with newTaskPosition "top"', async () => {
    const existing = makeStoredTask('existing-1', {
      title: 'Existing',
      dueAt: '2026-11-21',
      sortOrder: 2000,
    });
    store.set(existing.id, existing);

    const updated = await saveTask(
      {
        id: 'existing-1',
        title: 'Existing renamed',
        dueAt: '2026-11-21',
      },
      { newTaskPosition: 'top' }
    );
    expect(updated.sortOrder).toBe(2000);
  });

  it('places a task created on Today at the top of No Date when edited to No Date with newTaskPosition "top"', async () => {
    const existingOrderedUndated = makeStoredTask('u-ordered', {
      title: 'Existing ordered undated',
      dueAt: null,
      sortOrder: 1000,
      createdAt: 100,
    });
    const existingUnorderedUndated = makeStoredTask('u-unordered', {
      title: 'Existing unordered undated',
      dueAt: null,
      createdAt: 200,
    });
    store.set(existingOrderedUndated.id, existingOrderedUndated);
    store.set(existingUnorderedUndated.id, existingUnorderedUndated);

    const todayTask = await saveTask(
      { title: 'Created on Today', dueAt: '2026-12-03' },
      { newTaskPosition: 'top' }
    );
    expect(todayTask.sortOrder).toBe(0);

    const newerUndatedTask = await saveTask(
      { title: 'Newer undated', dueAt: null },
      { newTaskPosition: 'top' }
    );
    expect(newerUndatedTask.sortOrder).toBe(-1000);

    // Edit Today task to No Date: must rank above newerUndatedTask (-1000) and existing undated tasks
    const movedToNoDate = await saveTask(
      { id: todayTask.id, title: todayTask.title, dueAt: null },
      { newTaskPosition: 'top' }
    );
    expect(movedToNoDate.dueAt).toBeNull();
    expect(movedToNoDate.sortOrder).toBe(-2000);

    const sortedUndated = sortUndatedOneTimeTasks([
      existingUnorderedUndated,
      existingOrderedUndated,
      newerUndatedTask,
      movedToNoDate,
    ]);
    expect(sortedUndated.map((t) => t.id)).toEqual([
      movedToNoDate.id,
      newerUndatedTask.id,
      existingOrderedUndated.id,
      existingUnorderedUndated.id,
    ]);

    // When the moved dated task already had the strictly lowest sortOrder, excluding itself
    // keeps it at the top (-2000) rather than drifting downward (-3000) on every date change.
    const movedAgainToToday = await saveTask(
      { id: movedToNoDate.id, title: movedToNoDate.title, dueAt: '2026-12-03' },
      { newTaskPosition: 'top' }
    );
    expect(movedAgainToToday.sortOrder).toBe(-2000);
  });

  it('clears sortOrder to bottom when moving a task to No Date with newTaskPosition "bottom" or omitted options', async () => {
    const existingUndated = makeStoredTask('u1', {
      title: 'Existing undated',
      dueAt: null,
      sortOrder: 1000,
      createdAt: 100,
    });
    const datedTask = makeStoredTask('d1', {
      title: 'Dated task',
      dueAt: '2026-12-03',
      sortOrder: -1000,
      createdAt: 200,
    });
    const datedTaskDefault = makeStoredTask('d2', {
      title: 'Dated task default',
      dueAt: '2026-12-04',
      sortOrder: -2000,
      createdAt: 300,
    });
    store.set(existingUndated.id, existingUndated);
    store.set(datedTask.id, datedTask);
    store.set(datedTaskDefault.id, datedTaskDefault);

    const movedExplicitBottom = await saveTask(
      { id: datedTask.id, title: datedTask.title, dueAt: null },
      { newTaskPosition: 'bottom' }
    );
    expect(movedExplicitBottom.sortOrder).toBeUndefined();

    const movedDefault = await saveTask({
      id: datedTaskDefault.id,
      title: datedTaskDefault.title,
      dueAt: null,
    });
    expect(movedDefault.sortOrder).toBeUndefined();

    const sortedUndated = sortUndatedOneTimeTasks([
      movedDefault,
      movedExplicitBottom,
      existingUndated,
    ]);
    expect(sortedUndated.map((t) => t.id)).toEqual([
      existingUndated.id,
      movedExplicitBottom.id,
      movedDefault.id,
    ]);
  });

  it('places a task at the top of daily view when moved from No Date to a date or between dates with newTaskPosition "top"', async () => {
    const noDateTask = await saveTask(
      { title: 'No Date task', dueAt: null },
      { newTaskPosition: 'top' }
    );
    const existingDay1 = await saveTask(
      { title: 'Day 1 task', dueAt: '2026-12-03' },
      { newTaskPosition: 'top' }
    );
    const existingDay2 = await saveTask(
      { title: 'Day 2 task', dueAt: '2026-12-04' },
      { newTaskPosition: 'top' }
    );

    const movedToDay1 = await saveTask(
      { id: noDateTask.id, title: noDateTask.title, dueAt: '2026-12-03' },
      { newTaskPosition: 'top' }
    );
    expect(movedToDay1.sortOrder).toBeLessThan(existingDay1.sortOrder!);
    expect(
      sortTasksForDailyView([existingDay1, movedToDay1]).map((t) => t.id)
    ).toEqual([movedToDay1.id, existingDay1.id]);

    const movedDay1ToDay2 = await saveTask(
      { id: existingDay1.id, title: existingDay1.title, dueAt: '2026-12-04' },
      { newTaskPosition: 'top' }
    );
    expect(movedDay1ToDay2.sortOrder).toBeLessThan(existingDay2.sortOrder!);
    expect(
      sortTasksForDailyView([existingDay2, movedDay1ToDay2]).map((t) => t.id)
    ).toEqual([movedDay1ToDay2.id, existingDay2.id]);
  });

  it('places a converted window periodic task at the top of No Date when recurrence is removed with newTaskPosition "top"', async () => {
    const existingUndated = makeStoredTask('u1', {
      title: 'Existing undated',
      dueAt: null,
      sortOrder: 0,
      createdAt: 100,
    });
    store.set(existingUndated.id, existingUndated);

    const periodicTask = await saveTask(
      {
        title: 'Water plants',
        recurrence: {
          type: 'after_completion',
          intervalValue: 3,
          maxIntervalValue: 5,
          intervalUnit: 'days',
        },
        dueAt: null,
      },
      { newTaskPosition: 'top' }
    );
    expect(periodicTask.sortOrder).toBeUndefined();

    const converted = await saveTask(
      {
        id: periodicTask.id,
        title: periodicTask.title,
        dueAt: null,
        recurrence: null,
      },
      { newTaskPosition: 'top' }
    );
    expect(converted.sortOrder).toBe(-1000);

    const sortedUndated = sortUndatedOneTimeTasks([existingUndated, converted]);
    expect(sortedUndated.map((t) => t.id)).toEqual([converted.id, existingUndated.id]);
  });

  it('assigns top sortOrder in moveRecurringSeries when newTaskPosition is "top" and clears it when omitted', async () => {
    const recurringTask = makeStoredTask('r1', {
      title: 'Weekly task',
      dueAt: '2026-11-21',
      startDate: '2026-11-14',
      recurrence: {
        type: 'fixed_interval',
        intervalValue: 1,
        intervalUnit: 'weeks',
        weekdays: [6],
      },
      sortOrder: 2000,
    });
    const otherTask = makeStoredTask('o1', {
      dueAt: '2026-11-22',
      sortOrder: 0,
    });
    store.set(recurringTask.id, recurringTask);
    store.set(otherTask.id, otherTask);

    const movedTop = await moveRecurringSeries({
      id: recurringTask.id,
      fromDate: '2026-11-21',
      toDate: '2026-11-22',
      newTaskPosition: 'top',
    });
    expect(movedTop?.task.sortOrder).toBe(-1000);
    expect(movedTop!.task.sortOrder!).toBeLessThan(otherTask.sortOrder!);

    const movedDefault = await moveRecurringSeries({
      id: recurringTask.id,
      fromDate: '2026-11-22',
      toDate: '2026-11-23',
    });
    expect(movedDefault?.task.sortOrder).toBeUndefined();
  });
});
