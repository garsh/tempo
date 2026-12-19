import type { Task } from '../types/task';
import { TaskCard } from './TaskCard';
import { ReorderableTaskList } from './ReorderableTaskList';
import { TaskGroupHeader } from './shell/TaskGroupHeader';
import { TaskColumnLayout } from './shell/TaskColumnLayout';

export interface TaskCardActionCallbacks {
  selectedTaskId?: string | null;
  onSelect: (task: Task) => void;
  onComplete: (id: string, dateStr?: string) => void;
  onUncomplete?: (id: string, dateStr?: string) => void;
  onEdit: (task: Task) => void;
  onDelete: (id: string) => void;
  onRequestChangeDate?: (task: Task, anchorRect?: DOMRect) => void;
  onRequestLogDate?: (task: Task, anchorRect?: DOMRect) => void;
  onRequestSnooze?: (task: Task, anchorRect?: DOMRect) => void;
  onRequestSkipOccurrence?: (task: Task) => void;
  onRequestDelete?: (task: Task) => void;
}

export interface PeriodicTasksSectionProps extends TaskCardActionCallbacks {
  periodicTasks: Task[];
  showDetails: boolean;
  collapsed: boolean;
  surfaceClassName?: string;
  onToggle: () => void;
}

export interface SoonTasksSectionProps extends TaskCardActionCallbacks {
  oneTimeTasks: Task[];
  showDetails: boolean;
  collapsed: boolean;
  surfaceClassName?: string;
  onToggle: () => void;
  onReorderOneTime: (orderedIds: string[]) => void;
  onDragActiveChange?: (active: boolean) => void;
}

export interface SoonViewProps extends TaskCardActionCallbacks {
  oneTimeTasks: Task[];
  showDetails: boolean;
  centered?: boolean;
  onReorderOneTime: (orderedIds: string[]) => void;
  onDragActiveChange?: (active: boolean) => void;
}

export interface TasksOffCalendarViewProps extends TaskCardActionCallbacks {
  overdueTasks: Task[];
  periodicTasks: Task[];
  oneTimeTasks: Task[];
  completedTasks: Task[];
  todayDateStr: string;
  showDetails: boolean;
  collapsedGroups: Record<string, boolean>;
  layoutMode?: 'stacked' | 'two-column';
  surfaceClassName?: string;
  onToggleGroup: (id: string) => void;
  onReorderOneTime: (orderedIds: string[]) => void;
  onDragActiveChange?: (active: boolean) => void;
}

function renderPeriodicTasks({
  periodicTasks,
  selectedTaskId = null,
  showDetails,
  onSelect,
  onComplete,
  onUncomplete,
  onEdit,
  onDelete,
  onRequestLogDate,
  onRequestSnooze,
  onRequestDelete,
}: Pick<
  PeriodicTasksSectionProps,
  | 'periodicTasks'
  | 'selectedTaskId'
  | 'showDetails'
  | 'onSelect'
  | 'onComplete'
  | 'onUncomplete'
  | 'onEdit'
  | 'onDelete'
  | 'onRequestLogDate'
  | 'onRequestSnooze'
  | 'onRequestDelete'
>) {
  return periodicTasks.map((t) => (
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
      onRequestLogDate={onRequestLogDate}
      onRequestSnooze={onRequestSnooze}
      onRequestDelete={onRequestDelete}
    />
  ));
}

