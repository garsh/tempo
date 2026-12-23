import { useCallback, useState } from 'react';
import { db } from '../db/schema';
import { completeTask, uncompleteTask, undoCompleteSoonTask } from '../db/taskCompletion';
import { moveRecurringOccurrenceOnly, moveRecurringSeries } from '../db/taskMoveRecurring';
import { reorderTasks } from '../db/taskReorder';
import { saveTask, setTaskEndOnDate, softDeleteTask, stopRecurringTask } from '../db/taskSave';
import { restoreTaskSnapshot } from '../db/taskSnapshot';
import { getDueDatePart } from '../domain/dateUtils';
import { recurrenceCadenceEqual, type RecurringMoveScope } from '../domain/moveRecurring';
import { isFixedRecurring, isSomedayTask, isSoonTask, isWindowPeriodic } from '../domain/taskPredicates';
import { getWindowProgress } from '../domain/windowProgress';
import type { ActiveMainView } from '../components/calendar/calendarStorage';
import type { NewTaskPosition } from '../prefs/prefs';
import type { Task, TaskInput } from '../types/task';
import { isWindowProgressOverdue } from './useDerivedTasks';
import { useLatest } from './useLatest';
import type { PendingRecurringMove } from './useTaskScheduleActions';
import type { PendingUndo, ShowUndoMeta } from './useUndoToast';

interface UseTaskCoreActionsParams {
  activeTasksRef: React.MutableRefObject<Task[]>;
  editingTask: Task | null;
  setEditingTask: (task: Task | null) => void;
  setIsTaskModalOpen: (open: boolean) => void;
  closeTaskEditor: () => void;
  calSelectedDate: string | null;
  todayKey: string;
  todayKeyRef: React.MutableRefObject<string>;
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
  setPendingMove: React.Dispatch<React.SetStateAction<PendingRecurringMove | null>>;
}

export function useTaskCoreActions({
  activeTasksRef,
  editingTask,
  setEditingTask,
  setIsTaskModalOpen,
  closeTaskEditor,
  calSelectedDate,
  todayKey,
  todayKeyRef,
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
  setPendingMove,
}: UseTaskCoreActionsParams) {
  const [deleteConfirmTask, setDeleteConfirmTask] = useState<Task | null>(null);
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
    let savePayload = taskData;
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
        toDate
      ) {
        if (fromDate === toDate) {
          savePayload = { ...taskData, dueAt: existing.dueAt ?? null };
        } else {
          const cadenceChanged = !recurrenceCadenceEqual(existing.recurrence, taskData.recurrence);
          if (!cadenceChanged) {
            const endPatch = {
              ...(taskData.recurrence.endOnDate !== existing.recurrence?.endOnDate
                ? { endOnDate: taskData.recurrence.endOnDate ?? null }
                : {}),
              ...(taskData.recurrence.endAfterCount !== existing.recurrence?.endAfterCount
                ? { endAfterCount: taskData.recurrence.endAfterCount ?? null }
                : {}),
            };
            if (options?.recurringMoveScope === 'occurrence') {
              const res = await moveRecurringOccurrenceOnly({
                id: existing.id,
                fromDate,
                toDate,
                title: taskData.title,
                notes: taskData.notes,
                ...endPatch,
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
                ...endPatch,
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
              ...endPatch,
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
    }

    const saved = await saveTask(savePayload, { newTaskPosition });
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

  return {
    deleteConfirmTask,
    setDeleteConfirmTask,
    handleComplete,
    handleUncomplete,
    handleEdit,
    handleDelete,
    handleReorder,
    handleCalendarDayReorder,
    handleStopRepeating,
    handleSave,
    handleMoveToSoon,
    handleConfirmDelete,
    handleConsumeUndo,
  };
}
