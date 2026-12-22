import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, initDatabase } from './db/db';
import type { Task } from './types/task';
import { addDays, formatDate, getMinimumSnoozeDate, parseDate } from './domain/recurrence';
import { usePrefs } from './prefs/prefs';
import { shiftMonth } from './domain/calendar';
import {
  calendarHeaderTitle,
  defaultDateForMonth,
  jumpToToday,
  readStoredActiveView,
  readStoredCalendarCollapsedSections,
  readStoredCalendarCompletedCollapsed,
  readStoredCalendarExpanded,
  readStoredCalendarSelectedDate,
  resolveNewTaskDefaults,
  saveStoredActiveView,
  saveStoredCalendarCollapsedSections,
  saveStoredCalendarCompletedCollapsed,
  saveStoredCalendarExpanded,
  saveStoredCalendarSelectedDate,
  shiftWeek,
  stepCalendarView,
  type ActiveMainView,
  type CalendarSwipeEvent,
} from './domain/calendarUi';
import { initDiagnostics, recordDiagEvent } from './domain/diagnostics';
import { findTaskElementById, scrollTaskElementIntoView } from './domain/scrollTaskIntoView';
import { takeSharedText } from './pwa/shareText';
import { usePwaUpdateWaiting } from './pwa/updateState';
import { subscribeSyncCompleted, type SyncStatusSnapshot } from './sync/autoSync';
import { isLocalSnapshotStale } from './sync/googleDrive';
import { useAutoSync } from './hooks/useAutoSync';
import { useDerivedTasks } from './hooks/useDerivedTasks';
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts';
import { useCalendarPullGesture } from './hooks/useCalendarPullGesture';
import { useLatest } from './hooks/useLatest';
import { useLayoutMode } from './hooks/useLayoutMode';
import { useTaskActions } from './hooks/useTaskActions';
import { useTodayKey } from './hooks/useTodayKey';
import { useUndoToast } from './hooks/useUndoToast';
import { TaskCard } from './components/TaskCard';
import { ReorderableTaskList } from './components/ReorderableTaskList';
import { QuickAddSheet } from './components/QuickAddSheet';
import { SettingsPage, type SettingsPageId } from './components/settings/SettingsPage';
import { CalendarMonthView, type CalendarMonthHandle } from './components/CalendarMonthView';
import {
  SwipeableMonthTitle,
  type SwipeableMonthTitleHandle,
} from './components/calendar/SwipeableMonthTitle';
import { TodayCalendarIcon } from './components/calendar/TodayCalendarIcon';
import { MonthYearPickerDialog } from './components/calendar/MonthYearPickerDialog';
import { ChangeDatePicker } from './components/dialogs/ChangeDatePicker';
import { SnoozeChoiceMenu } from './components/menu/SnoozeChoiceMenu';
import { SkipOccurrenceDialog } from './components/dialogs/SkipOccurrenceDialog';
import { DeleteConfirmDialog } from './components/dialogs/DeleteConfirmDialog';
import { MoveRecurringDialog } from './components/dialogs/MoveRecurringDialog';
import { ShortcutsHelpDialog } from './components/dialogs/ShortcutsHelpDialog';
import { InstallPrompt } from './components/InstallPrompt';
import { SyncReconnectPrompt } from './components/SyncReconnectPrompt';
import { ConfirmDialog } from './components/ui/Sheet';
import { UndoToast } from './components/ui/UndoToast';
import { TaskGroupHeader } from './components/shell/TaskGroupHeader';
import { TaskColumnLayout } from './components/shell/TaskColumnLayout';
import { DesktopSidebar } from './components/shell/DesktopSidebar';
import { NavigationDrawer, NavMenuButton } from './components/shell/NavigationDrawer';
import type { NavDestinationId } from './components/shell/navDestinations';
import { getSyncAttention } from './components/shell/syncAttention';
import { OverflowMenu } from './components/menu/OverflowMenu';
import { TaskSearchView } from './components/search/TaskSearchView';
import {
  CustomOffCalendarView,
  RecurringTasksSection,
  SoonTasksSection,
  SoonView,
} from './components/CustomView';
import { SomedayTasksView } from './components/SomedayTasksView';
import { RecurringTasksView } from './components/RecurringTasksView';
import { triggerAppUpdate } from './components/triggerAppUpdate';
import {
  AlertCircle,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  MoreVertical,
  Plus,
} from 'lucide-react';

const EMPTY_TASKS: Task[] = [];

