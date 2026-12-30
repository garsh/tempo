import { lazy, Suspense, type MouseEvent, type RefObject } from 'react';
import { MoreVertical } from 'lucide-react';
import type { ActiveMainView } from '../calendar/calendarStorage';
import { CalendarWorkspace } from '../calendar/CalendarWorkspace';
import { CustomOffCalendarView } from '../CustomView';
import { SoonView } from '../soon/SoonView';
import type { useCalendarPullGesture } from '../../hooks/useCalendarPullGesture';
import type { useCalendarState } from '../../hooks/useCalendarState';
import type { useDerivedTasks } from '../../hooks/useDerivedTasks';
import type { useLayoutMode } from '../../hooks/useLayoutMode';
import type { useTaskActions } from '../../hooks/useTaskActions';
import type { NavSyncAttention } from './navAttention';
import { NavMenuButton } from './NavigationDrawer';

const LazyRecurringTasksView = lazy(() =>
  import('../RecurringTasksView').then((m) => ({ default: m.RecurringTasksView }))
);
const LazyTaskSearchView = lazy(() =>
  import('../search/TaskSearchView').then((m) => ({ default: m.TaskSearchView }))
);
const LazySomedayTasksView = lazy(() =>
  import('../SomedayTasksView').then((m) => ({ default: m.SomedayTasksView }))
);

type LayoutState = ReturnType<typeof useLayoutMode>;
type TaskActionsState = ReturnType<typeof useTaskActions>;
type CalendarState = ReturnType<typeof useCalendarState>;
type DerivedTaskLists = ReturnType<typeof useDerivedTasks>;
type AreaPointerProps = ReturnType<typeof useCalendarPullGesture>['areaPointerProps'];

interface AppMainContentProps {
  layout: LayoutState;
  activeView: ActiveMainView;
  isSearchOpen: boolean;
  searchQuery: string;
  onSearchQueryChange: (query: string) => void;
  onCloseSearch: (restoreFocus?: boolean) => void;
  onJumpToDate: (dateStr: string, expandCompleted: boolean) => void;
  isThreePaneDashboard: boolean;
  isSpaciousDesktopCalendar: boolean;
  calendarRowHeight: number | undefined;
  todayKey: string;
  todayDate: Date;
  showDetails: boolean;
  showDated: boolean;
  selectedTaskId: string | null;
  isNavDrawerOpen: boolean;
  onOpenNavDrawer: () => void;
  syncAttention: NavSyncAttention;
  isOverflowOpen: boolean;
  onOpenOverflow: (e: MouseEvent<HTMLButtonElement>) => void;
  navMenuButtonRef: RefObject<HTMLButtonElement | null>;
  moreButtonRef: RefObject<HTMLButtonElement | null>;
  searchInputRef: RefObject<HTMLInputElement | null>;
  calAreaRef: RefObject<HTMLDivElement | null>;
  areaPointerProps: AreaPointerProps;
  calendar: CalendarState;
  lists: DerivedTaskLists;
  actions: TaskActionsState;
  handleDragActiveChange: (active: boolean) => void;
}

