import type { Dispatch, MouseEvent, RefObject, SetStateAction } from 'react';
import { MoreVertical } from 'lucide-react';
import type { CalendarMonthHandle } from '../calendar/CalendarMonthView';
import type { ActiveMainView } from '../calendar/calendarStorage';
import { CalendarWorkspace } from '../calendar/CalendarWorkspace';
import { CustomOffCalendarView } from '../CustomView';
import { RecurringTasksView } from '../RecurringTasksView';
import { TaskSearchView } from '../search/TaskSearchView';
import { SomedayTasksView } from '../SomedayTasksView';
import { SoonView } from '../soon/SoonView';
import type { useLayoutMode } from '../../hooks/useLayoutMode';
import type { useTaskActions } from '../../hooks/useTaskActions';
import type { Task } from '../../types/task';
import type { NavSyncAttention } from './navAttention';
import { NavMenuButton } from './NavigationDrawer';

type LayoutState = ReturnType<typeof useLayoutMode>;
type TaskActionsState = ReturnType<typeof useTaskActions>;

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
  monthViewRef: RefObject<CalendarMonthHandle | null>;
  calScrollRef: RefObject<HTMLDivElement | null>;
  areaPointerProps: Record<string, unknown>;
  calSelectedDate: string | null;
  setCalSelectedDate: (date: string | null) => void;
  calYear: number;
  setCalYear: (year: number) => void;
  calMonth: number;
  setCalMonth: (month: number) => void;
  setCalExpanded: Dispatch<SetStateAction<boolean>>;
  effectiveExpanded: boolean;
  isMonthYearPickerOpen: boolean;
  setIsMonthYearPickerOpen: (open: boolean) => void;
  handleStepCalendar: (delta: -1 | 1) => void;
  handleJumpToToday: () => void;
  handleSelectMonthYear: (year: number, monthIndex: number) => void;
  collapsedGroups: Record<string, boolean>;
  toggleGroup: (id: string) => void;
  activeTasks: Task[];
  displayedTasks: Task[];
  calCompletedTasks: Task[];
  calOverdueTasks: Task[];
  customOverdueTasks: Task[];
  customRecurringTasks: Task[];
  customRecurringSubtitles: ReadonlyMap<string, string>;
  customSoonTasks: Task[];
  customCompletedTasks: Task[];
  soonTasks: Task[];
  somedayTasks: Task[];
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
  monthViewRef,
  calScrollRef,
  areaPointerProps,
  calSelectedDate,
  setCalSelectedDate,
  calYear,
  setCalYear,
  calMonth,
  setCalMonth,
  setCalExpanded,
  effectiveExpanded,
  isMonthYearPickerOpen,
  setIsMonthYearPickerOpen,
  handleStepCalendar,
  handleJumpToToday,
  handleSelectMonthYear,
  collapsedGroups,
  toggleGroup,
  activeTasks,
  displayedTasks,
  calCompletedTasks,
  calOverdueTasks,
  customOverdueTasks,
  customRecurringTasks,
  customRecurringSubtitles,
  customSoonTasks,
  customCompletedTasks,
  soonTasks,
  somedayTasks,
  actions,
  handleDragActiveChange,
}: AppMainContentProps) {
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
      <TaskSearchView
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
      <SomedayTasksView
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
    );
  }

  if (activeView === 'recurring') {
    return (
      <RecurringTasksView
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
      monthViewRef={monthViewRef}
      calScrollRef={calScrollRef}
      areaPointerProps={areaPointerProps}
      calSelectedDate={calSelectedDate}
      setCalSelectedDate={setCalSelectedDate}
      calYear={calYear}
      setCalYear={setCalYear}
      calMonth={calMonth}
      setCalMonth={setCalMonth}
      setCalExpanded={setCalExpanded}
      effectiveExpanded={effectiveExpanded}
      isMonthYearPickerOpen={isMonthYearPickerOpen}
      setIsMonthYearPickerOpen={setIsMonthYearPickerOpen}
      handleStepCalendar={handleStepCalendar}
      handleJumpToToday={handleJumpToToday}
      handleSelectMonthYear={handleSelectMonthYear}
      activeTasks={activeTasks}
      displayedTasks={displayedTasks}
      calCompletedTasks={calCompletedTasks}
      calOverdueTasks={calOverdueTasks}
      customOverdueTasks={customOverdueTasks}
      customRecurringTasks={customRecurringTasks}
      customRecurringSubtitles={customRecurringSubtitles}
      customSoonTasks={customSoonTasks}
      collapsedGroups={collapsedGroups}
      toggleGroup={toggleGroup}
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
