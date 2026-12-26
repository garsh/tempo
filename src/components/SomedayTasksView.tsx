import type { ReactNode } from 'react';
import { DawnIcon } from './ui/DawnIcon';
import { ViewPageHeader } from './shell/ViewPageHeader';
import type { Task } from '../types/task';
import { ReorderableTaskList } from './ReorderableTaskList';
import { TaskCard } from './taskCard/TaskCard';
interface SomedayTasksViewProps {
  tasks: Task[];
  showDetails: boolean;
  embedded?: boolean;
  headerLeft?: ReactNode;
  headerRight?: ReactNode;
  selectedTaskId?: string | null;
  onClose?: () => void;
  onReorder: (orderedIds: string[]) => void;
  onDragActiveChange?: (active: boolean) => void;
  onComplete: (id: string, dateStr?: string) => void;
  onUncomplete?: (id: string, dateStr?: string) => void;
  onEdit: (task: Task) => void;
  onDelete: (id: string) => void;
  onMoveToSoon?: (task: Task) => void;
  onRequestChangeDate?: (task: Task, anchorRect?: DOMRect) => void;
  onRequestDelete?: (task: Task) => void;
}

/**
 * Top-level Someday management view for far-future and uncommitted tasks.
 * Supports manual drag-and-drop reordering and quick promotion to Soon or Calendar.
 */
export function SomedayTasksView({
  tasks,
  showDetails,
  embedded = false,
  headerLeft,
  headerRight,
  selectedTaskId = null,
  onClose,
  onReorder,
  onDragActiveChange,
  onComplete,
  onUncomplete,
  onEdit,
  onDelete,
  onMoveToSoon,
  onRequestChangeDate,
  onRequestDelete,
}: SomedayTasksViewProps) {
  return (
    <>
      <ViewPageHeader
        title="Someday"
        headerLeft={headerLeft}
        embedded={embedded}
        onClose={onClose}
        trailing={headerRight}
      />

      <div className="flex-1 flex min-h-0 relative">
        <main className="flex-1 min-w-0 flex flex-col min-h-0 bg-canvas desktop:bg-surface">
          <div
            data-task-scroll-container="true"
            className="flex-1 overflow-y-auto overscroll-y-contain scroll-stable min-h-0 px-3 sm:px-5 pt-2 pb-20"
          >
            <div className="max-w-3xl mx-auto w-full" data-testid="someday-view">
              {tasks.length === 0 ? (
                <div className="px-4 py-12 text-center flex flex-col items-center gap-2.5">
                  <DawnIcon className="w-7 h-7 text-muted/70" strokeWidth={1.75} aria-hidden="true" />
                  <p className="text-sm text-muted max-w-sm">
                    No someday tasks yet — park far-off plans or ideas here until you&apos;re ready to commit.
                  </p>
                </div>
              ) : (
                <ReorderableTaskList
                  tasks={tasks}
                  enabled={tasks.length > 1}
                  onDragActiveChange={onDragActiveChange}
                  onReorder={onReorder}
                  renderRow={(t, dragProps) => (
                    <TaskCard
                      key={t.id}
                      task={t}
                      selected={selectedTaskId === t.id}
                      showDetails={showDetails}
                      onSelect={onEdit}
                      onComplete={onComplete}
                      onUncomplete={onUncomplete}
                      onEdit={onEdit}
                      onDelete={onDelete}
                      onMoveToSoon={onMoveToSoon}
                      onRequestChangeDate={onRequestChangeDate}
                      onRequestDelete={onRequestDelete}
                      {...dragProps}
                    />
                  )}
                />
              )}
            </div>
          </div>
        </main>
      </div>
    </>
  );
}
