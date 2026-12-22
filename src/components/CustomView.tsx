import type { Task } from '../types/task';
import { RecurringTasksSection } from './RecurringTasksSection';
import { SoonTasksSection } from './soon/SoonView';
import { TaskColumnLayout } from './shell/TaskColumnLayout';
import { TaskGroupHeader } from './shell/TaskGroupHeader';
import type { TaskCardActionCallbacks } from './shell/taskCardActionCallbacks';
import { TaskCard } from './taskCard/TaskCard';

interface CustomOffCalendarViewProps extends TaskCardActionCallbacks {
  overdueTasks: Task[];
  recurringTasks: Task[];
  soonTasks: Task[];
  completedTasks: Task[];
  todayDateStr: string;
  showDetails: boolean;
  collapsedGroups: Record<string, boolean>;
  layoutMode?: 'stacked' | 'two-column';
  surfaceClassName?: string;
  onToggleGroup: (id: string) => void;
  onReorderSoon: (orderedIds: string[]) => void;
  onDragActiveChange?: (active: boolean) => void;
}

function renderDateAnchoredRows({
  tasks,
  selectedTaskId = null,
  showDetails,
  occurrenceDateStr,
  onSelect,
  onComplete,
  onUncomplete,
  onEdit,
  onDelete,
  onRequestChangeDate,
  onRequestLogDate,
  onRequestSnooze,
  onRequestSkipOccurrence,
  onRequestDelete,
}: TaskCardActionCallbacks & {
  tasks: Task[];
  showDetails: boolean;
  occurrenceDateStr?: string;
}) {
  return tasks.map((t) => (
    <TaskCard
      key={`${t.id}-${t.dueAt ?? ''}`}
      task={t}
      selected={selectedTaskId === t.id}
      showDetails={showDetails}
      occurrenceDateStr={occurrenceDateStr}
      onSelect={onSelect}
      onComplete={onComplete}
      onUncomplete={onUncomplete}
      onEdit={onEdit}
      onDelete={onDelete}
      onRequestChangeDate={onRequestChangeDate}
      onRequestLogDate={onRequestLogDate}
      onRequestSnooze={onRequestSnooze}
      onRequestSkipOccurrence={onRequestSkipOccurrence}
      onRequestDelete={onRequestDelete}
    />
  ));
}

/**
 * Custom view layout when Calendar (showDated) is toggled OFF.
 * Displays enabled sections among Overdue, Recurring, Soon, and Completed (today).
 */
export function CustomOffCalendarView({
  overdueTasks,
  recurringTasks,
  soonTasks,
  completedTasks,
  todayDateStr,
  showDetails,
  collapsedGroups,
  layoutMode = 'stacked',
  selectedTaskId = null,
  surfaceClassName,
  onToggleGroup,
  onReorderSoon,
  onDragActiveChange,
  onSelect,
  onComplete,
  onUncomplete,
  onEdit,
  onDelete,
  onRequestChangeDate,
  onRequestLogDate,
  onRequestSnooze,
  onRequestSkipOccurrence,
  onRequestDelete,
}: CustomOffCalendarViewProps) {
  const hasTimedSections =
    overdueTasks.length > 0 || recurringTasks.length > 0 || completedTasks.length > 0;
  const isEmpty = !hasTimedSections && soonTasks.length === 0;
  const useTwoColumns = layoutMode === 'two-column' && hasTimedSections && soonTasks.length > 0;

  const cardCallbacks: TaskCardActionCallbacks = {
    selectedTaskId,
    onSelect,
    onComplete,
    onUncomplete,
    onEdit,
    onDelete,
    onRequestChangeDate,
    onRequestLogDate,
    onRequestSnooze,
    onRequestSkipOccurrence,
    onRequestDelete,
  };

  const renderOverdueSection = () =>
    overdueTasks.length > 0 ? (
      <section aria-label="Overdue">
        <TaskGroupHeader
          label="Overdue"
          count={overdueTasks.length}
          tone="overdue"
          collapsed={!!collapsedGroups['cal-overdue']}
          onToggle={() => onToggleGroup('cal-overdue')}
          sticky={false}
          bgClassName={surfaceClassName}
        />
        {!collapsedGroups['cal-overdue'] &&
          renderDateAnchoredRows({
            tasks: overdueTasks,
            showDetails,
            ...cardCallbacks,
          })}
      </section>
    ) : null;

  const renderCompletedSection = () =>
    completedTasks.length > 0 ? (
      <section aria-label="Completed">
        <TaskGroupHeader
          label="Completed"
          count={completedTasks.length}
          collapsed={!!collapsedGroups['cal-completed']}
          onToggle={() => onToggleGroup('cal-completed')}
          sticky={false}
          bgClassName={surfaceClassName}
        />
        {!collapsedGroups['cal-completed'] &&
          renderDateAnchoredRows({
            tasks: completedTasks,
            showDetails,
            occurrenceDateStr: todayDateStr,
            ...cardCallbacks,
          })}
      </section>
    ) : null;

  const recurringSection = (
    <RecurringTasksSection
      recurringTasks={recurringTasks}
      showDetails={showDetails}
      collapsed={!!collapsedGroups['cal-undated-periodic']}
      surfaceClassName={surfaceClassName}
      onToggle={() => onToggleGroup('cal-undated-periodic')}
      {...cardCallbacks}
    />
  );

  const soonSection = (
    <SoonTasksSection
      soonTasks={soonTasks}
      showDetails={showDetails}
      collapsed={!!collapsedGroups['cal-undated-onetime']}
      surfaceClassName={surfaceClassName}
      onToggle={() => onToggleGroup('cal-undated-onetime')}
      onReorderSoon={onReorderSoon}
      onDragActiveChange={onDragActiveChange}
      {...cardCallbacks}
    />
  );

  if (useTwoColumns) {
    return (
      <div
        className="flex-1 min-h-0 overflow-hidden grid grid-rows-[minmax(0,1fr)] grid-cols-2 divide-x divide-line max-w-6xl mx-auto w-full"
        data-testid="tasks-off-calendar-view"
        data-layout="two-column"
      >
        <div
          data-task-scroll-container="true"
          className="min-h-0 overflow-y-auto overscroll-y-contain scroll-stable px-3 sm:px-4 pt-2 pb-20"
        >
          <TaskColumnLayout
            hasPrimaryContent={overdueTasks.length > 0 || recurringTasks.length > 0}
            completed={renderCompletedSection()}
          >
            {renderOverdueSection()}
            {recurringSection}
          </TaskColumnLayout>
        </div>

        <div
          data-task-scroll-container="true"
          className="min-h-0 overflow-y-auto overscroll-y-contain scroll-stable px-3 sm:px-4 pt-2 pb-20"
        >
          {soonSection}
        </div>
      </div>
    );
  }

  return (
    <div
      data-task-scroll-container="true"
      className="flex-1 overflow-y-auto overscroll-y-contain scroll-stable min-h-0 px-3 sm:px-4 pt-2 pb-20"
      data-testid="tasks-off-calendar-view"
      data-layout="stacked"
    >
      {isEmpty ? (
        <p className="text-sm text-muted px-4 py-12 text-center">No tasks due</p>
      ) : (
        <TaskColumnLayout
          className={layoutMode === 'two-column' ? 'max-w-3xl mx-auto w-full' : undefined}
          hasPrimaryContent={
            overdueTasks.length > 0 || recurringTasks.length > 0 || soonTasks.length > 0
          }
          completed={renderCompletedSection()}
        >
          {renderOverdueSection()}
          {recurringSection}
          {soonSection}
        </TaskColumnLayout>
      )}
    </div>
  );
}
