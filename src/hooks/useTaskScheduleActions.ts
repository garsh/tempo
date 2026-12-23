import { useCallback, useRef, useState } from 'react';
import type { ChangeDatePickerHandle } from '../components/dialogs/ChangeDatePicker';
import { db } from '../db/schema';
import {
  logTaskCompletion,
  removeTaskCompletion,
  skipTaskOccurrence,
  unskipTaskOccurrence,
  updateTaskCompletionDate,
} from '../db/taskCompletion';
import { moveRecurringOccurrenceOnly, moveRecurringSeries } from '../db/taskMoveRecurring';
import { saveTask } from '../db/taskSave';
import { restoreTaskSnapshot, restoreTaskSnapshots } from '../db/taskSnapshot';
import { setTaskSnoozedUntil, snoozeAllRecurringTasks, unsnoozeAllTasks } from '../db/taskSnooze';
import { formatDate, formatShortSnoozeDate, getDueDatePart, parseDate } from '../domain/dateUtils';
import { isFixedRecurring, isSomedayTask } from '../domain/taskPredicates';
import type { NewTaskPosition } from '../prefs/prefs';
import type { Task } from '../types/task';
import type { ShowUndoMeta } from './useUndoToast';

export interface PendingRecurringMove {
  source: 'sheet' | 'picker';
  rawTask: Task;
  fromDate: string;
  toDate: string | null;
  title: string;
  notes?: string;
  endOnDate?: string | null;
  endAfterCount?: number | null;
  textChanged: boolean;
}

interface UseTaskScheduleActionsParams {
  activeTasks: Task[];
  activeTasksRef: React.MutableRefObject<Task[]>;
  todayKeyRef: React.MutableRefObject<string>;
  newTaskPosition: NewTaskPosition;
  setEditingTask: (task: Task | null) => void;
  setIsTaskModalOpen: (open: boolean) => void;
  scheduleSync: () => void;
  showUndoToast: (message: string, onUndo: () => Promise<void> | void, meta: ShowUndoMeta) => void;
  showInfoToast: (message: string) => void;
}

