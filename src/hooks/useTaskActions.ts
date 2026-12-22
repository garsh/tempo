import { useMemo } from 'react';
import type { TaskCardActionCallbacks } from '../components/shell/taskCardActionCallbacks';
import type { ActiveMainView } from '../components/calendar/calendarStorage';
import type { NewTaskPosition } from '../prefs/prefs';
import type { Task } from '../types/task';
import { useLatest } from './useLatest';
import { useTaskCoreActions } from './useTaskCoreActions';
import { useTaskScheduleActions, type PendingRecurringMove } from './useTaskScheduleActions';
import type { PendingUndo, ShowUndoMeta } from './useUndoToast';

export type { PendingRecurringMove };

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
  const activeTasksRef = useLatest(activeTasks);
  const todayKeyRef = useLatest(todayKey);

  const schedule = useTaskScheduleActions({
    activeTasks,
    activeTasksRef,
    todayKeyRef,
    newTaskPosition,
    setEditingTask,
    setIsTaskModalOpen,
    scheduleSync,
    showUndoToast,
    showInfoToast,
  });

  const core = useTaskCoreActions({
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
    setPendingMove: schedule.setPendingMove,
  });

  const taskCardActions = useMemo(
    () => ({
      selectedTaskId,
      onSelect: core.handleEdit,
      onComplete: core.handleComplete,
      onUncomplete: core.handleUncomplete,
      onEdit: core.handleEdit,
      onDelete: core.handleDelete,
      onRequestChangeDate: schedule.handleRequestChangeDate,
      onRequestLogDate: schedule.handleRequestLogDate,
      onRequestSnooze: schedule.handleRequestSnooze,
      onRequestSkipOccurrence: schedule.setSkipOccurrenceTask,
      onRequestDelete: core.setDeleteConfirmTask,
    }),
    [
      selectedTaskId,
      core.handleEdit,
      core.handleComplete,
      core.handleUncomplete,
      core.handleDelete,
      core.setDeleteConfirmTask,
      schedule.handleRequestChangeDate,
      schedule.handleRequestLogDate,
      schedule.handleRequestSnooze,
      schedule.setSkipOccurrenceTask,
    ]
  ) satisfies TaskCardActionCallbacks;

  return {
    changeDatePickerRef: schedule.changeDatePickerRef,
    logDatePickerRef: schedule.logDatePickerRef,
    snoozeTarget: schedule.snoozeTarget,
    setSnoozeTarget: schedule.setSnoozeTarget,
    skipOccurrenceTask: schedule.skipOccurrenceTask,
    setSkipOccurrenceTask: schedule.setSkipOccurrenceTask,
    deleteConfirmTask: core.deleteConfirmTask,
    setDeleteConfirmTask: core.setDeleteConfirmTask,
    pendingMove: schedule.pendingMove,
    setPendingMove: schedule.setPendingMove,
    taskCardActions,
    handleReorder: core.handleReorder,
    handleCalendarDayReorder: core.handleCalendarDayReorder,
    handleStopRepeating: core.handleStopRepeating,
    handleSave: core.handleSave,
    handleConfirmSnooze: schedule.handleConfirmSnooze,
    handleSnoozeAllRecurring: schedule.handleSnoozeAllRecurring,
    handleUnsnoozeAll: schedule.handleUnsnoozeAll,
    handleMoveToSoon: core.handleMoveToSoon,
    handleConfirmChangeDateTask: schedule.handleConfirmChangeDateTask,
    handleConfirmMoveOccurrence: schedule.handleConfirmMoveOccurrence,
    handleConfirmMoveSeries: schedule.handleConfirmMoveSeries,
    handleConfirmLogDate: schedule.handleConfirmLogDate,
    handleRemoveCompletionTimestamp: schedule.handleRemoveCompletionTimestamp,
    handleUpdateCompletionDate: schedule.handleUpdateCompletionDate,
    handleConfirmSkipOccurrence: schedule.handleConfirmSkipOccurrence,
    handleUnskipOccurrence: schedule.handleUnskipOccurrence,
    handleConfirmDelete: core.handleConfirmDelete,
    handleConsumeUndo: core.handleConsumeUndo,
  };
}
