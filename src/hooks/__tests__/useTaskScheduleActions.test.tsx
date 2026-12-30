// @vitest-environment happy-dom
import { act, useEffect, type MutableRefObject } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../../db/schema';
import * as taskCompletion from '../../db/taskCompletion';
import * as taskMoveRecurring from '../../db/taskMoveRecurring';
import * as taskSave from '../../db/taskSave';
import * as taskSnapshot from '../../db/taskSnapshot';
import * as taskSnooze from '../../db/taskSnooze';
import type { Task } from '../../types/task';
import { useTaskScheduleActions } from '../useTaskScheduleActions';
import type { ShowUndoMeta } from '../useUndoToast';

function makeTask(id: string, title: string, overrides: Partial<Task> = {}): Task {
  return {
    id,
    title,
    dueAt: '2026-05-10',
    recurrence: null,
    completionHistory: [],
    createdAt: 1000,
    updatedAt: 1000,
    ...overrides,
  };
}

function mountHarness(tasks: Task[], todayKey = '2026-05-10') {
  const api: { current: ReturnType<typeof useTaskScheduleActions> | null } = { current: null };
  const activeTasksRef = { current: tasks };
  const todayKeyRef = { current: todayKey };
  const setEditingTask = vi.fn();
  const setIsTaskModalOpen = vi.fn();
  const scheduleSync = vi.fn();
  const undoCalls: Array<{ message: string; onUndo: () => Promise<void> | void; meta: ShowUndoMeta }> = [];
  const showUndoToast = vi.fn((message: string, onUndo: () => Promise<void> | void, meta: ShowUndoMeta) => {
    undoCalls.push({ message, onUndo, meta });
  });
  const showInfoToast = vi.fn();

  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);

  function Harness() {
    const val = useTaskScheduleActions({
      activeTasksRef,
      todayKeyRef,
      newTaskPosition: 'bottom',
      setEditingTask,
      setIsTaskModalOpen,
      scheduleSync,
      showUndoToast,
      showInfoToast,
    });
    useEffect(() => {
      api.current = val;
    });
    return null;
  }

  act(() => {
    root.render(<Harness />);
  });

  return {
    api: api as MutableRefObject<ReturnType<typeof useTaskScheduleActions>>,
    setEditingTask,
    setIsTaskModalOpen,
    scheduleSync,
    undoCalls,
    showUndoToast,
    showInfoToast,
    unmount() {
      act(() => root.unmount());
      container.remove();
    },
  };
}

