import type { Task } from '../types/task';
import { TaskGroupHeader } from './shell/TaskGroupHeader';
import type { TaskCardActionCallbacks } from './shell/taskCardActionCallbacks';
import { TaskCard } from './taskCard/TaskCard';

interface RecurringTasksSectionProps extends TaskCardActionCallbacks {
  recurringTasks: Task[];
  showDetails: boolean;
  collapsed: boolean;
  surfaceClassName?: string;
  subtitlesById?: ReadonlyMap<string, string>;
  previewDateStr?: string;
  onToggle: () => void;
}

function renderRecurringTasks({
  recurringTasks,
  selectedTaskId = null,
  showDetails,
  subtitlesById,
  previewDateStr,
  onSelect,
  onComplete,
  onUncomplete,
  onEdit,
  onDelete,
  onRequestLogDate,
  onRequestSnooze,
  onRequestDelete,
}: Pick<
  RecurringTasksSectionProps,
  | 'recurringTasks'
  | 'selectedTaskId'
  | 'showDetails'
  | 'subtitlesById'
  | 'previewDateStr'
  | 'onSelect'
  | 'onComplete'
  | 'onUncomplete'
  | 'onEdit'
  | 'onDelete'
  | 'onRequestLogDate'
  | 'onRequestSnooze'
  | 'onRequestDelete'
>) {
  return recurringTasks.map((t) => (
    <TaskCard
      key={t.id}
      task={t}
      selected={selectedTaskId === t.id}
      showDetails={showDetails}
      subtitle={subtitlesById?.get(t.id)}
      previewDateStr={previewDateStr}
      onSelect={onSelect}
      onComplete={onComplete}
      onUncomplete={onUncomplete}
      onEdit={onEdit}
      onDelete={onDelete}
      onRequestLogDate={onRequestLogDate}
      onRequestSnooze={onRequestSnooze}
      onRequestDelete={onRequestDelete}
    />
  ));
}

/** Collapsible Recurring (open due-window) section used inside the Custom view. */
export function RecurringTasksSection({
  recurringTasks,
  showDetails,
  collapsed,
  selectedTaskId = null,
  surfaceClassName,
  subtitlesById,
  previewDateStr,
  onToggle,
  onSelect,
  onComplete,
  onUncomplete,
  onEdit,
  onDelete,
  onRequestLogDate,
  onRequestSnooze,
  onRequestDelete,
}: RecurringTasksSectionProps) {
  if (recurringTasks.length === 0) return null;
  return (
    <section aria-label="Recurring">
      <TaskGroupHeader
        label="Recurring"
        count={recurringTasks.length}
        collapsed={collapsed}
        onToggle={onToggle}
        sticky={false}
        bgClassName={surfaceClassName}
      />
      {!collapsed &&
        renderRecurringTasks({
          recurringTasks,
          selectedTaskId,
          showDetails,
          subtitlesById,
          previewDateStr,
          onSelect,
          onComplete,
          onUncomplete,
          onEdit,
          onDelete,
          onRequestLogDate,
          onRequestSnooze,
          onRequestDelete,
        })}
    </section>
  );
}