export function App() {
  const layout = useLayoutMode();
  const [isTaskModalOpen, setIsTaskModalOpen] = useState(false);
  const [isSettingsModalOpen, setIsSettingsModalOpen] = useState(false);
  const [showShortcutsHelp, setShowShortcutsHelp] = useState(false);
  const [confirmCreateMissingBackup, setConfirmCreateMissingBackup] = useState(false);
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeView, setActiveView] = useState<ActiveMainView>(readStoredActiveView);
  const [isNavDrawerOpen, setIsNavDrawerOpen] = useState(false);
  const [prefs, updatePrefs] = usePrefs();
  const {
    undoToast,
    pendingUndo,
    showUndoToast,
    showInfoToast,
    hideUndoToast,
    takePendingUndo,
    endUndoConsume,
  } = useUndoToast();

  const todayKey = useTodayKey();
  const todayDate = useMemo(() => parseDate(todayKey), [todayKey]);
  const [calSelectedDate, setCalSelectedDate] = useState<string | null>(() =>
    readStoredCalendarSelectedDate(todayKey)
  );
  const [calYear, setCalYear] = useState(() =>
    parseDate(calSelectedDate ?? todayKey).getFullYear()
  );
  const [calMonth, setCalMonth] = useState(() =>
    parseDate(calSelectedDate ?? todayKey).getMonth()
  );
  const [calExpanded, setCalExpanded] = useState<boolean>(readStoredCalendarExpanded);
  const [isMonthYearPickerOpen, setIsMonthYearPickerOpen] = useState(false);

  const prevTodayKeyRef = useRef(todayKey);
  useEffect(() => {
    if (prevTodayKeyRef.current !== todayKey && calSelectedDate === prevTodayKeyRef.current) {
      return;
    }
    saveStoredCalendarSelectedDate(calSelectedDate, todayKey);
  }, [calSelectedDate, todayKey]);

  useEffect(() => {
    const prevKey = prevTodayKeyRef.current;
    if (prevKey === todayKey) return;
    prevTodayKeyRef.current = todayKey;
    const prevDate = parseDate(prevKey);
    const nextDate = parseDate(todayKey);
    setCalSelectedDate((cur) => (cur === prevKey ? todayKey : cur));
    setCalYear((y) =>
      y === prevDate.getFullYear() && calMonth === prevDate.getMonth() ? nextDate.getFullYear() : y
    );
    setCalMonth((m) =>
      calYear === prevDate.getFullYear() && m === prevDate.getMonth() ? nextDate.getMonth() : m
    );
  }, [todayKey, calYear, calMonth]);

  const effectiveExpanded = layout.isSplit ? true : calExpanded;
  const hasCalendarGrid =
    activeView === 'calendar' || (activeView === 'custom' && prefs.showDated);
  const isThreePaneDashboard =
    layout.isThreePane &&
    activeView === 'custom' &&
    !isSearchOpen &&
    prefs.showDated &&
    prefs.showUndated;
  const isSpaciousDesktopCalendar = layout.isDesktop && !isThreePaneDashboard;
  const calendarRowHeight = layout.isCompactLandscape
    ? 32
    : isSpaciousDesktopCalendar
      ? layout.isWideDesktop
        ? 56
        : 48
      : layout.isDesktop
        ? 42
        : undefined;
  const selectedTaskId = layout.isDesktop && isTaskModalOpen ? (editingTask?.id ?? null) : null;

  if (layout.isDesktop && isNavDrawerOpen) setIsNavDrawerOpen(false);

  const calViewRef = useLatest({
    year: calYear,
    monthIndex: calMonth,
    selectedDateStr: calSelectedDate,
  });

  useEffect(() => {
    saveStoredCalendarExpanded(calExpanded);
  }, [calExpanded]);

  useEffect(() => {
    saveStoredActiveView(activeView);
  }, [activeView]);

  const calAreaRef = useRef<HTMLDivElement>(null);
  const monthViewRef = useRef<CalendarMonthHandle>(null);
  const monthTitleRef = useRef<SwipeableMonthTitleHandle>(null);
  const calScrollRef = useRef<HTMLDivElement>(null);
  const navMenuButtonRef = useRef<HTMLButtonElement>(null);
  const moreButtonRef = useRef<HTMLButtonElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const savedCalScrollTopRef = useRef<number | null>(null);
  const restoreNavFocusRef = useRef(false);

  const handleCalendarSwipeProgress = useCallback((event: CalendarSwipeEvent) => {
    monthTitleRef.current?.applySwipe(event);
  }, []);

  const applyCalendarTarget = useCallback(
    (next: { year: number; monthIndex: number; dateStr: string }) => {
      monthViewRef.current?.cancelPendingSwipe();
      calViewRef.current = {
        year: next.year,
        monthIndex: next.monthIndex,
        selectedDateStr: next.dateStr,
      };
      setCalYear(next.year);
      setCalMonth(next.monthIndex);
      setCalSelectedDate(next.dateStr);
    },
    [calViewRef]
  );

  const handleStepCalendar = useCallback(
    (delta: -1 | 1) => {
      const current = calViewRef.current;
      applyCalendarTarget(
        stepCalendarView({
          expanded: effectiveExpanded,
          year: current.year,
          monthIndex: current.monthIndex,
          selectedDateStr: current.selectedDateStr,
          delta,
          today: new Date(),
        })
      );
    },
    [effectiveExpanded, applyCalendarTarget, calViewRef]
  );

  const handleJumpToToday = useCallback(() => {
    applyCalendarTarget(jumpToToday(new Date()));
  }, [applyCalendarTarget]);

  const handleSelectMonthYear = useCallback(
    (year: number, monthIndex: number) => {
      applyCalendarTarget({
        year,
        monthIndex,
        dateStr: defaultDateForMonth(year, monthIndex, new Date()),
      });
    },
    [applyCalendarTarget]
  );

  const { handleDragActiveChange, cancelPull, areaPointerProps } = useCalendarPullGesture({
    calAreaRef,
    calScrollRef,
    monthViewRef,
    calExpanded,
    setCalExpanded,
    active: !layout.isSplit && hasCalendarGrid && !isSearchOpen,
  });

  const [settingsPage, setSettingsPage] = useState<SettingsPageId>('root');
  const [overflowAnchor, setOverflowAnchor] = useState<DOMRect | null>(null);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>(
    (): Record<string, boolean> => ({
      ...readStoredCalendarCollapsedSections(),
      ...(readStoredCalendarCompletedCollapsed() ? { 'cal-completed': true } : {}),
    })
  );
  const isCalCompletedCollapsed = !!collapsedGroups['cal-completed'];
  useEffect(() => {
    saveStoredCalendarCompletedCollapsed(isCalCompletedCollapsed);
  }, [isCalCompletedCollapsed]);
  const isCalOverdueCollapsed = !!collapsedGroups['cal-overdue'];
  const isCalDayCollapsed = !!collapsedGroups['cal-day'];
  const isCalUndatedPeriodicCollapsed = !!collapsedGroups['cal-undated-periodic'];
  const isCalUndatedOnetimeCollapsed = !!collapsedGroups['cal-undated-onetime'];
  useEffect(() => {
    saveStoredCalendarCollapsedSections({
      'cal-overdue': isCalOverdueCollapsed,
      'cal-day': isCalDayCollapsed,
      'cal-undated-periodic': isCalUndatedPeriodicCollapsed,
      'cal-undated-onetime': isCalUndatedOnetimeCollapsed,
    });
  }, [
    isCalOverdueCollapsed,
    isCalDayCollapsed,
    isCalUndatedPeriodicCollapsed,
    isCalUndatedOnetimeCollapsed,
  ]);
  const pendingScrollTaskIdRef = useRef<string | null>(null);
  const [scrollAttempt, setScrollAttempt] = useState(0);

  const openSettings = useCallback((page: SettingsPageId = 'root') => {
    setSettingsPage(page);
    setIsSettingsModalOpen(true);
  }, []);

  useEffect(() => {
    initDiagnostics();
    void (async () => {
      try {
        await initDatabase();
        recordDiagEvent('db_init', 'ready');
      } catch (err) {
        recordDiagEvent('db_init_error', err instanceof Error ? err.message : String(err));
      }
    })();
  }, []);

  // PWA Web Share Target: production posts to /share and the service worker stashes the note.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const stashed = await takeSharedText();
      const params = new URLSearchParams(window.location.search);
      const hasShareQuery = ['share', 'text', 'title', 'url'].some((key) => params.has(key));
      if (hasShareQuery) {
        const url = new URL(window.location.href);
        ['share', 'text', 'title', 'url'].forEach((key) => url.searchParams.delete(key));
        window.history.replaceState({}, '', url.pathname + url.search);
      }
      if (cancelled || !stashed) return;
      setEditingTask({ title: stashed } as Task);
      setIsTaskModalOpen(true);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const liveTasks = useLiveQuery(() => db.tasks.toArray(), []);
  const allTasks = liveTasks ?? EMPTY_TASKS;

  const {
    status: syncStatus,
    syncNow,
    refreshStatus: refreshSyncStatus,
    scheduleSync,
    dismissAuthPrompt,
  } = useAutoSync();
  const pwaUpdateWaiting = usePwaUpdateWaiting();
  const [staleCheckNowMs, setStaleCheckNowMs] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setStaleCheckNowMs(Date.now());
    }, 0);
    return () => window.clearTimeout(timer);
  }, [todayKey, syncStatus.lastSyncedAt]);
  const isSyncStale = useMemo(
    () => Boolean(syncStatus.account) && isLocalSnapshotStale(syncStatus.lastSyncedAt, staleCheckNowMs),
    [syncStatus.account, syncStatus.lastSyncedAt, staleCheckNowMs]
  );

  useEffect(() => {
    return subscribeSyncCompleted((result) => {
      if (!result.staleReplaced) return;
      const preserved = result.preservedNewTasksCount ?? 0;
      const discarded = result.discardedStaleEditsCount ?? 0;
      if (preserved > 0 && discarded > 0) {
        showInfoToast(
          `Synced latest tasks from Google Drive. Kept ${preserved} new task${preserved === 1 ? '' : 's'}; ${discarded} edit${discarded === 1 ? '' : 's'} to outdated tasks ${discarded === 1 ? 'was' : 'were'} replaced.`
        );
      } else if (preserved > 0) {
        showInfoToast(
          `Synced latest tasks from Google Drive. Kept ${preserved} new task${preserved === 1 ? '' : 's'}.`
        );
      } else if (discarded > 0) {
        showInfoToast(
          `Synced latest tasks from Google Drive (${discarded} edit${discarded === 1 ? '' : 's'} to outdated tasks ${discarded === 1 ? 'was' : 'were'} replaced).`
        );
      }
    });
  }, [showInfoToast]);

  const {
    activeTasks,
    displayedTasks,
    calCompletedTasks,
    calOverdueTasks,
    customOverdueTasks,
    customRecurringTasks,
    customSoonTasks,
    customCompletedTasks,
    soonTasks,
    somedayTasks,
    snoozedCount,
  } = useDerivedTasks({
    allTasks,
    calSelectedDate,
    todayKey,
    todayDate,
    prefs,
  });

  const openCapture = useCallback(() => {
    setEditingTask(null);
    setIsTaskModalOpen(true);
  }, []);

  const closeTaskEditor = useCallback(() => {
    setIsTaskModalOpen(false);
    setEditingTask(null);
  }, []);

  const handleAfterCreateTask = useCallback((saved: Task) => {
    pendingScrollTaskIdRef.current = saved.id;
    setScrollAttempt((attempt) => attempt + 1);
  }, []);

  const {
    changeDatePickerRef,
    logDatePickerRef,
    snoozeTarget,
    setSnoozeTarget,
    skipOccurrenceTask,
    setSkipOccurrenceTask,
    deleteConfirmTask,
    setDeleteConfirmTask,
    pendingMove,
    setPendingMove,
    taskCardActions,
    handleReorder,
    handleCalendarDayReorder,
    handleStopRepeating,
    handleSave,
    handleConfirmSnooze,
    handleSnoozeAllRecurring,
    handleUnsnoozeAll,
    handleMoveToSoon,
    handleConfirmChangeDateTask,
    handleConfirmMoveOccurrence,
    handleConfirmMoveSeries,
    handleConfirmLogDate,
    handleRemoveCompletionTimestamp,
    handleUpdateCompletionDate,
    handleConfirmSkipOccurrence,
    handleUnskipOccurrence,
    handleConfirmDelete,
    handleConsumeUndo,
  } = useTaskActions({
    activeTasks,
    selectedTaskId,
    editingTask,
    setEditingTask,
    setIsTaskModalOpen,
    closeTaskEditor,
    calSelectedDate,
    todayKey,
    todayDate,
    newTaskPosition: prefs.newTaskPosition,
    hideCompleted: prefs.hideCompleted,
    showOverdue: prefs.showOverdue,
    activeView,
    isSearchOpen,
    scheduleSync,
    showUndoToast,
    showInfoToast,
    takePendingUndo,
    endUndoConsume,
    onAfterCreateTask: handleAfterCreateTask,
    setCollapsedGroups,
  });

  useEffect(() => {
    const pendingScrollTaskId = pendingScrollTaskIdRef.current;
    if (!pendingScrollTaskId) return;
    if (!allTasks.some((t) => t.id === pendingScrollTaskId)) return;
    pendingScrollTaskIdRef.current = null;
    const taskEl = findTaskElementById(pendingScrollTaskId);
    if (taskEl) {
      scrollTaskElementIntoView(taskEl);
    }
  }, [
    scrollAttempt,
    allTasks,
    activeView,
    prefs.showDated,
    prefs.showRecurring,
    prefs.showUndated,
    isSearchOpen,
    calSelectedDate,
    collapsedGroups,
  ]);

  const formatCalendarDayHeading = (dateStr: string): string => {
    if (dateStr === todayKey) return 'Today';
    if (dateStr === formatDate(addDays(todayDate, 1))) return 'Tomorrow';
    if (dateStr === formatDate(addDays(todayDate, -1))) return 'Yesterday';
    const [y, m, d] = dateStr.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString(undefined, {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
    });
  };

  const openSearch = useCallback(() => {
    cancelPull();
    savedCalScrollTopRef.current = calScrollRef.current?.scrollTop ?? null;
    setOverflowAnchor(null);
    setIsSearchOpen(true);
  }, [cancelPull]);

  const closeSearch = useCallback((restoreFocus = true) => {
    restoreNavFocusRef.current = restoreFocus;
    setIsSearchOpen(false);
    setSearchQuery('');
  }, []);

  const handleJumpToDate = useCallback(
    (dateStr: string, expandCompleted: boolean) => {
      savedCalScrollTopRef.current = null;
      restoreNavFocusRef.current = false;
      setIsSearchOpen(false);
      setActiveView((prev) => (prev === 'custom' && prefs.showDated ? 'custom' : 'calendar'));
      setSearchQuery('');
      if (expandCompleted) {
        if (prefs.hideCompleted) {
          updatePrefs({ hideCompleted: false });
        }
        setCollapsedGroups((prev) =>
          prev['cal-completed'] ? { ...prev, 'cal-completed': false } : prev
        );
      }
      const [y, m] = dateStr.split('-').map(Number);
      if (!Number.isNaN(y) && !Number.isNaN(m)) {
        applyCalendarTarget({ year: y, monthIndex: m - 1, dateStr });
      }
    },
    [applyCalendarTarget, prefs.hideCompleted, prefs.showDated, updatePrefs]
  );

  useLayoutEffect(() => {
    if (isSearchOpen) return;
    if (savedCalScrollTopRef.current != null && calScrollRef.current) {
      calScrollRef.current.scrollTop = savedCalScrollTopRef.current;
    }
    savedCalScrollTopRef.current = null;
    if (restoreNavFocusRef.current) {
      restoreNavFocusRef.current = false;
      const focusTarget = navMenuButtonRef.current?.isConnected
        ? navMenuButtonRef.current
        : moreButtonRef.current;
      focusTarget?.focus({ preventScroll: true });
    }
  }, [isSearchOpen]);

  const hasBlockingModal =
    isTaskModalOpen ||
    isSettingsModalOpen ||
    isNavDrawerOpen ||
    !!overflowAnchor ||
    !!snoozeTarget ||
    showShortcutsHelp ||
    !!skipOccurrenceTask ||
    !!deleteConfirmTask ||
    !!pendingMove ||
    isMonthYearPickerOpen;

  const canUseNavShortcuts = !isSearchOpen && !hasBlockingModal;
  const switchView = (view: ActiveMainView) => () => {
    setOverflowAnchor(null);
    setActiveView(view);
  };

  useKeyboardShortcuts(
    {
      onCapture: !hasBlockingModal ? () => openCapture() : undefined,
      onSearch: canUseNavShortcuts ? openSearch : undefined,
      onViewTasks: canUseNavShortcuts ? switchView('custom') : undefined,
      onViewCalendar: canUseNavShortcuts ? switchView('calendar') : undefined,
      onViewSoon: canUseNavShortcuts ? switchView('soon') : undefined,
      onViewSomeday: canUseNavShortcuts ? switchView('someday') : undefined,
      onViewRecurring: canUseNavShortcuts ? switchView('recurring') : undefined,
      onToday: canUseNavShortcuts
        ? () => {
            setOverflowAnchor(null);
            if (!hasCalendarGrid) {
              setActiveView('calendar');
            }
            handleJumpToToday();
          }
        : undefined,
      onPrevPeriod:
        canUseNavShortcuts && hasCalendarGrid ? () => handleStepCalendar(-1) : undefined,
      onNextPeriod:
        canUseNavShortcuts && hasCalendarGrid ? () => handleStepCalendar(1) : undefined,
      onEscape: () => {
        if (pendingMove) return;
        if (showShortcutsHelp) {
          setShowShortcutsHelp(false);
          return;
        }
        if (deleteConfirmTask) {
          setDeleteConfirmTask(null);
          return;
        }
        if (skipOccurrenceTask) {
          setSkipOccurrenceTask(null);
          return;
        }
        if (isTaskModalOpen) {
          closeTaskEditor();
          return;
        }
        if (isSettingsModalOpen) {
          setIsSettingsModalOpen(false);
          return;
        }
        if (isNavDrawerOpen) {
          setIsNavDrawerOpen(false);
          return;
        }
        if (isSearchOpen) {
          if (searchQuery.length > 0) {
            setSearchQuery('');
            searchInputRef.current?.focus({ preventScroll: true });
          } else {
            closeSearch(true);
          }
        }
      },
      onOpenHelp: !hasBlockingModal ? () => setShowShortcutsHelp(true) : undefined,
    },
    !isMonthYearPickerOpen && !pendingMove
  );

  const toggleGroup = (id: string) => {
    setCollapsedGroups((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const todayDateStr = todayKey;
  const isOnToday =
    calSelectedDate === todayDateStr &&
    calYear === todayDate.getFullYear() &&
    calMonth === todayDate.getMonth();
  const calFocusStr = calSelectedDate || todayDateStr;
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

  const openOverflow = (e: React.MouseEvent<HTMLButtonElement>) => {
    setOverflowAnchor(e.currentTarget.getBoundingClientRect());
  };

  const renderOverflowButton = (variant: 'desktop' | 'mobile') => (
    <button
      ref={moreButtonRef}
      type="button"
      className={`${
        variant === 'desktop'
          ? 'shrink-0 w-8 h-8'
          : 'w-9 h-9 sm:w-10 sm:h-10 compact-landscape:w-8 compact-landscape:h-8'
      } flex items-center justify-center text-ink hover:bg-sidebar rounded-lg transition-colors cursor-pointer`}
      onClick={openOverflow}
      title="More options"
      aria-label="More options"
      aria-haspopup="menu"
      aria-expanded={!!overflowAnchor}
    >
      <MoreVertical
        className={`${variant === 'desktop' ? 'w-4 h-4' : 'w-5 h-5'} text-secondary`}
        strokeWidth={2}
      />
    </button>
  );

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
          showDetails={prefs.showDetails}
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

  const formatSelectedDaySubtitle = (dateStr: string): string | null => {
    const [y, m, d] = dateStr.split('-').map(Number);
    const formatted = new Date(y, m - 1, d).toLocaleDateString(undefined, {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
    });
    if (formatted === formatCalendarDayHeading(dateStr)) {
      return y !== todayDate.getFullYear() ? String(y) : null;
    }
    return formatted;
  };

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
              collapsed={!!collapsedGroups['cal-day']}
              onToggle={() => toggleGroup('cal-day')}
              sticky={false}
            />
            {!collapsedGroups['cal-day'] &&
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
              showDetails={prefs.showDetails}
              collapsed={!!collapsedGroups['cal-undated-periodic']}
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
              showDetails={prefs.showDetails}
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

  const resolvedDefaults = resolveNewTaskDefaults({
    activeView,
    showDated: prefs.showDated,
    showUndated: prefs.showUndated,
    newTaskDefaultDate: prefs.newTaskDefaultDate,
    selectedDateStr: calSelectedDate,
  });
  const activeNav: NavDestinationId = isSearchOpen ? 'search' : activeView;
  const syncPhaseForUi: SyncStatusSnapshot['phase'] =
    syncStatus.phase === 'syncing'
      ? 'syncing'
      : syncStatus.lastError
        ? 'error'
        : syncStatus.phase;
  const syncNeedsAuth = Boolean(syncStatus.authPrompt);
  const syncAttention = getSyncAttention(syncPhaseForUi, syncNeedsAuth);

  const selectMainView = (view: ActiveMainView) => {
    setIsSearchOpen(false);
    setOverflowAnchor(null);
    setActiveView(view);
  };

  const handleSyncNow = async () => {
    const res = await syncNow(true);
    if (res.backupMissing) {
      setConfirmCreateMissingBackup(true);
    }
    return res;
  };

  const sharedNavProps = {
    activeNav,
    syncPhase: syncPhaseForUi,
    syncNeedsAuth,
    isSignedIn: Boolean(syncStatus.account),
    snoozedCount,
    onSelectCustom: () => selectMainView('custom'),
    onSelectCalendar: () => selectMainView('calendar'),
    onSelectSoon: () => selectMainView('soon'),
    onSelectSomeday: () => selectMainView('someday'),
    onSelectRecurring: () => selectMainView('recurring'),
    onSelectSearch: openSearch,
    onSignIn: () => openSettings('account'),
    onUnsnoozeAll: handleUnsnoozeAll,
    onSyncNow: () => {
      void handleSyncNow();
    },
    onUpdateApp: triggerAppUpdate,
    onOpenSettings: () => openSettings('root'),
  };

  const quickAddProps = {
    isOpen: isTaskModalOpen,
    onClose: closeTaskEditor,
    onSave: handleSave,
    initialTask: editingTask,
    defaultDueAt: resolvedDefaults.dueAt,
    defaultSomeday: resolvedDefaults.someday,
    onRequestDelete: setDeleteConfirmTask,
    onLogCompletionDate: handleConfirmLogDate,
    onRemoveCompletionTimestamp: handleRemoveCompletionTimestamp,
    onUpdateCompletionDate: handleUpdateCompletionDate,
    onUnskipOccurrence: handleUnskipOccurrence,
  };

  const renderNavMenuButton = () => (
    <NavMenuButton
      buttonRef={navMenuButtonRef}
      onClick={() => setIsNavDrawerOpen(true)}
      expanded={isNavDrawerOpen}
      syncAttention={syncAttention}
    />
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

  const toggleTaskSource = (key: 'showDated' | 'showRecurring' | 'showUndated') => {
    const enabledCount =
      Number(prefs.showDated) + Number(prefs.showRecurring) + Number(prefs.showUndated);
    if (prefs[key] && enabledCount <= 1 && (key !== 'showUndated' || activeView === 'custom')) {
      return;
    }
    updatePrefs({ [key]: !prefs[key] });
  };

  const renderPureSoonList = (centered: boolean) => (
    <SoonView
      soonTasks={soonTasks}
      showDetails={prefs.showDetails}
      centered={centered}
      onDragActiveChange={handleDragActiveChange}
      onReorderSoon={handleReorder}
      {...taskCardActions}
    />
  );

  return (
    <div className="h-dvh bg-canvas desktop:bg-surface text-ink flex flex-col desktop:flex-row overflow-hidden safe-x">
      {layout.isDesktop && (
        <DesktopSidebar
          wide={layout.isWideDesktop}
          onOpenShortcuts={() => setShowShortcutsHelp(true)}
          {...sharedNavProps}
        />
      )}

      <div className="flex-1 flex min-w-0 min-h-0 relative overflow-hidden">
        <div className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
          {isSyncStale && syncStatus.lastSyncedAt && (
            <div
              role="status"
              data-testid="stale-sync-banner"
              className="shrink-0 flex items-center justify-between gap-2 px-3 sm:px-5 py-2 text-[13px] bg-amber-500/10 border-b border-amber-500/30 text-warning-text"
            >
              <div className="flex items-center gap-2 min-w-0">
                <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span className="truncate">
                  Tasks haven&apos;t synced since{' '}
                  {new Date(syncStatus.lastSyncedAt).toLocaleDateString(undefined, {
                    month: 'short',
                    year: 'numeric',
                  })}
                  . Sync before editing existing tasks.
                </span>
              </div>
              {pwaUpdateWaiting ? (
                <button
                  type="button"
                  onClick={triggerAppUpdate}
                  className="shrink-0 px-2.5 py-1 rounded-lg text-xs font-semibold bg-accent hover:bg-accent-hover text-white cursor-pointer"
                >
                  Update app
                </button>
              ) : (
                <button
                  type="button"
                  disabled={syncStatus.phase === 'syncing'}
                  onClick={() => {
                    void handleSyncNow();
                  }}
                  className="shrink-0 px-2.5 py-1 rounded-lg text-xs font-semibold bg-accent hover:bg-accent-hover text-white disabled:opacity-60 cursor-pointer"
                >
                  {syncStatus.phase === 'syncing' ? 'Syncing…' : 'Sync now'}
                </button>
              )}
            </div>
          )}
          {isSearchOpen ? (
            <TaskSearchView
              tasks={activeTasks}
              query={searchQuery}
              onQueryChange={setSearchQuery}
              onClose={() => closeSearch(true)}
              showDetails={prefs.showDetails}
              embedded={layout.isDesktop}
              selectedTaskId={selectedTaskId}
              onJumpToDate={handleJumpToDate}
              onComplete={taskCardActions.onComplete}
              onUncomplete={taskCardActions.onUncomplete}
              onEdit={taskCardActions.onEdit}
              onDelete={taskCardActions.onDelete}
              onMoveToSoon={handleMoveToSoon}
              onRequestChangeDate={taskCardActions.onRequestChangeDate}
              onRequestLogDate={taskCardActions.onRequestLogDate}
              onRequestSnooze={taskCardActions.onRequestSnooze}
              onRequestSkipOccurrence={taskCardActions.onRequestSkipOccurrence}
              onRequestDelete={taskCardActions.onRequestDelete}
              inputRef={searchInputRef}
            />
          ) : activeView === 'soon' ? (
            <>
              {renderSimpleViewHeader('Soon')}
              <div className="flex-1 flex min-h-0 relative">
                <main className="flex-1 min-w-0 flex flex-col min-h-0 bg-canvas desktop:bg-surface">
                  {renderPureSoonList(true)}
                </main>
              </div>
            </>
          ) : activeView === 'custom' && !prefs.showDated ? (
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
                    showDetails={prefs.showDetails}
                    collapsedGroups={collapsedGroups}
                    layoutMode={layout.isSplit ? 'two-column' : 'stacked'}
                    onToggleGroup={toggleGroup}
                    onDragActiveChange={handleDragActiveChange}
                    onReorderSoon={handleReorder}
                    {...taskCardActions}
                  />
                </main>
              </div>
            </>
          ) : activeView === 'someday' ? (
            <SomedayTasksView
              tasks={somedayTasks}
              showDetails={prefs.showDetails}
              embedded={layout.isDesktop}
              headerLeft={!layout.isDesktop ? renderNavMenuButton() : undefined}
              headerRight={renderOverflowButton(layout.isDesktop ? 'desktop' : 'mobile')}
              selectedTaskId={selectedTaskId}
              onReorder={handleReorder}
              onDragActiveChange={handleDragActiveChange}
              onComplete={taskCardActions.onComplete}
              onUncomplete={taskCardActions.onUncomplete}
              onEdit={taskCardActions.onEdit}
              onDelete={taskCardActions.onDelete}
              onMoveToSoon={handleMoveToSoon}
              onRequestChangeDate={taskCardActions.onRequestChangeDate}
              onRequestDelete={taskCardActions.onRequestDelete}
            />
          ) : activeView === 'recurring' ? (
            <RecurringTasksView
              tasks={activeTasks}
              showDetails={prefs.showDetails}
              embedded={layout.isDesktop}
              compactHeader={!layout.isSplit}
              headerLeft={!layout.isDesktop ? renderNavMenuButton() : undefined}
              headerRight={renderOverflowButton(layout.isDesktop ? 'desktop' : 'mobile')}
              selectedTaskId={selectedTaskId}
              onComplete={taskCardActions.onComplete}
              onUncomplete={taskCardActions.onUncomplete}
              onEdit={taskCardActions.onEdit}
              onDelete={taskCardActions.onDelete}
              onRequestChangeDate={taskCardActions.onRequestChangeDate}
              onRequestLogDate={taskCardActions.onRequestLogDate}
              onRequestSnooze={taskCardActions.onRequestSnooze}
              onRequestSkipOccurrence={taskCardActions.onRequestSkipOccurrence}
              onRequestDelete={taskCardActions.onRequestDelete}
              onSnoozeAllRecurring={handleSnoozeAllRecurring}
              onUnsnoozeAll={handleUnsnoozeAll}
            />
          ) : (
            <>
              {/* Non-Desktop Top Header (Portrait, Compact Landscape, Medium Split) */}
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

              {/* Main Content Area */}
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
            </>
          )}
        </div>

        {layout.isDesktop && (
          <QuickAddSheet
            presentation="drawer"
            overlayDrawer={isThreePaneDashboard}
            {...quickAddProps}
          />
        )}
      </div>

      <UndoToast
        toast={undoToast}
        onDismiss={hideUndoToast}
        onUndo={() => {
          void handleConsumeUndo();
        }}
      />
      <SyncReconnectPrompt
        authPrompt={syncStatus.authPrompt}
        hidden={isSettingsModalOpen || Boolean(undoToast)}
        isStale={isSyncStale}
        onReconnect={handleSyncNow}
        onDismiss={() => dismissAuthPrompt?.()}
      />

      {/* FAB (all layouts; hidden on desktop while the right-hand task drawer is open) */}
      {!(layout.isDesktop && isTaskModalOpen) && (
        <button
          type="button"
          onClick={() => openCapture()}
          className="fixed z-40 w-14 h-14 compact-landscape:w-12 compact-landscape:h-12 rounded-full bg-accent hover:bg-accent-hover text-white flex items-center justify-center shadow-[0_6px_18px_rgba(71,114,250,0.35)] cursor-pointer hover:scale-105 active:scale-95 transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-surface"
          style={{
            bottom: 'calc(16px + env(safe-area-inset-bottom))',
            right: 'max(20px, env(safe-area-inset-right))',
          }}
          title={layout.isDesktop ? 'Add task (N)' : 'Add task'}
          aria-label="Add task"
          aria-keyshortcuts="n"
        >
          <Plus className="w-7 h-7 compact-landscape:w-6 compact-landscape:h-6" strokeWidth={2.25} />
        </button>
      )}

      {!layout.isDesktop && <QuickAddSheet presentation="sheet" {...quickAddProps} />}

      {!layout.isDesktop && (
        <NavigationDrawer
          open={isNavDrawerOpen}
          onClose={() => setIsNavDrawerOpen(false)}
          {...sharedNavProps}
        />
      )}

      <SettingsPage
        key={isSettingsModalOpen ? `open-${settingsPage}` : 'closed'}
        isOpen={isSettingsModalOpen}
        initialPage={settingsPage}
        onClose={() => setIsSettingsModalOpen(false)}
        tasks={allTasks}
        syncStatus={syncStatus}
        onSyncStatusChange={() => refreshSyncStatus()}
        suppressEscape={showShortcutsHelp}
        diagnosticsContext={{
          calSelectedDate,
          collapsedGroups,
          hideCompleted: prefs.hideCompleted,
        }}
      />

      <OverflowMenu
        open={!!overflowAnchor}
        anchor={overflowAnchor}
        showDetails={prefs.showDetails}
        hideCompleted={prefs.hideCompleted}
        showOverdue={prefs.showOverdue}
        showDated={prefs.showDated}
        showRecurring={prefs.showRecurring}
        showUndated={prefs.showUndated}
        toggleMode={
          activeView === 'custom' ? 'custom' : activeView === 'calendar' ? 'calendar' : 'none'
        }
        onClose={() => setOverflowAnchor(null)}
        onToggleDetails={() => updatePrefs({ showDetails: !prefs.showDetails })}
        onToggleHideCompleted={() => updatePrefs({ hideCompleted: !prefs.hideCompleted })}
        onToggleShowOverdue={() => updatePrefs({ showOverdue: !prefs.showOverdue })}
        onToggleShowDated={() => toggleTaskSource('showDated')}
        onToggleShowRecurring={() => toggleTaskSource('showRecurring')}
        onToggleShowUndated={() => toggleTaskSource('showUndated')}
        undoLabel={pendingUndo?.message}
        onUndo={
          pendingUndo
            ? () => {
                void handleConsumeUndo();
              }
            : undefined
        }
      />

      <InstallPrompt />

      <ShortcutsHelpDialog open={showShortcutsHelp} onClose={() => setShowShortcutsHelp(false)} />

      {/* Swipe Action Dialogs */}
      <ChangeDatePicker
        ref={changeDatePickerRef}
        completedMaxDate={todayDateStr}
        onSaveTask={handleConfirmChangeDateTask}
      />
      <ChangeDatePicker
        ref={logDatePickerRef}
        maxDate={todayDateStr}
        ariaLabel="Log completion date"
        testId="log-date-native-input"
        onSave={handleConfirmLogDate}
      />
      <SnoozeChoiceMenu
        open={!!snoozeTarget}
        anchorRect={snoozeTarget?.anchorRect ?? null}
        todayStr={todayDateStr}
        minDate={getMinimumSnoozeDate(snoozeTarget?.task ?? null, todayDate)}
        currentSnoozedUntil={snoozeTarget?.task.snoozedUntil ?? null}
        onClose={() => setSnoozeTarget(null)}
        onSelectDate={(dateStr) => {
          if (snoozeTarget) void handleConfirmSnooze(snoozeTarget.task.id, dateStr);
        }}
        onUnsnooze={() => {
          if (snoozeTarget) void handleConfirmSnooze(snoozeTarget.task.id, null);
        }}
      />

      <MoveRecurringDialog
        isOpen={!!pendingMove}
        task={pendingMove?.rawTask ?? null}
        fromDate={pendingMove?.fromDate ?? null}
        toDate={pendingMove?.toDate ?? null}
        textChanged={pendingMove?.textChanged}
        today={todayDate}
        onClose={() => setPendingMove(null)}
        onMoveOccurrence={handleConfirmMoveOccurrence}
        onMoveSeries={handleConfirmMoveSeries}
      />

      <SkipOccurrenceDialog
        isOpen={!!skipOccurrenceTask}
        task={skipOccurrenceTask}
        onClose={() => setSkipOccurrenceTask(null)}
        onConfirm={handleConfirmSkipOccurrence}
      />

      <DeleteConfirmDialog
        isOpen={!!deleteConfirmTask}
        task={deleteConfirmTask}
        onClose={() => setDeleteConfirmTask(null)}
        onConfirm={handleConfirmDelete}
        onStopRepeating={handleStopRepeating}
      />

      <MonthYearPickerDialog
        isOpen={isMonthYearPickerOpen}
        year={calYear}
        monthIndex={calMonth}
        today={todayDate}
        onSelect={handleSelectMonthYear}
        onJumpToToday={handleJumpToToday}
        onClose={() => setIsMonthYearPickerOpen(false)}
      />

      <ConfirmDialog
        open={confirmCreateMissingBackup}
        title="Google Drive backup not found"
        confirmLabel="Create new backup"
        tone="primary"
        onCancel={() => setConfirmCreateMissingBackup(false)}
        onConfirm={() => {
          setConfirmCreateMissingBackup(false);
          void syncNow(true, { allowCreateIfMissing: true });
        }}
        message={
          <p>
            Your previous Google Drive backup wasn&apos;t found—it may have been deleted on another device.
            Create a new backup using the tasks currently on this device? Cancel if you want to sign out in Settings instead.
          </p>
        }
      />
    </div>
  );
}

export default App;
