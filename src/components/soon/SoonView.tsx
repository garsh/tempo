import type { Task } from '../../types/task';
import { ReorderableTaskList } from '../ReorderableTaskList';
import { TaskGroupHeader } from '../shell/TaskGroupHeader';
import type { TaskCardActionCallbacks } from '../shell/taskCardActionCallbacks';
import { TaskCard } from '../taskCard/TaskCard';

interface SoonTasksSectionProps extends TaskCardActionCallbacks {
  soonTasks: Task[];
  showDetails: boolean;
  collapsed: boolean;
  surfaceClassName?: string;
  onToggle: () => void;
  onReorderSoon: (orderedIds: string[]) => void;
  onDragActiveChange?: (active: boolean) => void;
}

interface SoonViewProps extends TaskCardActionCallbacks {
  soonTasks: Task[];
  showDetails: boolean;
  centered?: boolean;
  onReorderSoon: (orderedIds: string[]) => void;
  onDragActiveChange?: (active: boolean) => void;
}

function renderSoonTasks({
  soonTasks,
  selectedTaskId = null,
  showDetails,
  onDragActiveChange,
  onReorderSoon,
  onSelect,
  onComplete,
  onUncomplete,
  onEdit,
  onDelete,
  onRequestChangeDate,
  onRequestDelete,
}: Pick<
  SoonTasksSectionProps,
  | 'soonTasks'
  | 'selectedTaskId'
  | 'showDetails'
  | 'onDragActiveChange'
  | 'onReorderSoon'
  | 'onSelect'
  | 'onComplete'
  | 'onUncomplete'
  | 'onEdit'
  | 'onDelete'
  | 'onRequestChangeDate'
  | 'onRequestDelete'
>) {
  return (
    <ReorderableTaskList
      tasks={soonTasks}
      enabled={true}
      onDragActiveChange={onDragActiveChange}
      onReorder={onReorderSoon}
      renderRow={(t, dragProps) => (
        <TaskCard
          key={t.id}
          task={t}
          selected={selectedTaskId === t.id}
          showDetails={showDetails}
          onSelect={onSelect}
          onComplete={onComplete}
          onUncomplete={onUncomplete}
          onEdit={onEdit}
          onDelete={onDelete}
          onRequestChangeDate={onRequestChangeDate}
          onRequestDelete={onRequestDelete}
          {...dragProps}
        />
      )}
    />
  );
}

/** Collapsible Soon (undated one-time) section used inside the Custom view. */
export function SoonTasksSection({
  soonTasks,
  showDetails,
  collapsed,
  selectedTaskId = null,
  surfaceClassName,
  onToggle,
  onReorderSoon,
  onDragActiveChange,
  onSelect,
  onComplete,
  onUncomplete,
  onEdit,
  onDelete,
  onRequestChangeDate,
  onRequestDelete,
}: SoonTasksSectionProps) {
  if (soonTasks.length === 0) return null;
  return (
    <section aria-label="Soon">
      <TaskGroupHeader
        label="Soon"
        count={soonTasks.length}
        collapsed={collapsed}
        onToggle={onToggle}
        sticky={false}
        bgClassName={surfaceClassName}
      />
      {!collapsed &&
        renderSoonTasks({
          soonTasks,
          selectedTaskId,
          showDetails,
          onDragActiveChange,
          onReorderSoon,
          onSelect,
          onComplete,
          onUncomplete,
          onEdit,
          onDelete,
          onRequestChangeDate,
          onRequestDelete,
        })}
    </section>
  );
}

/**
 * Pure Soon list: flat, drag-reorderable undated one-time tasks with no section sub-headers.
 */
export function SoonView({
  soonTasks,
  showDetails,
  centered = true,
  selectedTaskId = null,
  onReorderSoon,
  onDragActiveChange,
  onSelect,
  onComplete,
  onUncomplete,
  onEdit,
  onDelete,
  onRequestChangeDate,
  onRequestDelete,
}: SoonViewProps) {
  return (
    <div
      data-task-scroll-container="true"
      className="flex-1 overflow-y-auto overscroll-y-contain scroll-stable min-h-0 px-3 sm:px-5 pt-2 pb-20"
      data-testid="soon-view"
    >
      {soonTasks.length === 0 ? (
        <p className="text-sm text-muted px-4 py-12 text-center">No soon tasks</p>
      ) : (
        <div className={centered ? 'max-w-3xl mx-auto w-full' : undefined}>
          {renderSoonTasks({
            soonTasks,
            selectedTaskId,
            showDetails,
            onDragActiveChange,
            onReorderSoon,
            onSelect,
            onComplete,
            onUncomplete,
            onEdit,
            onDelete,
            onRequestChangeDate,
            onRequestDelete,
          })}
        </div>
      )}
    </div>
  );
}
