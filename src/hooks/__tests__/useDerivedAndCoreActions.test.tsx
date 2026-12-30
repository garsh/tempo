// @vitest-environment happy-dom
import { act, useEffect, type MutableRefObject } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../../db/schema';
import { completionTimestampForDate, parseDate } from '../../domain/dateUtils';
import { mergeTasks } from '../../sync/merge';
import type { Task } from '../../types/task';
import { useDerivedTasks } from '../useDerivedTasks';
import { useTaskCoreActions } from '../useTaskCoreActions';
import type { PendingUndo, ShowUndoMeta } from '../useUndoToast';


function mountDerivedHarness(allTasks: Task[], todayKey: string) {
  const api: { current: ReturnType<typeof useDerivedTasks> | null } = { current: null };
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);

  function Harness({ tasks }: { tasks: Task[] }) {
    const value = useDerivedTasks({
      allTasks: tasks,
      calSelectedDate: todayKey,
      todayKey,
      todayDate: parseDate(todayKey),
      prefs: {
        hideCompleted: false,
        showOverdue: true,
        showDated: true,
        showRecurring: true,
        showUndated: true,
      },
    });
    useEffect(() => {
      api.current = value;
    });
    return null;
  }

  act(() => {
    root.render(<Harness tasks={allTasks} />);
  });

  return {
    api: api as MutableRefObject<ReturnType<typeof useDerivedTasks>>,
    rerender(tasks: Task[]) {
      act(() => {
        root.render(<Harness tasks={tasks} />);
      });
    },
    unmount() {
      act(() => root.unmount());
      container.remove();
    },
  };
}

function mountCoreActionsHarness(editingTask: Task | null, todayKey: string) {
  const api: { current: ReturnType<typeof useTaskCoreActions> | null } = { current: null };
  const setPendingMove = vi.fn();
  const setEditingTask = vi.fn();
  const scheduleSync = vi.fn();
  let lastUndo: PendingUndo | null = null;
  let undoSeq = 0;
  const showUndoToast = vi.fn((message: string, onUndo: () => Promise<void> | void, meta: ShowUndoMeta) => {
    undoSeq += 1;
    lastUndo = { id: undoSeq, message, onUndo, ...meta };
  });
  const showInfoToast = vi.fn();
  const activeTasksRef = { current: editingTask ? [editingTask] : [] };
  const todayKeyRef = { current: todayKey };

  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);

  function Harness({ currentEditing }: { currentEditing: Task | null }) {
    const value = useTaskCoreActions({
      activeTasksRef,
      editingTask: currentEditing,
      setEditingTask,
      setIsTaskModalOpen: vi.fn(),
      closeTaskEditor: vi.fn(),
      calSelectedDate: todayKey,
      todayKey,
      todayKeyRef,
      todayDate: parseDate(todayKey),
      newTaskPosition: 'bottom',
      hideCompleted: false,
      showOverdue: true,
      activeView: 'calendar',
      isSearchOpen: false,
      scheduleSync,
      showUndoToast,
      showInfoToast,
      takePendingUndo: () => {
        const pending = lastUndo;
        lastUndo = null;
        return pending;
      },
      endUndoConsume: vi.fn(),
      setCollapsedGroups: vi.fn(),
      setPendingMove,
    });
    useEffect(() => {
      api.current = value;
    });
    return null;
  }

  act(() => {
    root.render(<Harness currentEditing={editingTask} />);
  });

  return {
    api: api as MutableRefObject<ReturnType<typeof useTaskCoreActions>>,
    setPendingMove,
    setEditingTask,
    scheduleSync,
    showUndoToast,
    showInfoToast,
    unmount() {
      act(() => root.unmount());
      container.remove();
    },
  };
}

describe('useDerivedTasks overdue & due today (Bug D)', () => {
  it('shows a missed daily routine in both calOverdueTasks/customOverdueTasks and displayedTasks, and keeps overdue after completing today', () => {
    const daily: Task = {
      id: 'daily-1',
      title: 'Morning stretch',
      startDate: '2026-12-10',
      dueAt: '2026-12-10',
      recurrence: { type: 'fixed_interval', intervalValue: 1, intervalUnit: 'days' },
      completionHistory: [completionTimestampForDate('2026-12-10')],
      createdAt: 1000,
      updatedAt: 1000,
    };

    const h = mountDerivedHarness([daily], '2026-12-12');
    expect(h.api.current.displayedTasks.map((t) => ({ id: t.id, dueAt: t.dueAt }))).toEqual([
      { id: 'daily-1', dueAt: '2026-12-12' },
    ]);
    expect(h.api.current.calOverdueTasks.map((t) => ({ id: t.id, dueAt: t.dueAt }))).toEqual([
      { id: 'daily-1', dueAt: '2026-12-11' },
    ]);
    expect(h.api.current.customOverdueTasks.map((t) => ({ id: t.id, dueAt: t.dueAt }))).toEqual([
      { id: 'daily-1', dueAt: '2026-12-11' },
    ]);

    const doneToday: Task = {
      ...daily,
      completionHistory: [
        ...daily.completionHistory,
        completionTimestampForDate('2026-12-12'),
      ],
    };
    h.rerender([doneToday]);
    expect(h.api.current.calOverdueTasks.map((t) => ({ id: t.id, dueAt: t.dueAt }))).toEqual([
      { id: 'daily-1', dueAt: '2026-12-11' },
    ]);
    h.unmount();
  });
});

