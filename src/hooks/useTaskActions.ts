import { useCallback, useMemo, useRef, useState } from 'react';
import {
  completeTask,
  db,
  logTaskCompletion,
  moveRecurringOccurrenceOnly,
  moveRecurringSeries,
  removeTaskCompletion,
  reorderTasks,
  restoreTaskSnapshot,
  restoreTaskSnapshots,
  saveTask,
  setTaskEndOnDate,
  setTaskSnoozedUntil,
  skipTaskOccurrence,
  snoozeAllRecurringTasks,
  softDeleteTask,
  stopRecurringTask,
  uncompleteTask,
  undoCompleteSoonTask,
  unsnoozeAllTasks,
  unskipTaskOccurrence,
  updateTaskCompletionDate,
} from '../db/db';
import type { TaskCardActionCallbacks } from '../components/CustomView';
import type { ChangeDatePickerHandle } from '../components/dialogs/ChangeDatePicker';
import type { ActiveMainView } from '../domain/calendarUi';
import { recurrenceRulesEqual, type RecurringMoveScope } from '../domain/moveRecurring';
import {
  formatDate,
  formatShortSnoozeDate,
  getDueDatePart,
  getWindowProgress,
  isFixedRecurring,
  isSomedayTask,
  isSoonTask,
  isWindowPeriodic,
  parseDate,
} from '../domain/recurrence';
import type { NewTaskPosition } from '../prefs/prefs';
import type { Task, TaskInput } from '../types/task';
import { isWindowProgressOverdue } from './useDerivedTasks';
import { useLatest } from './useLatest';
import type { PendingUndo, ShowUndoMeta } from './useUndoToast';

export interface PendingRecurringMove {
  source: 'sheet' | 'picker';
  rawTask: Task;
  fromDate: string;
  toDate: string | null;
  title: string;
  notes?: string;
  textChanged: boolean;
}

interface UseTaskActionsParams {
  activeTasks: Task[];
  selectedTaskId: string | null;
  editingTask: Task | null;
  setEditingTask: (task: Task | null) => void;
  setIsTaskModalOpen: (open: boolean) => void;
  closeTaskEditor: () => void;
  calSelectedDate: string | null;
  todayKey: string;
  todayDate: Date;
  newTaskPosition: NewTaskPosition;
  hideCompleted: boolean;
  showOverdue: boolean;
  activeView: ActiveMainView;
  isSearchOpen: boolean;
  scheduleSync: () => void;
  showUndoToast: (message: string, onUndo: () => Promise<void> | void, meta: ShowUndoMeta) => void;
  showInfoToast: (message: string) => void;
  takePendingUndo: () => PendingUndo | null;
  endUndoConsume: () => void;
  onAfterCreateTask?: (saved: Task) => void;
  setCollapsedGroups: React.Dispatch<React.SetStateAction<Record<string, boolean>>>;
}

