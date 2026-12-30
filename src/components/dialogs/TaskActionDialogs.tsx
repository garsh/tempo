import { lazy, Suspense, type RefObject } from 'react';
import { getMinimumSnoozeDate } from '../../domain/windowProgress';
import type { PendingRecurringMove } from '../../hooks/useTaskActions';
import type { Task } from '../../types/task';
import { SnoozeChoiceMenu } from '../menu/SnoozeChoiceMenu';
import { ChangeDatePicker, type ChangeDatePickerHandle } from './ChangeDatePicker';
import { DeleteConfirmDialog } from './DeleteConfirmDialog';
import { SkipOccurrenceDialog } from './SkipOccurrenceDialog';

const LazyMoveRecurringDialog = lazy(() =>
  import('./MoveRecurringDialog').then((m) => ({ default: m.MoveRecurringDialog }))
);

interface TaskActionDialogsProps {
  todayDateStr: string;
  todayDate: Date;
  changeDatePickerRef: RefObject<ChangeDatePickerHandle | null>;
  logDatePickerRef: RefObject<ChangeDatePickerHandle | null>;
  snoozeTarget: { task: Task; anchorRect?: DOMRect } | null;
  setSnoozeTarget: (target: { task: Task; anchorRect?: DOMRect } | null) => void;
  pendingMove: PendingRecurringMove | null;
  setPendingMove: (move: PendingRecurringMove | null) => void;
  skipOccurrenceTask: Task | null;
  setSkipOccurrenceTask: (task: Task | null) => void;
  deleteConfirmTask: Task | null;
  setDeleteConfirmTask: (task: Task | null) => void;
  onConfirmChangeDateTask: (task: Task, newDueAt: string | null) => Promise<void> | void;
  onConfirmLogDate: (taskId: string, pickedDate: string | null) => Promise<void> | void;
  onConfirmSnooze: (taskId: string, snoozedUntil: string | null) => Promise<void> | void;
  onConfirmMoveOccurrence: (chosenToDate?: string) => Promise<void> | void;
  onConfirmMoveSeries: (chosenToDate?: string) => Promise<void> | void;
  onConfirmSkipOccurrence: (task: Task, dateToSkip: string) => Promise<void> | void;
  onConfirmDelete: (taskId: string) => Promise<void> | void;
  onStopRepeating: (task: Task) => Promise<void> | void;
}

export function TaskActionDialogs({
  todayDateStr,
  todayDate,
  changeDatePickerRef,
  logDatePickerRef,
  snoozeTarget,
  setSnoozeTarget,
  pendingMove,
  setPendingMove,
  skipOccurrenceTask,
  setSkipOccurrenceTask,
  deleteConfirmTask,
  setDeleteConfirmTask,
  onConfirmChangeDateTask,
  onConfirmLogDate,
  onConfirmSnooze,
  onConfirmMoveOccurrence,
  onConfirmMoveSeries,
  onConfirmSkipOccurrence,
  onConfirmDelete,
  onStopRepeating,
}: TaskActionDialogsProps) {
  return (
    <>
      <ChangeDatePicker
        ref={changeDatePickerRef}
        completedMaxDate={todayDateStr}
        onSaveTask={onConfirmChangeDateTask}
      />
      <ChangeDatePicker
        ref={logDatePickerRef}
        maxDate={todayDateStr}
        ariaLabel="Log completion date"
        testId="log-date-native-input"
        onSave={onConfirmLogDate}
      />
      <SnoozeChoiceMenu
        open={!!snoozeTarget}
        anchorRect={snoozeTarget?.anchorRect ?? null}
        todayStr={todayDateStr}
        minDate={getMinimumSnoozeDate(snoozeTarget?.task ?? null, todayDate)}
        currentSnoozedUntil={snoozeTarget?.task.snoozedUntil ?? null}
        onClose={() => setSnoozeTarget(null)}
        onSelectDate={(dateStr) => {
          if (snoozeTarget) void onConfirmSnooze(snoozeTarget.task.id, dateStr);
        }}
        onUnsnooze={() => {
          if (snoozeTarget) void onConfirmSnooze(snoozeTarget.task.id, null);
        }}
      />

      {pendingMove && (
        <Suspense fallback={null}>
          <LazyMoveRecurringDialog
            isOpen={true}
            task={pendingMove.rawTask}
            fromDate={pendingMove.fromDate}
            toDate={pendingMove.toDate}
            textChanged={pendingMove.textChanged}
            today={todayDate}
            onClose={() => setPendingMove(null)}
            onMoveOccurrence={onConfirmMoveOccurrence}
            onMoveSeries={onConfirmMoveSeries}
          />
        </Suspense>
      )}

      <SkipOccurrenceDialog
        isOpen={!!skipOccurrenceTask}
        task={skipOccurrenceTask}
        onClose={() => setSkipOccurrenceTask(null)}
        onConfirm={onConfirmSkipOccurrence}
      />

      <DeleteConfirmDialog
        isOpen={!!deleteConfirmTask}
        task={deleteConfirmTask}
        onClose={() => setDeleteConfirmTask(null)}
        onConfirm={onConfirmDelete}
        onStopRepeating={onStopRepeating}
      />
    </>
  );
}