describe('useTaskCoreActions handleSave (Bugs H & I)', () => {
  let store: Map<string, Task>;

  beforeEach(() => {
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
      for (const item of items) store.set(item.id, structuredClone(item));
      return '';
    }) as never);
    vi.spyOn(db.tasks, 'toArray').mockImplementation((() =>
      Promise.resolve(Array.from(store.values()).map((t) => structuredClone(t)))) as never);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  it('preserves stored existing.dueAt when editing endOnDate from a later projected date without moving (Bug I)', async () => {
    const stored: Task = {
      id: 'weekly-mon',
      title: 'Weekly Monday',
      startDate: '2026-02-02',
      dueAt: '2026-02-02',
      recurrence: {
        type: 'fixed_interval',
        intervalValue: 1,
        intervalUnit: 'weeks',
        weekdays: [1],
      },
      completionHistory: [completionTimestampForDate('2026-02-02')],
      createdAt: 1000,
      updatedAt: 1000,
    };
    store.set(stored.id, structuredClone(stored));

    const projectedEditing: Task = { ...stored, dueAt: '2026-03-02' };
    const h = mountCoreActionsHarness(projectedEditing, '2026-03-02');

    await act(async () => {
      await h.api.current.handleSave({
        id: stored.id,
        title: stored.title,
        dueAt: '2026-03-02',
        recurrence: {
          ...stored.recurrence!,
          endOnDate: '2026-02-16',
        },
      });
    });

    const after = store.get(stored.id)!;
    expect(after.dueAt).toBe('2026-02-02');
    expect(after.recurrence?.endOnDate).toBe('2026-02-16');
    h.unmount();
  });

  it('retargets weekday and applies endAfterCount when saving a series move + end bound together (Bug H)', async () => {
    const stored: Task = {
      id: 'weekly-mon-move',
      title: 'Weekly Monday',
      startDate: '2026-02-02',
      dueAt: '2026-02-09',
      recurrence: {
        type: 'fixed_interval',
        intervalValue: 1,
        intervalUnit: 'weeks',
        weekdays: [1], // Monday
      },
      completionHistory: [completionTimestampForDate('2026-02-02')],
      createdAt: 1000,
      updatedAt: 1000,
    };
    store.set(stored.id, structuredClone(stored));

    const projectedEditing: Task = { ...stored, dueAt: '2026-02-09' };
    const h = mountCoreActionsHarness(projectedEditing, '2026-02-09');

    await act(async () => {
      await h.api.current.handleSave(
        {
          id: stored.id,
          title: stored.title,
          dueAt: '2026-02-12', // Thursday
          recurrence: {
            ...stored.recurrence!,
            endAfterCount: 8,
          },
        },
        { recurringMoveScope: 'series' }
      );
    });

    const after = store.get(stored.id)!;
    expect(after.startDate).toBe('2026-02-12');
    expect(after.recurrence?.weekdays).toEqual([4]); // Thursday
    expect(after.recurrence?.endAfterCount).toBe(8);
    expect(h.setPendingMove).not.toHaveBeenCalled();
    h.unmount();
  });

  it('still allows undoing a delete after mergeTasks minimizes the tombstone', async () => {
    const fullRecurring: Task = {
      id: 'rec-undo-after-sync',
      title: 'Change air filter',
      notes: 'MERV 11',
      startDate: '2026-01-01',
      dueAt: '2026-01-01',
      recurrence: { type: 'fixed_interval', intervalValue: 3, intervalUnit: 'months' },
      completionHistory: [completionTimestampForDate('2026-01-01')],
      rescheduledDates: { '2026-04-01': '2026-04-03' },
      scheduleUpdatedAt: 1000,
      createdAt: 1000,
      updatedAt: 1000,
    };
    store.set(fullRecurring.id, structuredClone(fullRecurring));
    const h = mountCoreActionsHarness(fullRecurring, '2026-04-01');

    // 1. Delete the task locally.
    await act(async () => {
      await h.api.current.handleDelete(fullRecurring.id);
    });
    const localTombstone = store.get(fullRecurring.id)!;
    expect(localTombstone.deletedAt).toBeTruthy();

    // 2. Simulate sync merging local tombstone against older remote full copy.
    const mergedAfterDelete = mergeTasks([localTombstone], [fullRecurring])[0]!;
    expect(mergedAfterDelete.recurrence).toBeUndefined();
    expect(mergedAfterDelete.completionHistory).toEqual([]);
    expect(mergedAfterDelete.updatedAt).toBe(localTombstone.updatedAt);
    store.set(fullRecurring.id, structuredClone(mergedAfterDelete));

    // 3. Undo the delete — full task should be restored and win a follow-up sync.
    await act(async () => {
      await h.api.current.handleConsumeUndo();
    });
    const restored = store.get(fullRecurring.id)!;
    expect(h.showInfoToast).not.toHaveBeenCalled();
    expect(restored.deletedAt).toBeNull();
    expect(restored.title).toBe('Change air filter');
    expect(restored.notes).toBe('MERV 11');
    expect(restored.recurrence).toEqual(fullRecurring.recurrence);
    expect(restored.completionHistory).toEqual(fullRecurring.completionHistory);
    expect(restored.rescheduledDates).toEqual(fullRecurring.rescheduledDates);

    const mergedAfterUndo = mergeTasks([restored], [mergedAfterDelete])[0]!;
    expect(mergedAfterUndo.deletedAt).toBeNull();
    expect(mergedAfterUndo.title).toBe('Change air filter');
    expect(mergedAfterUndo.recurrence).toEqual(fullRecurring.recurrence);

    h.unmount();
  });
});
