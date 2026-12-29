import { useCallback, useRef, type ReactNode, type RefObject } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { shiftMonth } from '../../domain/calendar';
import { type CalendarMonthHandle, CalendarMonthView } from './CalendarMonthView';
import { type CalendarSwipeEvent, calendarHeaderTitle, shiftWeek } from './calendarNav';
import type { ActiveMainView } from './calendarStorage';
import { addDays, formatDate, formatLocaleDate } from '../../domain/dateUtils';
import type { LayoutMode } from '../../hooks/useLayoutMode';
import type { Task } from '../../types/task';
import { RecurringTasksSection } from '../RecurringTasksSection';
import { SoonTasksSection } from '../soon/SoonView';
import type { TaskCardActionCallbacks } from '../shell/taskCardActionCallbacks';
import { ReorderableTaskList } from '../ReorderableTaskList';
import { TaskColumnLayout } from '../shell/TaskColumnLayout';
import { TaskGroupHeader } from '../shell/TaskGroupHeader';
import { TaskCard } from '../taskCard/TaskCard';
import { MonthYearPickerDialog } from './MonthYearPickerDialog';
import {
  SwipeableMonthTitle,
  type SwipeableMonthTitleHandle,
} from './SwipeableMonthTitle';
import { TodayCalendarIcon } from './TodayCalendarIcon';

interface CalendarWorkspaceProps {
  layout: LayoutMode;
  activeView: ActiveMainView;
  isThreePaneDashboard: boolean;
  isSpaciousDesktopCalendar: boolean;
  calendarRowHeight: number | undefined;
  todayKey: string;
  todayDate: Date;
  calAreaRef: RefObject<HTMLDivElement | null>;
  monthViewRef: RefObject<CalendarMonthHandle | null>;
  calScrollRef: RefObject<HTMLDivElement | null>;
  areaPointerProps: Record<string, unknown>;
  calSelectedDate: string | null;
  setCalSelectedDate: (dateStr: string | null) => void;
  calYear: number;
  setCalYear: (year: number) => void;
  calMonth: number;
  setCalMonth: (month: number) => void;
  setCalExpanded: React.Dispatch<React.SetStateAction<boolean>>;
  effectiveExpanded: boolean;
  isMonthYearPickerOpen: boolean;
  setIsMonthYearPickerOpen: (open: boolean) => void;
  handleStepCalendar: (delta: -1 | 1) => void;
  handleJumpToToday: () => void;
  handleSelectMonthYear: (year: number, monthIndex: number) => void;
  activeTasks: Task[];
  displayedTasks: Task[];
  calCompletedTasks: Task[];
  calOverdueTasks: Task[];
  customOverdueTasks: Task[];
  customRecurringTasks: Task[];
  customRecurringSubtitles?: ReadonlyMap<string, string>;
  customSoonTasks: Task[];
  collapsedGroups: Record<string, boolean>;
  toggleGroup: (id: string) => void;
  showDetails: boolean;
  selectedTaskId: string | null;
  taskCardActions: TaskCardActionCallbacks;
  handleDragActiveChange: (active: boolean) => void;
  handleReorder: (taskIds: string[], dateStr?: string) => void;
  handleCalendarDayReorder: (taskIds: string[]) => void;
  renderNavMenuButton: () => ReactNode;
  renderOverflowButton: (variant: 'desktop' | 'mobile') => ReactNode;
  renderPureSoonList: (centered: boolean) => ReactNode;
}