/** Switches between Search, Soon, Custom (off-calendar), Someday, Recurring, and Calendar workspaces. */
export function AppMainContent({
  layout,
  activeView,
  isSearchOpen,
  searchQuery,
  onSearchQueryChange,
  onCloseSearch,
  onJumpToDate,
  isThreePaneDashboard,
  isSpaciousDesktopCalendar,
  calendarRowHeight,
  todayKey,
  todayDate,
  showDetails,
  showDated,
  selectedTaskId,
  isNavDrawerOpen,
  onOpenNavDrawer,
  syncAttention,
  isOverflowOpen,
  onOpenOverflow,
  navMenuButtonRef,
  moreButtonRef,
  searchInputRef,
  calAreaRef,
  areaPointerProps,
  calendar,
  lists,
  actions,
  handleDragActiveChange,
}: AppMainContentProps) {
  const { collapsedGroups, toggleGroup } = calendar;
  const {
    activeTasks,
    customOverdueTasks,
    customRecurringTasks,
    customSoonTasks,
    customCompletedTasks,
    soonTasks,
    somedayTasks,
  } = lists;
  const renderNavMenuButton = () => (
    <NavMenuButton
      buttonRef={navMenuButtonRef}
      onClick={onOpenNavDrawer}
      expanded={isNavDrawerOpen}
      syncAttention={syncAttention}
    />
  );

  const renderOverflowButton = (variant: 'desktop' | 'mobile') => (
    <button
      ref={moreButtonRef}
      type="button"
      className={`${
        variant === 'desktop'
          ? 'shrink-0 w-8 h-8'
          : 'w-9 h-9 sm:w-10 sm:h-10 compact-landscape:w-8 compact-landscape:h-8'
      } flex items-center justify-center text-ink hover:bg-sidebar rounded-lg transition-colors cursor-pointer`}
      onClick={onOpenOverflow}
      title="More options"
      aria-label="More options"
      aria-haspopup="menu"
      aria-expanded={isOverflowOpen}
    >
      <MoreVertical
        className={`${variant === 'desktop' ? 'w-4 h-4' : 'w-5 h-5'} text-secondary`}
        strokeWidth={2}
      />
    </button>
  );

  const renderSimpleViewHeader = (title: string) =>
    !layout.isDesktop ? (
      <header className="shrink-0 flex items-center justify-between gap-1 sm:gap-2 h-14 sm:h-16 compact-landscape:h-12 px-2.5 sm:px-5 bg-canvas border-b border-line text-ink z-20">
        <div className="flex items-center gap-1 sm:gap-2 min-w-0">
          {renderNavMenuButton()}
          <h1 className="px-1 text-[20px] sm:text-[22px] compact-landscape:text-[18px] font-bold tracking-tight text-ink">
            {title}
          </h1>
        </div>
        <div className="shrink-0 flex items-center gap-0.5 sm:gap-1">
          {renderOverflowButton('mobile')}
        </div>
      </header>
    ) : (
      <header className="shrink-0 h-14 px-5 border-b border-line bg-surface flex items-center justify-between gap-2 z-20">
        <h1 className="text-[18px] font-bold tracking-tight text-ink">{title}</h1>
        {renderOverflowButton('desktop')}
      </header>
    );

  const renderPureSoonList = (centered: boolean) => (
    <SoonView
      soonTasks={soonTasks}
      showDetails={showDetails}
      centered={centered}
      onDragActiveChange={handleDragActiveChange}
      onReorderSoon={actions.handleReorder}
      {...actions.taskCardActions}
    />
  );

  if (isSearchOpen) {
    return (
      <Suspense fallback={null}>
        <LazyTaskSearchView
          tasks={activeTasks}
          query={searchQuery}
          onQueryChange={onSearchQueryChange}
          onClose={() => onCloseSearch(true)}
          showDetails={showDetails}
          embedded={layout.isDesktop}
          selectedTaskId={selectedTaskId}
          onJumpToDate={onJumpToDate}
          onComplete={actions.taskCardActions.onComplete}
          onUncomplete={actions.taskCardActions.onUncomplete}
          onEdit={actions.taskCardActions.onEdit}
          onDelete={actions.taskCardActions.onDelete}
          onMoveToSoon={actions.handleMoveToSoon}
          onRequestChangeDate={actions.taskCardActions.onRequestChangeDate}
          onRequestLogDate={actions.taskCardActions.onRequestLogDate}
          onRequestSnooze={actions.taskCardActions.onRequestSnooze}
          onRequestSkipOccurrence={actions.taskCardActions.onRequestSkipOccurrence}
          onRequestDelete={actions.taskCardActions.onRequestDelete}
          inputRef={searchInputRef}
        />
      </Suspense>
    );
  }

  if (activeView === 'soon') {
    return (
      <>
        {renderSimpleViewHeader('Soon')}
        <div className="flex-1 flex min-h-0 relative">
          <main className="flex-1 min-w-0 flex flex-col min-h-0 bg-canvas desktop:bg-surface">
            {renderPureSoonList(true)}
          </main>
        </div>
      </>
    );
  }

  if (activeView === 'custom' && !showDated) {
    return (
      <>
        {renderSimpleViewHeader('Custom')}
        <div className="flex-1 flex min-h-0 relative">
          <main className="flex-1 min-w-0 flex flex-col min-h-0 bg-canvas desktop:bg-surface">
            <CustomOffCalendarView
              overdueTasks={customOverdueTasks}
              recurringTasks={customRecurringTasks}
              soonTasks={customSoonTasks}
              completedTasks={customCompletedTasks}
              todayDateStr={todayKey}
              showDetails={showDetails}
              collapsedGroups={collapsedGroups}
              layoutMode={layout.isSplit ? 'two-column' : 'stacked'}
              onToggleGroup={toggleGroup}
              onDragActiveChange={handleDragActiveChange}
              onReorderSoon={actions.handleReorder}
              {...actions.taskCardActions}
            />
          </main>
        </div>
      </>
    );
  }

  if (activeView === 'someday') {
    return (
      <Suspense fallback={null}>
        <LazySomedayTasksView
          tasks={somedayTasks}
          showDetails={showDetails}
          embedded={layout.isDesktop}
          headerLeft={!layout.isDesktop ? renderNavMenuButton() : undefined}
          headerRight={renderOverflowButton(layout.isDesktop ? 'desktop' : 'mobile')}
          selectedTaskId={selectedTaskId}
          onReorder={actions.handleReorder}
          onDragActiveChange={handleDragActiveChange}
          onComplete={actions.taskCardActions.onComplete}
          onUncomplete={actions.taskCardActions.onUncomplete}
          onEdit={actions.taskCardActions.onEdit}
          onDelete={actions.taskCardActions.onDelete}
          onMoveToSoon={actions.handleMoveToSoon}
          onRequestChangeDate={actions.taskCardActions.onRequestChangeDate}
          onRequestDelete={actions.taskCardActions.onRequestDelete}
        />
      </Suspense>
    );
  }

  if (activeView === 'recurring') {
    return (
      <Suspense fallback={null}>
        <LazyRecurringTasksView
          tasks={activeTasks}
          showDetails={showDetails}
          embedded={layout.isDesktop}
          compactHeader={!layout.isSplit}
          headerLeft={!layout.isDesktop ? renderNavMenuButton() : undefined}
          headerRight={renderOverflowButton(layout.isDesktop ? 'desktop' : 'mobile')}
          selectedTaskId={selectedTaskId}
          onComplete={actions.taskCardActions.onComplete}
          onUncomplete={actions.taskCardActions.onUncomplete}
          onEdit={actions.taskCardActions.onEdit}
          onDelete={actions.taskCardActions.onDelete}
          onRequestChangeDate={actions.taskCardActions.onRequestChangeDate}
          onRequestLogDate={actions.taskCardActions.onRequestLogDate}
          onRequestSnooze={actions.taskCardActions.onRequestSnooze}
          onRequestSkipOccurrence={actions.taskCardActions.onRequestSkipOccurrence}
          onRequestDelete={actions.taskCardActions.onRequestDelete}
          onSnoozeAllRecurring={actions.handleSnoozeAllRecurring}
          onUnsnoozeAll={actions.handleUnsnoozeAll}
        />
      </Suspense>
    );
  }

  return (
    <CalendarWorkspace
      layout={layout}
      activeView={activeView}
      isThreePaneDashboard={isThreePaneDashboard}
      isSpaciousDesktopCalendar={isSpaciousDesktopCalendar}
      calendarRowHeight={calendarRowHeight}
      todayKey={todayKey}
      todayDate={todayDate}
      calAreaRef={calAreaRef}
      areaPointerProps={areaPointerProps}
      calendar={calendar}
      lists={lists}
      showDetails={showDetails}
      selectedTaskId={selectedTaskId}
      taskCardActions={actions.taskCardActions}
      handleDragActiveChange={handleDragActiveChange}
      handleReorder={actions.handleReorder}
      handleCalendarDayReorder={actions.handleCalendarDayReorder}
      renderNavMenuButton={renderNavMenuButton}
      renderOverflowButton={renderOverflowButton}
      renderPureSoonList={renderPureSoonList}
    />
  );
}
