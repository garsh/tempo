import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Task } from '../../types/task';
import { db, stripDueTimeFromTaskRecord } from '../schema';
import { moveRecurringSeries } from '../taskMoveRecurring';
import { findMidpointReorderUpdate, reorderTasks } from '../taskReorder';
import { saveTask } from '../taskSave';
import { computeTopSortOrder, sortTasksForDailyView, sortManuallyOrderedTasks } from '../../domain/sorting';
import { tasksDueOnDate } from '../../domain/calendar';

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
    vi.spyOn(db, 'transaction').mockImplementation(((_mode: unknown, _table: unknown, cb: () => Promise<unknown>) =>
      cb()) as never);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('defaults to bottom and assigns explicit increasing sortOrder while stamping legacy unordered peers', async () => {
    const existing1 = makeStoredTask('e1', { createdAt: 100 });
    const existing2 = makeStoredTask('e2', { createdAt: 200 });
    store.set(existing1.id, existing1);
    store.set(existing2.id, existing2);

    vi.spyOn(Date, 'now').mockReturnValueOnce(1000).mockReturnValueOnce(2000);
    const created = await saveTask({ title: 'New bottom task' });
    expect(store.get(existing1.id)?.sortOrder).toBe(1000);
    expect(store.get(existing2.id)?.sortOrder).toBe(2000);
    expect(created.sortOrder).toBe(3000);

    const createdExplicitBottom = await saveTask(
      { title: 'Explicit bottom task' },
      { newTaskPosition: 'bottom' }
    );
    expect(createdExplicitBottom.sortOrder).toBe(4000);

    const sortedUndated = sortManuallyOrderedTasks([
      createdExplicitBottom,
      created,
      store.get(existing2.id)!,
      store.get(existing1.id)!,
    ]);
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

    const undatedList = sortManuallyOrderedTasks([oldUndated, firstTop, secondTop]);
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

    const sorted = sortManuallyOrderedTasks([ordered2, ordered1, added]);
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

    const sortedUndated = sortManuallyOrderedTasks([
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

  it('assigns explicit bottom sortOrder when moving a task to Soon with newTaskPosition "bottom" or omitted options', async () => {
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
    expect(movedExplicitBottom.sortOrder).toBe(2000);

    const movedDefault = await saveTask({
      id: datedTaskDefault.id,
      title: datedTaskDefault.title,
      dueAt: null,
    });
    expect(movedDefault.sortOrder).toBe(3000);

    const sortedUndated = sortManuallyOrderedTasks([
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

  it('stamps legacy unordered Soon peers before placing an older promoted Someday task at the bottom', async () => {
    const legacySoon = makeStoredTask('soon-legacy', {
      title: 'Newer legacy Soon',
      dueAt: null,
      createdAt: 5000,
    });
    const olderSomeday = makeStoredTask('someday-old', {
      title: 'Older Someday task',
      dueAt: null,
      someday: true,
      sortOrder: 1000,
      createdAt: 50,
    });
    store.set(legacySoon.id, legacySoon);
    store.set(olderSomeday.id, olderSomeday);

    const promoted = await saveTask(
      { id: olderSomeday.id, title: olderSomeday.title, dueAt: null, someday: false },
      { newTaskPosition: 'bottom' }
    );
    expect(promoted.someday).toBe(false);
    expect(store.get(legacySoon.id)?.sortOrder).toBe(1000);
    expect(promoted.sortOrder).toBe(2000);

    const sortedSoon = sortManuallyOrderedTasks([promoted, store.get(legacySoon.id)!]);
    expect(sortedSoon.map((t) => t.id)).toEqual([legacySoon.id, olderSomeday.id]);

    // When Soon already has an ordered task (1000) and a legacy unordered task, promoting
    // another Someday task stamps the legacy task after 1000 (-> 2000) and places the promoted task at 3000.
    const anotherLegacySoon = makeStoredTask('soon-legacy-2', {
      title: 'Second legacy Soon',
      dueAt: null,
      createdAt: 4000,
    });
    const anotherSomeday = makeStoredTask('someday-2', {
      title: 'Second Someday',
      dueAt: null,
      someday: true,
      sortOrder: 5000,
      createdAt: 10,
    });
    store.set(anotherLegacySoon.id, anotherLegacySoon);
    store.set(anotherSomeday.id, anotherSomeday);

    const promoted2 = await saveTask(
      { id: anotherSomeday.id, title: anotherSomeday.title, dueAt: null, someday: false },
      { newTaskPosition: 'bottom' }
    );
    expect(store.get(anotherLegacySoon.id)?.sortOrder).toBe(3000);
    expect(promoted2.sortOrder).toBe(4000);
  });

  it('places tasks explicitly across Someday, Soon, and Dated for both top and bottom placement', async () => {
    const someday1 = await saveTask(
      { title: 'Someday 1', dueAt: null, someday: true },
      { newTaskPosition: 'bottom' }
    );
    const someday2 = await saveTask(
      { title: 'Someday 2', dueAt: null, someday: true },
      { newTaskPosition: 'bottom' }
    );
    expect(someday1.someday).toBe(true);
    expect(someday1.sortOrder).toBe(1000);
    expect(someday2.sortOrder).toBe(2000);

    const somedayTop = await saveTask(
      { title: 'Someday Top', dueAt: null, someday: true },
      { newTaskPosition: 'top' }
    );
    expect(somedayTop.sortOrder).toBe(0);

    const scheduled = await saveTask(
      { id: someday1.id, title: someday1.title, dueAt: '2026-12-20', someday: false },
      { newTaskPosition: 'bottom' }
    );
    expect(scheduled.someday).toBeUndefined();
    expect(scheduled.dueAt).toBe('2026-12-20');
    expect(scheduled.sortOrder).toBe(3000);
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

    const sortedUndated = sortManuallyOrderedTasks([existingUndated, converted]);
    expect(sortedUndated.map((t) => t.id)).toEqual([converted.id, existingUndated.id]);
  });

  it('assigns top or bottom sortOrder in moveRecurringSeries when newTaskPosition is "top" or omitted', async () => {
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
    expect(movedDefault?.task.sortOrder).toBe(1000);
    expect(movedDefault!.task.sortOrder!).toBeGreaterThan(otherTask.sortOrder!);
  });

  it('persists reorderTasks across trailing unordered items and non-1000 gaps so sortTasksForDailyView matches', async () => {
    const a = makeStoredTask('a', { dueAt: '2026-12-09', sortOrder: 500, createdAt: 100 });
    const b = makeStoredTask('b', { dueAt: '2026-12-09', sortOrder: 2000, createdAt: 200 });
    const c = makeStoredTask('c', { dueAt: '2026-12-09', createdAt: 300 });
    const d = makeStoredTask('d', { dueAt: '2026-12-09', createdAt: 400 });
    const e = makeStoredTask('e', { dueAt: '2026-12-09', createdAt: 500 });

    for (const t of [a, b, c, d, e]) store.set(t.id, t);

    // Swap unordered tail when 2+ ordered items have non-1000 gap and 3 unordered items exist
    await reorderTasks(['a', 'b', 'c', 'e', 'd']);
    const afterFive = Array.from(store.values());
    expect(sortTasksForDailyView(afterFive).map((t) => t.id)).toEqual(['a', 'b', 'c', 'e', 'd']);

    // Reset c/d with 2 ordered + 2 unordered swapped: only moved item gets 3000, a stays 500
    store.clear();
    for (const t of [a, b, c, d]) store.set(t.id, structuredClone(t));
    await reorderTasks(['a', 'b', 'd', 'c']);
    expect(store.get('a')?.sortOrder).toBe(500);
    expect(store.get('b')?.sortOrder).toBe(2000);
    expect(store.get('d')?.sortOrder).toBe(3000);
    expect(sortTasksForDailyView(Array.from(store.values())).map((t) => t.id)).toEqual([
      'a',
      'b',
      'd',
      'c',
    ]);
  });

  it('stripDueTimeFromTaskRecord strips legacy THH:MM without modifying updatedAt and saveTask normalizes dueAt', async () => {
    const legacy = makeStoredTask('legacy', {
      dueAt: '2026-10-05T08:30',
      updatedAt: 123456,
    });
    stripDueTimeFromTaskRecord(legacy);
    expect(legacy.dueAt).toBe('2026-10-05');
    expect(legacy.updatedAt).toBe(123456);

    const dateOnly = makeStoredTask('date-only', { dueAt: '2026-10-05', updatedAt: 789 });
    stripDueTimeFromTaskRecord(dateOnly);
    expect(dateOnly.dueAt).toBe('2026-10-05');
    expect(dateOnly.updatedAt).toBe(789);

    const undated = makeStoredTask('undated', { dueAt: null, updatedAt: 999 });
    stripDueTimeFromTaskRecord(undated);
    expect(undated.dueAt).toBeNull();
    expect(undated.updatedAt).toBe(999);

    const created = await saveTask({ title: 'Timed create', dueAt: '2026-10-06T09:15' });
    expect(created.dueAt).toBe('2026-10-06');

    const updated = await saveTask({
      id: created.id,
      title: 'Timed update',
      dueAt: '2026-10-07T14:00',
    });
    expect(updated.dueAt).toBe('2026-10-07');
  });

  describe('per-date recurring sortOrder (Item D)', () => {
    it('carries forward a recurring task sortOrder to future days when no later override exists', async () => {
      const daily = makeStoredTask('r', {
        title: 'Morning meds',
        dueAt: '2026-12-08',
        startDate: '2026-12-08',
        recurrence: { type: 'fixed_interval', intervalValue: 1, intervalUnit: 'days' },
        createdAt: 300,
      });
      const t8a = makeStoredTask('t8a', { dueAt: '2026-12-08', createdAt: 100 });
      const t8b = makeStoredTask('t8b', { dueAt: '2026-12-08', createdAt: 200 });
      const t9a = makeStoredTask('t9a', { dueAt: '2026-12-09', createdAt: 100 });
      const t10a = makeStoredTask('t10a', { dueAt: '2026-12-10', createdAt: 100 });
      for (const t of [daily, t8a, t8b, t9a, t10a]) store.set(t.id, t);

      await reorderTasks(['r', 't8a', 't8b'], '2026-12-08');

      const storedR = store.get('r')!;
      expect(storedR.sortOrder).toBe(1000);
      expect(storedR.sortOrderByDate).toEqual({ '2026-12-08': 1000 });

      const all = Array.from(store.values());
      expect(sortTasksForDailyView(tasksDueOnDate(all, '2026-12-09')).map((t) => t.id)).toEqual([
        'r',
        't9a',
      ]);
      expect(sortTasksForDailyView(tasksDueOnDate(all, '2026-12-10')).map((t) => t.id)).toEqual([
        'r',
        't10a',
      ]);
    });

    it('preserves tomorrow order when today is reordered later, and carries tomorrow order forward', async () => {
      const daily = makeStoredTask('r', {
        title: 'Exercise',
        dueAt: '2026-12-08',
        startDate: '2026-12-08',
        recurrence: { type: 'fixed_interval', intervalValue: 1, intervalUnit: 'days' },
        createdAt: 100,
      });
      const work = makeStoredTask('work', { dueAt: '2026-12-08', createdAt: 200 });
      const errands = makeStoredTask('errands', { dueAt: '2026-12-08', createdAt: 300 });
      const dentist = makeStoredTask('dentist', { dueAt: '2026-12-09', createdAt: 200 });
      const groceries = makeStoredTask('groceries', { dueAt: '2026-12-09', createdAt: 300 });
      const later = makeStoredTask('later', { dueAt: '2026-12-10', createdAt: 200 });
      for (const t of [daily, work, errands, dentist, groceries, later]) store.set(t.id, t);

      // Plan tomorrow first: R at top
      await reorderTasks(['r', 'dentist', 'groceries'], '2026-12-09');
      expect(store.get('r')?.sortOrder).toBe(1000);
      expect(store.get('r')?.sortOrderByDate).toEqual({ '2026-12-09': 1000 });

      // Later tweak today: push R to bottom of today
      await reorderTasks(['work', 'errands', 'r'], '2026-12-08');

      const storedR = store.get('r')!;
      expect(storedR.sortOrderByDate).toEqual({ '2026-12-08': 3000, '2026-12-09': 1000 });
      // Series-wide default stays at 1000 (from Dec 9) rather than being clobbered by Dec 8
      expect(storedR.sortOrder).toBe(1000);

      const all = Array.from(store.values());
      expect(sortTasksForDailyView(tasksDueOnDate(all, '2026-12-08')).map((t) => t.id)).toEqual([
        'work',
        'errands',
        'r',
      ]);
      expect(sortTasksForDailyView(tasksDueOnDate(all, '2026-12-09')).map((t) => t.id)).toEqual([
        'r',
        'dentist',
        'groceries',
      ]);
      expect(sortTasksForDailyView(tasksDueOnDate(all, '2026-12-10')).map((t) => t.id)).toEqual([
        'r',
        'later',
      ]);
    });

    it('pins unmoved recurring task on tomorrow during a midpoint drag so later earlier-day drags do not move it', async () => {
      const daily = makeStoredTask('r', {
        title: 'Journal',
        dueAt: '2026-12-08',
        startDate: '2026-12-08',
        recurrence: { type: 'fixed_interval', intervalValue: 1, intervalUnit: 'days' },
        sortOrder: 1000,
        createdAt: 100,
      });
      const dentist = makeStoredTask('dentist', { dueAt: '2026-12-09', sortOrder: 2000, createdAt: 200 });
      const groceries = makeStoredTask('groceries', { dueAt: '2026-12-09', sortOrder: 3000, createdAt: 300 });
      const work = makeStoredTask('work', { dueAt: '2026-12-08', sortOrder: 2000, createdAt: 200 });
      const work2 = makeStoredTask('work2', { dueAt: '2026-12-08', sortOrder: 3000, createdAt: 300 });
      for (const t of [daily, dentist, groceries, work, work2]) store.set(t.id, t);

      // Midpoint drag on Dec 9 moves groceries (3000 -> 1500) between r (1000) and dentist (2000); r must be pinned on Dec 9
      await reorderTasks(['r', 'groceries', 'dentist'], '2026-12-09');
      expect(store.get('groceries')?.sortOrder).toBe(1500);
      expect(store.get('r')?.sortOrderByDate?.['2026-12-09']).toBe(1000);

      // Now move r below work and work2 on Dec 8
      await reorderTasks(['work', 'work2', 'r'], '2026-12-08');
      expect(store.get('r')?.sortOrderByDate).toEqual({ '2026-12-08': 4000, '2026-12-09': 1000 });
      expect(store.get('r')?.sortOrder).toBe(1000);

      const all = Array.from(store.values());
      expect(sortTasksForDailyView(tasksDueOnDate(all, '2026-12-08')).map((t) => t.id)).toEqual([
        'work',
        'work2',
        'r',
      ]);
      expect(sortTasksForDailyView(tasksDueOnDate(all, '2026-12-09')).map((t) => t.id)).toEqual([
        'r',
        'groceries',
        'dentist',
      ]);
    });

    it('computeTopSortOrder considers sortOrderByDate values on non-deleted tasks', () => {
      const top = computeTopSortOrder([
        makeStoredTask('r', {
          sortOrder: 1000,
          sortOrderByDate: { '2026-12-09': -500 },
        }),
      ]);
      expect(top).toBe(-1500);
    });
  });
});