export function useTaskScheduleActions({
  activeTasks,
  activeTasksRef,
  todayKeyRef,
  newTaskPosition,
  setEditingTask,
  setIsTaskModalOpen,
  scheduleSync,
  showUndoToast,
  showInfoToast,
}: UseTaskScheduleActionsParams) {
  const changeDatePickerRef = useRef<ChangeDatePickerHandle | null>(null);
  const logDatePickerRef = useRef<ChangeDatePickerHandle | null>(null);
  const [snoozeTarget, setSnoozeTarget] = useState<{ task: Task; anchorRect?: DOMRect } | null>(null);
  const [skipOccurrenceTask, setSkipOccurrenceTask] = useState<Task | null>(null);
  const [pendingMove, setPendingMove] = useState<PendingRecurringMove | null>(null);

  const handleRequestChangeDate = useCallback((task: Task, anchorRect?: DOMRect) => {
    if (isFixedRecurring(task) && task.completedAt == null) {
      const rawTask = activeTasksRef.current.find((t) => t.id === task.id) ?? task;
      const fromDate = task.dueAt
        ? getDueDatePart(task.dueAt)
        : rawTask.dueAt
          ? getDueDatePart(rawTask.dueAt)
          : null;
      if (fromDate) {
        setPendingMove({
          source: 'picker',
          rawTask,
          fromDate,
          toDate: null,
          title: rawTask.title,
          notes: rawTask.notes,
          textChanged: false,
        });
        return;
      }
    }
    changeDatePickerRef.current?.open(task, anchorRect);
  }, [activeTasksRef]);

  const handleRequestLogDate = useCallback((task: Task, anchorRect?: DOMRect) => {
    logDatePickerRef.current?.open(task, anchorRect);
  }, []);

  const handleRequestSnooze = useCallback((task: Task, anchorRect?: DOMRect) => {
    setSnoozeTarget({ task, anchorRect });
  }, []);

  const handleConfirmSnooze = useCallback(
    async (taskId: string, snoozedUntil: string | null) => {
      const today = todayKeyRef.current;
      const res = await setTaskSnoozedUntil(taskId, snoozedUntil, today);
      if (!res) return;
      scheduleSync();
      const dateLabel = snoozedUntil
        ? formatShortSnoozeDate(snoozedUntil, parseDate(today))
        : null;
      const msg = dateLabel
        ? `Snoozed "${res.task.title}" until ${dateLabel}`
        : `Unsnoozed "${res.task.title}"`;
      showUndoToast(
        msg,
        async () => {
          await restoreTaskSnapshot(res.previousTask, res.task);
          scheduleSync();
        },
        {
          taskId: res.task.id,
          title: res.task.title,
          baselineUpdatedAt: res.task.updatedAt,
        }
      );
    },
    [scheduleSync, showUndoToast, todayKeyRef]
  );

  const handleSnoozeAllRecurring = useCallback(
    async (snoozedUntil: string) => {
      const today = todayKeyRef.current;
      const { updatedTasks, previousTasks } = await snoozeAllRecurringTasks(snoozedUntil, today);
      const dateLabel = formatShortSnoozeDate(snoozedUntil, parseDate(today));
      if (updatedTasks.length === 0) {
        showInfoToast(`No recurring routines needed snoozing past ${dateLabel}`);
        return;
      }
      scheduleSync();
      const count = updatedTasks.length;
      const pairs = previousTasks.map((prev, i) => ({
        previousTask: prev,
        currentTask: updatedTasks[i],
      }));
      showUndoToast(
        `Snoozed ${count} ${count === 1 ? 'routine' : 'routines'} until ${dateLabel}`,
        async () => {
          await restoreTaskSnapshots(pairs);
          scheduleSync();
        },
        {
          taskId: updatedTasks[0].id,
          title: updatedTasks[0].title,
          baselineUpdatedAt: updatedTasks[0].updatedAt,
          bulkBaselines: updatedTasks.map((t) => ({
            taskId: t.id,
            title: t.title,
            baselineUpdatedAt: t.updatedAt,
          })),
        }
      );
    },
    [scheduleSync, showInfoToast, showUndoToast, todayKeyRef]
  );

  const handleUnsnoozeAll = useCallback(async () => {
    const today = todayKeyRef.current;
    const { updatedTasks, previousTasks } = await unsnoozeAllTasks(today);
    if (updatedTasks.length === 0) return;
    scheduleSync();
    const count = updatedTasks.length;
    const pairs = previousTasks.map((prev, i) => ({
      previousTask: prev,
      currentTask: updatedTasks[i],
    }));
    showUndoToast(
      `Unsnoozed ${count} ${count === 1 ? 'routine' : 'routines'}`,
      async () => {
        await restoreTaskSnapshots(pairs);
        scheduleSync();
      },
      {
        taskId: updatedTasks[0].id,
        title: updatedTasks[0].title,
        baselineUpdatedAt: updatedTasks[0].updatedAt,
        bulkBaselines: updatedTasks.map((t) => ({
          taskId: t.id,
          title: t.title,
          baselineUpdatedAt: t.updatedAt,
        })),
      }
    );
  }, [scheduleSync, showUndoToast, todayKeyRef]);

  const handleConfirmChangeDateTask = useCallback(async (task: Task, newDueAt: string | null) => {
    const existing = await db.tasks.get(task.id);
    if (!existing) return;

    if (task.completedAt != null) {
      const toDate = newDueAt ? getDueDatePart(newDueAt) : null;
      if (!toDate) return;
      const fromDate = formatDate(new Date(task.completedAt));
      await updateTaskCompletionDate(existing.id, fromDate, toDate);
      scheduleSync();
      return;
    }

    const fromDate = task.dueAt
      ? getDueDatePart(task.dueAt)
      : existing.dueAt
        ? getDueDatePart(existing.dueAt)
        : null;
    const toDate = newDueAt ? getDueDatePart(newDueAt) : null;

    if (isFixedRecurring(existing) && fromDate && toDate) {
      if (fromDate === toDate) return;
      setPendingMove({
        source: 'picker',
        rawTask: existing,
        fromDate,
        toDate,
        title: existing.title,
        notes: existing.notes,
        textChanged: false,
      });
      return;
    }

    const wasSomeday = isSomedayTask(existing);
    const written = await saveTask(
      {
        id: existing.id,
        title: existing.title,
        notes: existing.notes,
        dueAt: newDueAt,
        recurrence: existing.recurrence,
        ...(wasSomeday && toDate ? { someday: false } : {}),
      },
      { newTaskPosition }
    );
    scheduleSync();
    if (wasSomeday && toDate && written) {
      showUndoToast(
        `Scheduled "${existing.title}" for ${toDate}`,
        async () => {
          await restoreTaskSnapshot(existing, written);
          scheduleSync();
        },
        {
          taskId: existing.id,
          title: existing.title,
          baselineUpdatedAt: written.updatedAt,
        }
      );
    }
  }, [newTaskPosition, scheduleSync, showUndoToast]);

  const handleConfirmMoveOccurrence = useCallback(async (chosenToDate?: string) => {
    const move = pendingMove;
    const targetDate = chosenToDate ?? move?.toDate;
    if (!move || !targetDate || targetDate === move.fromDate) return;
    const res = await moveRecurringOccurrenceOnly({
      id: move.rawTask.id,
      fromDate: move.fromDate,
      toDate: targetDate,
      title: move.title,
      notes: move.notes,
      ...(move.endOnDate !== undefined ? { endOnDate: move.endOnDate } : {}),
      ...(move.endAfterCount !== undefined ? { endAfterCount: move.endAfterCount } : {}),
    });
    setPendingMove(null);
    if (move.source === 'sheet') {
      setIsTaskModalOpen(false);
      setEditingTask(null);
    }
    if (!res) return;
    scheduleSync();
    showUndoToast(`Moved occurrence of "${res.task.title}"`, async () => {
      await restoreTaskSnapshot(res.previousTask, res.task);
      scheduleSync();
    }, {
      taskId: res.task.id,
      title: res.task.title,
      baselineUpdatedAt: res.task.updatedAt,
    });
  }, [pendingMove, scheduleSync, setEditingTask, setIsTaskModalOpen, showUndoToast]);

  const handleConfirmMoveSeries = useCallback(async (chosenToDate?: string) => {
    const move = pendingMove;
    const targetDate = chosenToDate ?? move?.toDate;
    if (!move || !targetDate || targetDate === move.fromDate) return;
    const res = await moveRecurringSeries({
      id: move.rawTask.id,
      fromDate: move.fromDate,
      toDate: targetDate,
      title: move.title,
      notes: move.notes,
      ...(move.endOnDate !== undefined ? { endOnDate: move.endOnDate } : {}),
      ...(move.endAfterCount !== undefined ? { endAfterCount: move.endAfterCount } : {}),
      newTaskPosition,
    });
    setPendingMove(null);
    if (move.source === 'sheet') {
      setIsTaskModalOpen(false);
      setEditingTask(null);
    }
    if (!res) return;
    scheduleSync();
    showUndoToast(`Moved recurring task "${res.task.title}"`, async () => {
      await restoreTaskSnapshot(res.previousTask, res.task);
      scheduleSync();
    }, {
      taskId: res.task.id,
      title: res.task.title,
      baselineUpdatedAt: res.task.updatedAt,
    });
  }, [pendingMove, newTaskPosition, scheduleSync, setEditingTask, setIsTaskModalOpen, showUndoToast]);

  const handleConfirmLogDate = useCallback(async (taskId: string, pickedDate: string | null) => {
    if (!pickedDate) return;
    await logTaskCompletion(taskId, pickedDate);
    scheduleSync();
  }, [scheduleSync]);

  const handleRemoveCompletionTimestamp = useCallback(async (taskId: string, ts: number) => {
    await removeTaskCompletion(taskId, ts);
    scheduleSync();
  }, [scheduleSync]);

  const handleUpdateCompletionDate = useCallback(
    async (taskId: string, fromDateStr: string, toDateStr: string) => {
      await updateTaskCompletionDate(taskId, fromDateStr, toDateStr);
      scheduleSync();
    },
    [scheduleSync]
  );

  const handleConfirmSkipOccurrence = async (task: Task, dateToSkip: string) => {
    const previousTask = activeTasks.find((t) => t.id === task.id) ?? (await db.tasks.get(task.id));
    const updated = await skipTaskOccurrence(task.id, dateToSkip);
    scheduleSync();
    setSkipOccurrenceTask(null);
    if (previousTask && updated) {
      showUndoToast(`Skipped "${task.title}"`, async () => {
        await restoreTaskSnapshot(previousTask, updated);
        scheduleSync();
      }, {
        taskId: task.id,
        title: task.title,
        baselineUpdatedAt: updated.updatedAt,
      });
    }
  };

  const handleUnskipOccurrence = useCallback(async (taskId: string, dateStr: string) => {
    await unskipTaskOccurrence(taskId, dateStr);
    scheduleSync();
  }, [scheduleSync]);

  return {
    changeDatePickerRef,
    logDatePickerRef,
    snoozeTarget,
    setSnoozeTarget,
    skipOccurrenceTask,
    setSkipOccurrenceTask,
    pendingMove,
    setPendingMove,
    handleRequestChangeDate,
    handleRequestLogDate,
    handleRequestSnooze,
    handleConfirmSnooze,
    handleSnoozeAllRecurring,
    handleUnsnoozeAll,
    handleConfirmChangeDateTask,
    handleConfirmMoveOccurrence,
    handleConfirmMoveSeries,
    handleConfirmLogDate,
    handleRemoveCompletionTimestamp,
    handleUpdateCompletionDate,
    handleConfirmSkipOccurrence,
    handleUnskipOccurrence,
  };
}