export function useTaskActions({
  activeTasks,
  selectedTaskId,
  editingTask,
  setEditingTask,
  setIsTaskModalOpen,
  closeTaskEditor,
  calSelectedDate,
  todayKey,
  todayDate,
  newTaskPosition,
  hideCompleted,
  showOverdue,
  activeView,
  isSearchOpen,
  scheduleSync,
  showUndoToast,
  showInfoToast,
  takePendingUndo,
  endUndoConsume,
  onAfterCreateTask,
  setCollapsedGroups,
}: UseTaskActionsParams) {
  const changeDatePickerRef = useRef<ChangeDatePickerHandle | null>(null);
  const logDatePickerRef = useRef<ChangeDatePickerHandle | null>(null);
  const [snoozeTarget, setSnoozeTarget] = useState<{ task: Task; anchorRect?: DOMRect } | null>(null);
  const [skipOccurrenceTask, setSkipOccurrenceTask] = useState<Task | null>(null);
  const [deleteConfirmTask, setDeleteConfirmTask] = useState<Task | null>(null);
  const [pendingMove, setPendingMove] = useState<PendingRecurringMove | null>(null);

  const activeTasksRef = useLatest(activeTasks);
  const todayKeyRef = useLatest(todayKey);
  const hideCompletedRef = useLatest(hideCompleted);
  const activeViewRef = useLatest(activeView);
  const isSearchOpenRef = useLatest(isSearchOpen);

  const handleComplete = useCallback(async (id: string, dateStr?: string) => {
    const activeTasksNow = activeTasksRef.current;
    const target = activeTasksNow.find((t) => t.id === id) ?? (await db.tasks.get(id));
    const written = await completeTask(id, dateStr);
    scheduleSync();
    if (!target || !written) return;
    const meta = {
      taskId: target.id,
      title: target.title,
      baselineUpdatedAt: written.updatedAt,
    };
    if (isSomedayTask(target)) {
      showUndoToast(`Completed "${target.title}"`, async () => {
        await undoCompleteSoonTask(id, { restoreSomeday: true });
        scheduleSync();
      }, meta);
    } else if (isSoonTask(target)) {
      showUndoToast(`Completed "${target.title}"`, async () => {
        await undoCompleteSoonTask(id);
        scheduleSync();
      }, meta);
    } else if (isWindowPeriodic(target)) {
      const targetDate = dateStr ?? todayKeyRef.current;
      showUndoToast(`Logged "${target.title}"`, async () => {
        await uncompleteTask(id, targetDate);
        scheduleSync();
      }, meta);
    } else {
      const currentTodayKey = todayKeyRef.current;
      const targetDate = dateStr ?? (target.dueAt ? getDueDatePart(target.dueAt) : currentTodayKey);
      const isOverdue = Boolean(
        (dateStr && dateStr < currentTodayKey) ||
          (!dateStr && target.dueAt && getDueDatePart(target.dueAt) < currentTodayKey)
      );
      if (hideCompletedRef.current || activeViewRef.current === 'recurring' || isSearchOpenRef.current || isOverdue) {
        showUndoToast(`Completed "${target.title}"`, async () => {
          await uncompleteTask(id, targetDate);
          scheduleSync();
        }, meta);
      }
    }
  }, [scheduleSync, showUndoToast, activeTasksRef, todayKeyRef, hideCompletedRef, activeViewRef, isSearchOpenRef]);

  const handleUncomplete = useCallback(async (id: string, dateStr?: string) => {
    await uncompleteTask(id, dateStr);
    scheduleSync();
  }, [scheduleSync]);

  const handleEdit = useCallback((task: Task) => {
    setEditingTask(task);
    setIsTaskModalOpen(true);
  }, [setEditingTask, setIsTaskModalOpen]);

  const handleDelete = useCallback(async (id: string) => {
    const activeTasksNow = activeTasksRef.current;
    const previousTask = activeTasksNow.find((t) => t.id === id) ?? (await db.tasks.get(id));
    const written = await softDeleteTask(id);
    scheduleSync();
    if (!previousTask) return;
    const liveAfter = written ?? (await db.tasks.get(id));
    if (!liveAfter) return;
    showUndoToast(`Deleted "${previousTask.title}"`, async () => {
      await restoreTaskSnapshot(previousTask);
      scheduleSync();
    }, {
      taskId: previousTask.id,
      title: previousTask.title,
      baselineUpdatedAt: liveAfter.updatedAt,
    });
  }, [scheduleSync, showUndoToast, activeTasksRef]);

  const handleReorder = useCallback(
    (taskIds: string[], dateStr?: string) => {
      void reorderTasks(taskIds, dateStr).then(() => {
        scheduleSync();
      });
    },
    [scheduleSync]
  );

  const handleCalendarDayReorder = useCallback(
    (taskIds: string[]) => {
      handleReorder(taskIds, calSelectedDate ?? undefined);
    },
    [handleReorder, calSelectedDate]
  );

  const handleStopRepeating = useCallback(async (task: Task) => {
    if (editingTask?.id === task.id) {
      closeTaskEditor();
    }
    const res = await stopRecurringTask(task.id);
    scheduleSync();
    if (res) {
      showUndoToast(`Stopped "${task.title}"`, async () => {
        await setTaskEndOnDate(task.id, res.previousEndOnDate);
        scheduleSync();
      }, {
        taskId: task.id,
        title: task.title,
        baselineUpdatedAt: res.task.updatedAt,
      });
    }
  }, [closeTaskEditor, editingTask?.id, scheduleSync, showUndoToast]);

  const handleSave = async (
    taskData: TaskInput,
    options?: { recurringMoveScope?: RecurringMoveScope }
  ): Promise<boolean> => {
    const isCreating = !taskData.id;
    if (taskData.id) {
      const existing = await db.tasks.get(taskData.id);
      const fromDate = editingTask?.dueAt
        ? getDueDatePart(editingTask.dueAt)
        : existing?.dueAt
          ? getDueDatePart(existing.dueAt)
          : null;
      const toDate = taskData.dueAt ? getDueDatePart(taskData.dueAt) : null;

      if (
        existing &&
        isFixedRecurring(existing) &&
        taskData.recurrence &&
        isFixedRecurring({ recurrence: taskData.recurrence }) &&
        fromDate &&
        toDate &&
        fromDate !== toDate
      ) {
        const recurrenceChanged = !recurrenceRulesEqual(existing.recurrence, taskData.recurrence);
        if (!recurrenceChanged) {
          if (options?.recurringMoveScope === 'occurrence') {
            const res = await moveRecurringOccurrenceOnly({
              id: existing.id,
              fromDate,
              toDate,
              title: taskData.title,
              notes: taskData.notes,
            });
            setEditingTask(null);
            scheduleSync();
            if (res) {
              showUndoToast(`Moved occurrence of "${res.task.title}"`, async () => {
                await restoreTaskSnapshot(res.previousTask, res.task);
                scheduleSync();
              }, {
                taskId: res.task.id,
                title: res.task.title,
                baselineUpdatedAt: res.task.updatedAt,
              });
            }
            return true;
          }
          if (options?.recurringMoveScope === 'series') {
            const res = await moveRecurringSeries({
              id: existing.id,
              fromDate,
              toDate,
              title: taskData.title,
              notes: taskData.notes,
              newTaskPosition,
            });
            setEditingTask(null);
            scheduleSync();
            if (res) {
              showUndoToast(`Moved recurring task "${res.task.title}"`, async () => {
                await restoreTaskSnapshot(res.previousTask, res.task);
                scheduleSync();
              }, {
                taskId: res.task.id,
                title: res.task.title,
                baselineUpdatedAt: res.task.updatedAt,
              });
            }
            return true;
          }
          setPendingMove({
            source: 'sheet',
            rawTask: existing,
            fromDate,
            toDate,
            title: taskData.title,
            notes: taskData.notes,
            textChanged:
              existing.title !== taskData.title ||
              (existing.notes || undefined) !== taskData.notes,
          });
          return false;
        }
        const res = await moveRecurringSeries({
          id: existing.id,
          fromDate,
          toDate,
          title: taskData.title,
          notes: taskData.notes,
          explicitRecurrence: taskData.recurrence,
          newTaskPosition,
        });
        setEditingTask(null);
        scheduleSync();
        if (res) {
          showUndoToast(`Moved "${res.task.title}"`, async () => {
            await restoreTaskSnapshot(res.previousTask, res.task);
            scheduleSync();
          }, {
            taskId: res.task.id,
            title: res.task.title,
            baselineUpdatedAt: res.task.updatedAt,
          });
        }
        return true;
      }
    }

    const saved = await saveTask(taskData, { newTaskPosition });
    setEditingTask(null);
    scheduleSync();
    if (isCreating && newTaskPosition === 'bottom' && saved?.id) {
      if (isSoonTask(saved)) {
        setCollapsedGroups((prev) =>
          prev['cal-undated-onetime']
            ? { ...prev, 'cal-undated-onetime': false }
            : prev
        );
      } else if (isWindowPeriodic(saved)) {
        const isSavedOverdue = isWindowProgressOverdue(getWindowProgress(saved, todayDate));
        const targetGroup =
          isSavedOverdue && showOverdue ? 'cal-overdue' : 'cal-undated-periodic';
        setCollapsedGroups((prev) =>
          prev[targetGroup] ? { ...prev, [targetGroup]: false } : prev
        );
      } else if (saved.dueAt && getDueDatePart(saved.dueAt) < todayKey) {
        setCollapsedGroups((prev) =>
          prev['cal-overdue'] ? { ...prev, 'cal-overdue': false } : prev
        );
      } else if (saved.dueAt) {
        setCollapsedGroups((prev) =>
          prev['cal-day'] ? { ...prev, 'cal-day': false } : prev
        );
      }
      onAfterCreateTask?.(saved);
    }
    return true;
  };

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

  const handleMoveToSoon = useCallback(
    async (task: Task) => {
      const activeTasksNow = activeTasksRef.current;
      const previousTask =
        activeTasksNow.find((t) => t.id === task.id) ?? (await db.tasks.get(task.id));
      if (!previousTask) return;
      const written = await saveTask(
        {
          id: previousTask.id,
          title: previousTask.title,
          notes: previousTask.notes,
          dueAt: null,
          recurrence: null,
          someday: false,
        },
        { newTaskPosition }
      );
      scheduleSync();
      if (!written) return;
      showUndoToast(
        `Moved "${previousTask.title}" to Soon`,
        async () => {
          await restoreTaskSnapshot(previousTask, written);
          scheduleSync();
        },
        {
          taskId: previousTask.id,
          title: previousTask.title,
          baselineUpdatedAt: written.updatedAt,
        }
      );
    },
    [newTaskPosition, scheduleSync, showUndoToast, activeTasksRef]
  );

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

  const handleConfirmDelete = async (taskId: string) => {
    setDeleteConfirmTask(null);
    if (editingTask?.id === taskId) {
      closeTaskEditor();
    }
    await handleDelete(taskId);
  };

  const handleConsumeUndo = useCallback(async () => {
    const pending = takePendingUndo();
    if (!pending) return;
    try {
      if (pending.bulkBaselines && pending.bulkBaselines.length > 0) {
        const lives = await db.tasks.bulkGet(pending.bulkBaselines.map((b) => b.taskId));
        for (let i = 0; i < pending.bulkBaselines.length; i++) {
          const expected = pending.bulkBaselines[i];
          const live = lives[i];
          if (!live || live.updatedAt !== expected.baselineUpdatedAt) {
            showInfoToast(`Can't undo; "${expected.title}" changed`);
            return;
          }
        }
      } else {
        const live = await db.tasks.get(pending.taskId);
        if (!live || live.updatedAt !== pending.baselineUpdatedAt) {
          showInfoToast(`Can't undo; "${pending.title}" changed`);
          return;
        }
      }
      await pending.onUndo();
    } finally {
      endUndoConsume();
    }
  }, [endUndoConsume, showInfoToast, takePendingUndo]);

  const taskCardActions = useMemo(
    () => ({
      selectedTaskId,
      onSelect: handleEdit,
      onComplete: handleComplete,
      onUncomplete: handleUncomplete,
      onEdit: handleEdit,
      onDelete: handleDelete,
      onRequestChangeDate: handleRequestChangeDate,
      onRequestLogDate: handleRequestLogDate,
      onRequestSnooze: handleRequestSnooze,
      onRequestSkipOccurrence: setSkipOccurrenceTask,
      onRequestDelete: setDeleteConfirmTask,
    }),
    [
      selectedTaskId,
      handleEdit,
      handleComplete,
      handleUncomplete,
      handleDelete,
      handleRequestChangeDate,
      handleRequestLogDate,
      handleRequestSnooze,
    ]
  ) satisfies TaskCardActionCallbacks;

  return {
    changeDatePickerRef,
    logDatePickerRef,
    snoozeTarget,
    setSnoozeTarget,
    skipOccurrenceTask,
    setSkipOccurrenceTask,
    deleteConfirmTask,
    setDeleteConfirmTask,
    pendingMove,
    setPendingMove,
    taskCardActions,
    handleReorder,
    handleCalendarDayReorder,
    handleStopRepeating,
    handleSave,
    handleConfirmSnooze,
    handleSnoozeAllRecurring,
    handleUnsnoozeAll,
    handleMoveToSoon,
    handleConfirmChangeDateTask,
    handleConfirmMoveOccurrence,
    handleConfirmMoveSeries,
    handleConfirmLogDate,
    handleRemoveCompletionTimestamp,
    handleUpdateCompletionDate,
    handleConfirmSkipOccurrence,
    handleUnskipOccurrence,
    handleConfirmDelete,
    handleConsumeUndo,
  };
}