describe('useTaskScheduleActions', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    document.body.replaceChildren();
  });

  it('snoozes, unsnoozes, and registers snapshot undo for a task', async () => {
    const prev = makeTask('r1', 'Water plants', {
      recurrence: { type: 'fixed_interval', intervalValue: 3, intervalUnit: 'days' },
    });
    const snoozed = { ...prev, snoozedUntil: '2026-05-15', updatedAt: 2000 };
    const unsnoozed = { ...snoozed, snoozedUntil: null, updatedAt: 3000 };
    const snoozeSpy = vi
      .spyOn(taskSnooze, 'setTaskSnoozedUntil')
      .mockResolvedValueOnce({ previousTask: prev, task: snoozed })
      .mockResolvedValueOnce({ previousTask: snoozed, task: unsnoozed });
    const restoreSpy = vi.spyOn(taskSnapshot, 'restoreTaskSnapshot').mockResolvedValue(prev);

    const h = mountHarness([prev]);
    await act(async () => {
      await h.api.current.handleConfirmSnooze('r1', '2026-05-15');
    });
    expect(snoozeSpy).toHaveBeenCalledWith('r1', '2026-05-15', '2026-05-10');
    expect(h.scheduleSync).toHaveBeenCalledTimes(1);
    expect(h.undoCalls[0].message).toContain('Snoozed "Water plants"');
    await act(async () => {
      await h.undoCalls[0].onUndo();
    });
    expect(restoreSpy).toHaveBeenCalledWith(prev, snoozed);

    await act(async () => {
      await h.api.current.handleConfirmSnooze('r1', null);
    });
    expect(h.undoCalls[1].message).toBe('Unsnoozed "Water plants"');
    h.unmount();
  });

  it('handles bulk snooze/unsnooze all with bulk undo baselines and empty info toast', async () => {
    const p1 = makeTask('r1', 'Chore 1');
    const p2 = makeTask('r2', 'Chore 2');
    const u1 = { ...p1, snoozedUntil: '2026-05-20', updatedAt: 2000 };
    const u2 = { ...p2, snoozedUntil: '2026-05-20', updatedAt: 2001 };

    vi.spyOn(taskSnooze, 'snoozeAllRecurringTasks')
      .mockResolvedValueOnce({ previousTasks: [], updatedTasks: [] })
      .mockResolvedValueOnce({ previousTasks: [p1, p2], updatedTasks: [u1, u2] });
    vi.spyOn(taskSnooze, 'unsnoozeAllTasks').mockResolvedValueOnce({
      previousTasks: [u1, u2],
      updatedTasks: [{ ...p1, updatedAt: 3000 }, { ...p2, updatedAt: 3001 }],
    });
    const restoreManySpy = vi.spyOn(taskSnapshot, 'restoreTaskSnapshots').mockResolvedValue([]);

    const h = mountHarness([p1, p2]);
    await act(async () => {
      await h.api.current.handleSnoozeAllRecurring('2026-05-20');
    });
    expect(h.showInfoToast).toHaveBeenCalledWith(expect.stringContaining('No recurring tasks needed snoozing'));

    await act(async () => {
      await h.api.current.handleSnoozeAllRecurring('2026-05-20');
    });
    expect(h.undoCalls[0].message).toContain('Snoozed 2 tasks');
    expect(h.undoCalls[0].meta.bulkBaselines).toHaveLength(2);
    await act(async () => {
      await h.undoCalls[0].onUndo();
    });
    expect(restoreManySpy).toHaveBeenCalledWith([
      { previousTask: p1, currentTask: u1 },
      { previousTask: p2, currentTask: u2 },
    ]);

    await act(async () => {
      await h.api.current.handleUnsnoozeAll();
    });
    expect(h.undoCalls[1].message).toBe('Unsnoozed 2 tasks');
    expect(h.undoCalls[1].meta.bulkBaselines).toHaveLength(2);
    h.unmount();
  });

  it('opens MoveRecurringDialog for uncompleted fixed recurring tasks and ChangeDatePicker otherwise', () => {
    const fixed = makeTask('f1', 'Standup', {
      dueAt: '2026-05-10',
      recurrence: { type: 'fixed_interval', intervalValue: 1, intervalUnit: 'days' },
    });
    const oneOff = makeTask('o1', 'Buy milk', { dueAt: '2026-05-10' });
    const h = mountHarness([fixed, oneOff]);
    const openSpy = vi.fn();
    h.api.current.changeDatePickerRef.current = { open: openSpy };

    act(() => {
      h.api.current.handleRequestChangeDate(fixed);
    });
    expect(h.api.current.pendingMove?.rawTask.id).toBe('f1');
    expect(openSpy).not.toHaveBeenCalled();

    act(() => {
      h.api.current.handleRequestChangeDate(oneOff);
    });
    expect(openSpy).toHaveBeenCalledWith(oneOff, undefined);
    h.unmount();
  });

  it('confirms occurrence/series moves from sheet, closes modal, and registers undo', async () => {
    const rec = makeTask('f1', 'Standup', {
      dueAt: '2026-05-10',
      recurrence: { type: 'fixed_interval', intervalValue: 1, intervalUnit: 'days' },
    });
    const movedOcc = { ...rec, updatedAt: 2000 };
    const movedSeries = { ...rec, dueAt: '2026-05-12', updatedAt: 3000 };
    vi.spyOn(taskMoveRecurring, 'moveRecurringOccurrenceOnly').mockResolvedValue({
      task: movedOcc,
      previousTask: rec,
    });
    vi.spyOn(taskMoveRecurring, 'moveRecurringSeries').mockResolvedValue({
      task: movedSeries,
      previousTask: rec,
    });
    vi.spyOn(taskSnapshot, 'restoreTaskSnapshot').mockResolvedValue(rec);

    const h = mountHarness([rec]);
    act(() => {
      h.api.current.setPendingMove({
        source: 'sheet',
        rawTask: rec,
        fromDate: '2026-05-10',
        toDate: '2026-05-12',
        title: rec.title,
        textChanged: false,
      });
    });
    await act(async () => {
      await h.api.current.handleConfirmMoveOccurrence();
    });
    expect(h.setIsTaskModalOpen).toHaveBeenCalledWith(false);
    expect(h.setEditingTask).toHaveBeenCalledWith(null);
    expect(h.undoCalls[0].message).toBe('Moved occurrence of "Standup"');

    act(() => {
      h.api.current.setPendingMove({
        source: 'sheet',
        rawTask: rec,
        fromDate: '2026-05-10',
        toDate: '2026-05-12',
        title: rec.title,
        textChanged: false,
      });
    });
    await act(async () => {
      await h.api.current.handleConfirmMoveSeries();
    });
    expect(h.undoCalls[1].message).toBe('Moved recurring task "Standup"');
    h.unmount();
  });

  it('skips an occurrence with undo and updates completed/Someday date changes properly', async () => {
    const rec = makeTask('f1', 'Run', {
      dueAt: '2026-05-10',
      recurrence: { type: 'fixed_interval', intervalValue: 1, intervalUnit: 'days' },
    });
    const skipped = { ...rec, skippedDates: ['2026-05-10'], updatedAt: 2000 };
    const completed = makeTask('c1', 'Tax form', {
      completedAt: new Date(2026, 4, 8, 12, 0).getTime(),
      dueAt: '2026-05-08',
    });
    const someday = makeTask('s1', 'Learn piano', { dueAt: null, someday: true });
    const scheduled = { ...someday, dueAt: '2026-05-20', someday: false, updatedAt: 4000 };

    vi.spyOn(taskCompletion, 'skipTaskOccurrence').mockResolvedValue(skipped);
    const updateCompSpy = vi.spyOn(taskCompletion, 'updateTaskCompletionDate').mockResolvedValue(completed);
    vi.spyOn(taskSave, 'saveTask').mockResolvedValue(scheduled);
    vi.spyOn(db.tasks, 'get').mockImplementation((async (id: string) => {
      if (id === 'c1') return completed;
      if (id === 's1') return someday;
      return rec;
    }) as never);

    const h = mountHarness([rec, completed, someday]);

    await act(async () => {
      await h.api.current.handleConfirmSkipOccurrence(rec, '2026-05-10');
    });
    expect(h.undoCalls[0].message).toBe('Skipped "Run"');

    await act(async () => {
      await h.api.current.handleConfirmChangeDateTask(completed, '2026-05-09');
    });
    expect(updateCompSpy).toHaveBeenCalledWith('c1', '2026-05-08', '2026-05-09');

    await act(async () => {
      await h.api.current.handleConfirmChangeDateTask(someday, '2026-05-20');
    });
    expect(h.undoCalls[1].message).toBe('Scheduled "Learn piano" for 2026-05-20');
    h.unmount();
  });
});