export function CalendarWorkspace({
  layout,
  activeView,
  isThreePaneDashboard,
  isSpaciousDesktopCalendar,
  calendarRowHeight,
  todayKey,
  todayDate,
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
  activeTasks,
  displayedTasks,
  calCompletedTasks,
  calOverdueTasks,
  customOverdueTasks,
  customRecurringTasks,
  customRecurringSubtitles,
  customSoonTasks,
  collapsedGroups,
  toggleGroup,
  showDetails,
  selectedTaskId,
  taskCardActions,
  handleDragActiveChange,
  handleReorder,
  handleCalendarDayReorder,
  renderNavMenuButton,
  renderOverflowButton,
  renderPureSoonList,
}: CalendarWorkspaceProps) {
  const monthTitleRef = useRef<SwipeableMonthTitleHandle>(null);

  const handleCalendarSwipeProgress = useCallback((event: CalendarSwipeEvent) => {
    monthTitleRef.current?.applySwipe(event);
  }, []);

  const tomorrowKey = formatDate(addDays(todayDate, 1));
  const yesterdayKey = formatDate(addDays(todayDate, -1));
  const weekdayLabel = (dateStr: string) =>
    formatLocaleDate(dateStr, { weekday: 'short', month: 'short', day: 'numeric' });

  const formatCalendarDayHeading = (dateStr: string): string => {
    if (dateStr === todayKey) return 'Today';
    if (dateStr === tomorrowKey) return 'Tomorrow';
    if (dateStr === yesterdayKey) return 'Yesterday';
    return weekdayLabel(dateStr);
  };

  const formatSelectedDaySubtitle = (dateStr: string): string | null => {
    const formatted = weekdayLabel(dateStr);
    if (formatted === formatCalendarDayHeading(dateStr)) {
      const year = Number(dateStr.slice(0, 4));
      return year !== todayDate.getFullYear() ? String(year) : null;
    }
    return formatted;
  };

  const isOnToday =
    calSelectedDate === todayKey &&
    calYear === todayDate.getFullYear() &&
    calMonth === todayDate.getMonth();
  const calFocusStr = calSelectedDate || todayKey;
  const prevTitleTarget = effectiveExpanded
    ? shiftMonth(calYear, calMonth, -1)
    : shiftWeek(calFocusStr, -1);
  const nextTitleTarget = effectiveExpanded
    ? shiftMonth(calYear, calMonth, 1)
    : shiftWeek(calFocusStr, 1);
  const prevCalHeaderTitle = calendarHeaderTitle(prevTitleTarget.year, prevTitleTarget.monthIndex);
  const calHeaderTitle = calendarHeaderTitle(calYear, calMonth);
  const nextCalHeaderTitle = calendarHeaderTitle(nextTitleTarget.year, nextTitleTarget.monthIndex);
  const canSwipePrevTitle =
    prevTitleTarget.year !== calYear || prevTitleTarget.monthIndex !== calMonth;
  const canSwipeNextTitle =
    nextTitleTarget.year !== calYear || nextTitleTarget.monthIndex !== calMonth;

  const renderTaskRows = (
    tasks: Task[],
    reorderEnabled = false,
    occurrenceDateStr?: string,
    onReorderOverride?: (taskIds: string[]) => void
  ) => (
    <ReorderableTaskList
      tasks={tasks}
      enabled={reorderEnabled}
      onDragActiveChange={handleDragActiveChange}
      onReorder={onReorderOverride ?? handleReorder}
      renderRow={(t, dragProps) => (
        <TaskCard
          key={`${t.id}-${t.dueAt ?? ''}`}
          task={t}
          selected={selectedTaskId === t.id}
          showDetails={showDetails}
          occurrenceDateStr={occurrenceDateStr}
          onSelect={taskCardActions.onSelect}
          onComplete={taskCardActions.onComplete}
          onUncomplete={taskCardActions.onUncomplete}
          onEdit={taskCardActions.onEdit}
          onDelete={taskCardActions.onDelete}
          onRequestChangeDate={taskCardActions.onRequestChangeDate}
          onRequestLogDate={taskCardActions.onRequestLogDate}
          onRequestSnooze={taskCardActions.onRequestSnooze}
          onRequestSkipOccurrence={taskCardActions.onRequestSkipOccurrence}
          onRequestDelete={taskCardActions.onRequestDelete}
          {...dragProps}
        />
      )}
    />
  );

  const renderCalendarNavButtons = () => (
    <>
      <button
        type="button"
        onClick={handleJumpToToday}
        aria-label="Today"
        title="Today (T)"
        className={`w-9 h-9 sm:w-10 sm:h-10 compact-landscape:w-8 compact-landscape:h-8 desktop:w-8 desktop:h-8 flex items-center justify-center rounded-lg transition-colors cursor-pointer ${
          isOnToday
            ? 'text-secondary hover:text-ink hover:bg-sidebar'
            : 'text-accent hover:bg-accent-soft'
        }`}
      >
        <TodayCalendarIcon day={todayDate.getDate()} />
      </button>
      <button
        type="button"
        onClick={() => handleStepCalendar(-1)}
        aria-label={effectiveExpanded ? 'Previous month' : 'Previous week'}
        title={effectiveExpanded ? 'Previous month' : 'Previous week'}
        className="w-9 h-9 sm:w-10 sm:h-10 compact-landscape:w-8 compact-landscape:h-8 desktop:w-8 desktop:h-8 flex items-center justify-center text-secondary hover:text-ink hover:bg-sidebar rounded-lg transition-colors cursor-pointer"
      >
        <ChevronLeft className="w-5 h-5" strokeWidth={2} />
      </button>
      <button
        type="button"
        onClick={() => handleStepCalendar(1)}
        aria-label={effectiveExpanded ? 'Next month' : 'Next week'}
        title={effectiveExpanded ? 'Next month' : 'Next week'}
        className="w-9 h-9 sm:w-10 sm:h-10 compact-landscape:w-8 compact-landscape:h-8 desktop:w-8 desktop:h-8 flex items-center justify-center text-secondary hover:text-ink hover:bg-sidebar rounded-lg transition-colors cursor-pointer"
      >
        <ChevronRight className="w-5 h-5" strokeWidth={2} />
      </button>
    </>
  );

  const renderMonthTitleSelector = () => (
    <div className="flex items-center gap-0.5 min-w-0">
      <SwipeableMonthTitle
        ref={monthTitleRef}
        prevTitle={prevCalHeaderTitle}
        currentTitle={calHeaderTitle}
        nextTitle={nextCalHeaderTitle}
        canSwipePrev={canSwipePrevTitle}
        canSwipeNext={canSwipeNextTitle}
        expanded={layout.isSplit ? isMonthYearPickerOpen : effectiveExpanded}
        title={
          layout.isSplit
            ? 'Choose month and year'
            : effectiveExpanded
              ? 'Collapse to week view'
              : 'Expand to month view'
        }
        onClick={() =>
          layout.isSplit
            ? setIsMonthYearPickerOpen(true)
            : setCalExpanded((prev) => !prev)
        }
      />
      <button
        type="button"
        onClick={() => setIsMonthYearPickerOpen(true)}
        aria-label="Choose month and year"
        aria-expanded={isMonthYearPickerOpen}
        title="Choose month and year"
        className="shrink-0 w-8 h-8 sm:w-9 sm:h-9 compact-landscape:w-7 compact-landscape:h-7 desktop:w-7 desktop:h-7 flex items-center justify-center rounded-lg text-secondary hover:text-ink hover:bg-sidebar transition-colors cursor-pointer"
      >
        <ChevronDown
          className={`w-4 h-4 transition-transform duration-200 ${
            isMonthYearPickerOpen ? 'rotate-180' : ''
          }`}
          strokeWidth={2.2}
        />
      </button>
    </div>
  );

  const calendarMonthProps = {
    ref: monthViewRef,
    year: calYear,
    monthIndex: calMonth,
    selectedDateStr: calSelectedDate,
    tasks: activeTasks,
    expanded: effectiveExpanded,
    rowHeight: calendarRowHeight,
    onSelectDate: setCalSelectedDate,
    onSwipeProgress: handleCalendarSwipeProgress,
    onMonthChange: (y: number, m: number) => {
      setCalYear(y);
      setCalMonth(m);
    },
  };

  const renderSelectedDayListContent = (
    selectedDate: string,
    mode: 'custom' | 'calendar' = activeView === 'custom' ? 'custom' : 'calendar',
    className?: string
  ) => {
    const overdueList = mode === 'custom' ? customOverdueTasks : calOverdueTasks;
    const recurringList = mode === 'custom' ? customRecurringTasks : [];
    const inlineSoonList = mode === 'custom' && !isThreePaneDashboard ? customSoonTasks : [];
    const hasRecurring = recurringList.length > 0;
    const hasInlineSoon = inlineSoonList.length > 0;
    const isToday = selectedDate === todayKey;
    const isDayCollapsible = mode === 'custom';
    const isDayCollapsed = isDayCollapsible && !!collapsedGroups['cal-day'];
    const hasPrimaryContent =
      isToday ||
      displayedTasks.length > 0 ||
      overdueList.length > 0 ||
      hasRecurring ||
      hasInlineSoon;

    if (!hasPrimaryContent && calCompletedTasks.length === 0) {
      return <p className="text-sm text-muted px-4 py-6 text-center">No tasks this day</p>;
    }

    const completedSection =
      calCompletedTasks.length > 0 ? (
        <div className={hasInlineSoon || hasRecurring ? 'pt-2 border-t border-line/80' : undefined}>
          <TaskGroupHeader
            label="Completed"
            count={calCompletedTasks.length}
            collapsed={!!collapsedGroups['cal-completed']}
            onToggle={() => toggleGroup('cal-completed')}
            sticky={false}
          />
          {!collapsedGroups['cal-completed'] &&
            renderTaskRows(calCompletedTasks, false, selectedDate)}
        </div>
      ) : null;

    return (
      <TaskColumnLayout
        className={className}
        hasPrimaryContent={hasPrimaryContent}
        completed={completedSection}
      >
        {overdueList.length > 0 && (
          <div>
            <TaskGroupHeader
              label="Overdue"
              count={overdueList.length}
              tone="overdue"
              collapsed={!!collapsedGroups['cal-overdue']}
              onToggle={() => toggleGroup('cal-overdue')}
              sticky={false}
            />
            {!collapsedGroups['cal-overdue'] && renderTaskRows(overdueList)}
          </div>
        )}
        {hasPrimaryContent && (
          <div>
            <TaskGroupHeader
              label={formatCalendarDayHeading(selectedDate)}
              count={displayedTasks.length}
              collapsible={isDayCollapsible}
              collapsed={isDayCollapsed}
              onToggle={isDayCollapsible ? () => toggleGroup('cal-day') : undefined}
              sticky={false}
            />
            {!isDayCollapsed &&
              (displayedTasks.length > 0 ? (
                renderTaskRows(displayedTasks, true, undefined, handleCalendarDayReorder)
              ) : (
                <p className="flex items-start gap-3 desktop:gap-2.5 px-3 sm:px-4 py-1.5 text-sm text-muted">
                  <span aria-hidden="true" className="shrink-0 w-[21px]" />
                  <span>{isToday ? 'No tasks scheduled for today' : 'No tasks this day'}</span>
                </p>
              ))}
          </div>
        )}
        {hasRecurring && (
          <div data-testid="tasks-day-recurring">
            <RecurringTasksSection
              recurringTasks={recurringList}
              showDetails={showDetails}
              collapsed={!!collapsedGroups['cal-undated-periodic']}
              subtitlesById={selectedDate > todayKey ? customRecurringSubtitles : undefined}
              previewDateStr={selectedDate > todayKey ? selectedDate : undefined}
              onToggle={() => toggleGroup('cal-undated-periodic')}
              {...taskCardActions}
            />
          </div>
        )}
        {hasInlineSoon && (
          <div
            data-testid="calendar-inline-undated"
            className="pt-2 mt-2 border-t border-line/80 space-y-2"
          >
            <SoonTasksSection
              soonTasks={inlineSoonList}
              showDetails={showDetails}
              collapsed={!!collapsedGroups['cal-undated-onetime']}
              onToggle={() => toggleGroup('cal-undated-onetime')}
              onDragActiveChange={handleDragActiveChange}
              onReorderSoon={handleReorder}
              {...taskCardActions}
            />
          </div>
        )}
      </TaskColumnLayout>
    );
  };

  const renderDesktopCalendarMonthPane = (className: string) => (
    <section
      aria-label="Calendar month"
      className={`shrink-0 flex flex-col min-h-0 border-r border-line bg-surface ${className}`}
    >
      <div className="shrink-0 h-14 px-3.5 border-b border-line flex items-center justify-between gap-1">
        {renderMonthTitleSelector()}
        <div className="shrink-0 flex items-center gap-0.5">{renderCalendarNavButtons()}</div>
      </div>
      <div
        className={`flex-1 min-h-0 overflow-y-auto overscroll-y-contain ${
          isSpaciousDesktopCalendar ? 'px-4 py-4' : 'px-3 py-3'
        }`}
      >
        <CalendarMonthView
          {...calendarMonthProps}
          collapsible={false}
          onToggleExpanded={() => setIsMonthYearPickerOpen(true)}
        />
      </div>
    </section>
  );

  const renderDesktopSelectedDayPane = (className: string, includeOverflow = true) => {
    const selectedSubtitle = calSelectedDate ? formatSelectedDaySubtitle(calSelectedDate) : null;
    return (
      <section
        aria-label="Selected day tasks"
        className={`flex-1 min-w-0 flex flex-col min-h-0 bg-surface ${className}`}
      >
        <div className="shrink-0 h-14 px-5 border-b border-line flex items-center justify-between gap-2">
          <div className="min-w-0 flex items-baseline gap-2">
            <h1 className="text-[18px] font-bold tracking-tight text-ink truncate">
              {calSelectedDate ? formatCalendarDayHeading(calSelectedDate) : 'Calendar'}
            </h1>
            {selectedSubtitle && (
              <span className="text-[13px] text-secondary truncate">{selectedSubtitle}</span>
            )}
          </div>
          {includeOverflow && renderOverflowButton('desktop')}
        </div>

        {calSelectedDate && (
          <div
            ref={calScrollRef}
            data-task-scroll-container="true"
            className="flex-1 overflow-y-auto overscroll-y-contain scroll-stable min-h-0 px-4 pt-2 pb-20"
          >
            {renderSelectedDayListContent(
              calSelectedDate,
              undefined,
              isThreePaneDashboard ? undefined : 'max-w-3xl mx-auto w-full'
            )}
          </div>
        )}
      </section>
    );
  };

  return (
    <>
      {!layout.isDesktop && (
        <header className="shrink-0 flex items-center justify-between gap-1 sm:gap-2 h-14 sm:h-16 compact-landscape:h-12 px-2.5 sm:px-5 bg-canvas border-b border-line text-ink z-20">
          <div className="flex items-center gap-1 sm:gap-2 min-w-0">
            {renderNavMenuButton()}
            {renderMonthTitleSelector()}
          </div>

          <div className="shrink-0 flex items-center gap-0.5 sm:gap-1">
            {renderCalendarNavButtons()}
            {renderOverflowButton('mobile')}
          </div>
        </header>
      )}

      <div className="flex-1 flex min-h-0 relative">
        <main className="flex-1 min-w-0 flex flex-col min-h-0 bg-canvas desktop:bg-surface">
          {isThreePaneDashboard ? (
            <div
              ref={calAreaRef}
              data-testid="calendar-three-pane"
              className="flex-1 flex min-w-0 min-h-0 overflow-hidden"
            >
              {renderDesktopCalendarMonthPane('w-[360px] 2xl:w-[380px]')}
              {renderDesktopSelectedDayPane('border-r border-line', false)}
              <section
                aria-label="Soon tasks"
                className="flex-1 min-w-0 flex flex-col min-h-0 bg-canvas/50 dark:bg-canvas/60"
              >
                <div className="shrink-0 h-14 px-4 border-b border-line flex items-center justify-between gap-2">
                  <h2 className="text-[16px] font-bold text-ink min-w-0">Soon</h2>
                  {renderOverflowButton('desktop')}
                </div>
                {renderPureSoonList(false)}
              </section>
            </div>
          ) : layout.isSplit ? (
            <div
              ref={calAreaRef}
              data-testid="calendar-split-pane"
              className="flex-1 min-h-0 overflow-hidden grid grid-rows-[minmax(0,1fr)] grid-cols-[minmax(252px,38%)_minmax(0,1fr)] desktop:grid-cols-[clamp(344px,42%,540px)_minmax(0,1fr)] wide-desktop:grid-cols-[clamp(360px,45%,600px)_minmax(0,1fr)]"
            >
              {layout.isDesktop ? (
                <>
                  {renderDesktopCalendarMonthPane('w-full')}
                  {renderDesktopSelectedDayPane('')}
                </>
              ) : (
                <>
                  <div className="min-h-0 overflow-y-auto overscroll-y-contain border-r border-line px-2.5 sm:px-4 py-2">
                    <CalendarMonthView
                      {...calendarMonthProps}
                      collapsible={false}
                      onToggleExpanded={() => setIsMonthYearPickerOpen(true)}
                    />
                  </div>
                  {calSelectedDate ? (
                    <div
                      ref={calScrollRef}
                      data-task-scroll-container="true"
                      className="min-h-0 overflow-y-auto overscroll-y-contain scroll-stable px-3 sm:px-4 pt-2 pb-20"
                    >
                      {renderSelectedDayListContent(calSelectedDate)}
                    </div>
                  ) : (
                    <div />
                  )}
                </>
              )}
            </div>
          ) : (
            <div
              ref={calAreaRef}
              {...areaPointerProps}
              className="flex-1 flex flex-col min-h-0 overflow-hidden"
            >
              <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
                <div className="shrink-0 px-3 sm:px-5">
                  <CalendarMonthView
                    {...calendarMonthProps}
                    collapsible={true}
                    onToggleExpanded={(next) =>
                      setCalExpanded((prev) => (typeof next === 'boolean' ? next : !prev))
                    }
                  />
                </div>
                {calSelectedDate && (
                  <div
                    ref={calScrollRef}
                    data-task-scroll-container="true"
                    className="flex-1 overflow-y-auto overscroll-y-contain min-h-0 border-t border-line px-3 sm:px-5 pt-2 pb-20"
                  >
                    {renderSelectedDayListContent(calSelectedDate)}
                  </div>
                )}
              </div>
            </div>
          )}
        </main>
      </div>

      <MonthYearPickerDialog
        isOpen={isMonthYearPickerOpen}
        year={calYear}
        monthIndex={calMonth}
        today={todayDate}
        onSelect={handleSelectMonthYear}
        onJumpToToday={handleJumpToToday}
        onClose={() => setIsMonthYearPickerOpen(false)}
      />
    </>
  );
}