function renderOneTimeTasks({
  oneTimeTasks,
  selectedTaskId = null,
  showDetails,
  onDragActiveChange,
  onReorderOneTime,
  onSelect,
  onComplete,
  onUncomplete,
  onEdit,
  onDelete,
  onRequestChangeDate,
  onRequestDelete,
}: Pick<
  SoonTasksSectionProps,
  | 'oneTimeTasks'
  | 'selectedTaskId'
  | 'showDetails'
  | 'onDragActiveChange'
  | 'onReorderOneTime'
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
      tasks={oneTimeTasks}
      enabled={true}
      onDragActiveChange={onDragActiveChange}
      onReorder={onReorderOneTime}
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

/** Collapsible Recurring (open due-window) section used inside the Tasks view. */
export function PeriodicTasksSection({
  periodicTasks,
  showDetails,
  collapsed,
  selectedTaskId = null,
  surfaceClassName,
  onToggle,
  onSelect,
  onComplete,
  onUncomplete,
  onEdit,
  onDelete,
  onRequestLogDate,
  onRequestSnooze,
  onRequestDelete,
}: PeriodicTasksSectionProps) {
  if (periodicTasks.length === 0) return null;
  return (
    <section aria-label="Recurring">
      <TaskGroupHeader
        label="Recurring"
        collapsed={collapsed}
        onToggle={onToggle}
        sticky={false}
        bgClassName={surfaceClassName}
      />
      {!collapsed &&
        renderPeriodicTasks({
          periodicTasks,
          selectedTaskId,
          showDetails,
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

/** Collapsible Soon (undated one-time) section used inside the Tasks view. */
export function SoonTasksSection({
  oneTimeTasks,
  showDetails,
  collapsed,
  selectedTaskId = null,
  surfaceClassName,
  onToggle,
  onReorderOneTime,
  onDragActiveChange,
  onSelect,
  onComplete,
  onUncomplete,
  onEdit,
  onDelete,
  onRequestChangeDate,
  onRequestDelete,
}: SoonTasksSectionProps) {
  if (oneTimeTasks.length === 0) return null;
  return (
    <section aria-label="Soon">
      <TaskGroupHeader
        label="Soon"
        collapsed={collapsed}
        onToggle={onToggle}
        sticky={false}
        bgClassName={surfaceClassName}
      />
      {!collapsed &&
        renderOneTimeTasks({
          oneTimeTasks,
          selectedTaskId,
          showDetails,
          onDragActiveChange,
          onReorderOneTime,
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
  oneTimeTasks,
  showDetails,
  centered = true,
  selectedTaskId = null,
  onReorderOneTime,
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
      {oneTimeTasks.length === 0 ? (
        <p className="text-sm text-muted px-4 py-12 text-center">No soon tasks</p>
      ) : (
        <div className={centered ? 'max-w-3xl mx-auto w-full' : undefined}>
          {renderOneTimeTasks({
            oneTimeTasks,
            selectedTaskId,
            showDetails,
            onDragActiveChange,
            onReorderOneTime,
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

/**
 * Tasks view layout when Calendar (showDated) is toggled OFF.
 * Displays enabled sections among Overdue, Recurring, Soon, and Completed (today).
 */
export function TasksOffCalendarView({
  overdueTasks,
  periodicTasks,
  oneTimeTasks,
  completedTasks,
  todayDateStr,
  showDetails,
  collapsedGroups,
  layoutMode = 'stacked',
  selectedTaskId = null,
  surfaceClassName,
  onToggleGroup,
  onReorderOneTime,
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
}: TasksOffCalendarViewProps) {
  const hasTimedSections =
    overdueTasks.length > 0 || periodicTasks.length > 0 || completedTasks.length > 0;
  const isEmpty = !hasTimedSections && oneTimeTasks.length === 0;
  const useTwoColumns = layoutMode === 'two-column' && hasTimedSections && oneTimeTasks.length > 0;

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

  const periodicSection = (
    <PeriodicTasksSection
      periodicTasks={periodicTasks}
      showDetails={showDetails}
      collapsed={!!collapsedGroups['cal-undated-periodic']}
      surfaceClassName={surfaceClassName}
      onToggle={() => onToggleGroup('cal-undated-periodic')}
      {...cardCallbacks}
    />
  );

  const soonSection = (
    <SoonTasksSection
      oneTimeTasks={oneTimeTasks}
      showDetails={showDetails}
      collapsed={!!collapsedGroups['cal-undated-onetime']}
      surfaceClassName={surfaceClassName}
      onToggle={() => onToggleGroup('cal-undated-onetime')}
      onReorderOneTime={onReorderOneTime}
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
            hasPrimaryContent={overdueTasks.length > 0 || periodicTasks.length > 0}
            completed={renderCompletedSection()}
          >
            {renderOverdueSection()}
            {periodicSection}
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
            overdueTasks.length > 0 || periodicTasks.length > 0 || oneTimeTasks.length > 0
          }
          completed={renderCompletedSection()}
        >
          {renderOverdueSection()}
          {periodicSection}
          {soonSection}
        </TaskColumnLayout>
      )}
    </div>
  );
}
