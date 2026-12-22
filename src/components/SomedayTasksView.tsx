import type { ReactNode } from 'react';
import { ArrowLeft } from 'lucide-react';
import { DawnIcon } from './ui/DawnIcon';
import type { Task } from '../types/task';
import { ReorderableTaskList } from './ReorderableTaskList';
import { TaskCard } from './taskCard/TaskCard';
export interface SomedayTasksViewProps {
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
      <header className="shrink-0 flex items-center justify-between gap-2 h-14 sm:h-16 compact-landscape:h-12 desktop:h-14 px-2.5 sm:px-5 bg-canvas desktop:bg-surface border-b border-line text-ink z-20">
        <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
          {headerLeft ??
            (!embedded && onClose ? (
              <button
                type="button"
                onClick={onClose}
                aria-label="Back"
                title="Back"
                className="shrink-0 w-9 h-9 sm:w-10 sm:h-10 compact-landscape:w-8 compact-landscape:h-8 flex items-center justify-center rounded-lg text-secondary hover:text-ink hover:bg-sidebar transition-colors cursor-pointer"
              >
                <ArrowLeft className="w-5 h-5" strokeWidth={2} />
              </button>
            ) : null)}
          <h1 className="text-[20px] sm:text-[22px] compact-landscape:text-[18px] desktop:text-[18px] font-bold tracking-tight text-ink truncate">
            Someday
          </h1>
        </div>

        {headerRight && <div className="shrink-0 flex items-center gap-1 sm:gap-2 min-w-0">{headerRight}</div>}
      </header>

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
