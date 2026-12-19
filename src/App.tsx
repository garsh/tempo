import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useLatest } from './hooks/useLatest';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  completeTask,
  db,
  initDatabase,
  logTaskCompletion,
  moveRecurringOccurrenceOnly,
  moveRecurringSeries,
  removeTaskCompletion,
  reorderTasks,
  restoreTaskSnapshot,
  restoreTaskSnapshots,
  saveTask,
  setTaskEndOnDate,
  setTaskSnoozedUntil,
  skipTaskOccurrence,
  snoozeAllRecurringTasks,
  softDeleteTask,
  stopRecurringTask,
  uncompleteTask,
  undoCompleteUndatedTask,
  unsnoozeAllTasks,
  unskipTaskOccurrence,
  updateTaskCompletionDate,
} from './db/db';
import type { Task, TaskInput } from './types/task';
import {
  addDays,
  formatDate,
  formatShortSnoozeDate,
  getDueDatePart,
  getMinimumSnoozeDate,
  getNextUncompletedOccurrenceDate,
  getWindowProgress,
  isCompleted,
  isFixedRecurring,
  isSomedayTask,
  isTaskActivelySnoozed,
  isUndatedOneTime,
  isWindowPeriodic,
  parseDate,
  projectTaskForDate,
  type WindowProgress,
} from './domain/recurrence';
import { recurrenceRulesEqual, type RecurringMoveScope } from './domain/moveRecurring';
import {
  sortTasksForDailyView,
  sortUndatedOneTimeTasks,
  sortWindowTasks,
} from './domain/sorting';
import { usePrefs } from './prefs/prefs';
import { completedTasksOnDate, shiftMonth, tasksDueOnDate } from './domain/calendar';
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
import { subscribeSyncCompleted } from './sync/autoSync';
import { isLocalSnapshotStale } from './sync/googleDrive';
import { useAutoSync } from './hooks/useAutoSync';
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts';
import { useCalendarPullGesture } from './hooks/useCalendarPullGesture';
import { useLayoutMode } from './hooks/useLayoutMode';
import { useTodayKey } from './hooks/useTodayKey';
import { useUndoToast } from './hooks/useUndoToast';
import { TaskCard } from './components/TaskCard';
import { ReorderableTaskList } from './components/ReorderableTaskList';
import { QuickAddSheet } from './components/QuickAddSheet';
import { SettingsPage, type SettingsPageId } from './components/settings/SettingsPage';
import {
  CalendarMonthView,
  type CalendarMonthHandle,
} from './components/CalendarMonthView';
import {
  SwipeableMonthTitle,
  type SwipeableMonthTitleHandle,
} from './components/calendar/SwipeableMonthTitle';
import { TodayCalendarIcon } from './components/calendar/TodayCalendarIcon';
import { MonthYearPickerDialog } from './components/calendar/MonthYearPickerDialog';
import {
  ChangeDatePicker,
  type ChangeDatePickerHandle,
} from './components/dialogs/ChangeDatePicker';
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
import { DesktopSidebar, type DesktopNavItem } from './components/shell/DesktopSidebar';
import { NavigationDrawer, NavMenuButton } from './components/shell/NavigationDrawer';
import { getSyncAttention } from './components/shell/syncAttention';
import { OverflowMenu } from './components/menu/OverflowMenu';
import { TaskSearchView } from './components/search/TaskSearchView';
import {
  PeriodicTasksSection,
  SoonTasksSection,
  SoonView,
  TasksOffCalendarView,
} from './components/TasksView';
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

interface PendingRecurringMove {
  source: 'sheet' | 'picker';
  rawTask: Task;
  fromDate: string;
  toDate: string | null;
  title: string;
  notes?: string;
  textChanged: boolean;
}

function isWindowProgressOverdue(progress: WindowProgress | null | undefined): boolean {
  return progress?.stage === 'at_or_past_max' && (progress.daysUntilMax ?? 0) < 0;
}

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
    setCalYear((y) => (y === prevDate.getFullYear() && calMonth === prevDate.getMonth() ? nextDate.getFullYear() : y));
    setCalMonth((m) => (calYear === prevDate.getFullYear() && m === prevDate.getMonth() ? nextDate.getMonth() : m));
  }, [todayKey, calYear, calMonth]);

  const effectiveExpanded = layout.isSplit ? true : calExpanded;
  const hasCalendarGrid =
    activeView === 'calendar' || (activeView === 'tasks' && prefs.showDated);
  const isThreePaneDashboard =
    layout.isThreePane &&
    activeView === 'tasks' &&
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
      const next = stepCalendarView({
        expanded: effectiveExpanded,
        year: current.year,
        monthIndex: current.monthIndex,
        selectedDateStr: current.selectedDateStr,
        delta,
        today: new Date(),
      });
      applyCalendarTarget(next);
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
  const changeDatePickerRef = useRef<ChangeDatePickerHandle | null>(null);
  const logDatePickerRef = useRef<ChangeDatePickerHandle | null>(null);
  const [snoozeTarget, setSnoozeTarget] = useState<{ task: Task; anchorRect?: DOMRect } | null>(null);
  const [skipOccurrenceTask, setSkipOccurrenceTask] = useState<Task | null>(null);
  const [deleteConfirmTask, setDeleteConfirmTask] = useState<Task | null>(null);
  const [pendingMove, setPendingMove] = useState<PendingRecurringMove | null>(null);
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
  const isSyncStale = useMemo(() => {
    void todayKey;
    return Boolean(syncStatus.account) && isLocalSnapshotStale(syncStatus.lastSyncedAt, Date.now());
  }, [syncStatus.account, syncStatus.lastSyncedAt, todayKey]);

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
  const activeTasks = useMemo(() => allTasks.filter((t) => !t.deletedAt), [allTasks]);

  const displayedTasks = useMemo(() => {
    if (calSelectedDate) {
      return sortTasksForDailyView(tasksDueOnDate(activeTasks, calSelectedDate));
    }
    return [];
  }, [calSelectedDate, activeTasks]);

  const calCompletedTasks = useMemo(() => {
    if (!calSelectedDate || prefs.hideCompleted) return [];
    return sortTasksForDailyView(completedTasksOnDate(activeTasks, calSelectedDate));
  }, [calSelectedDate, activeTasks, prefs.hideCompleted]);

  const todayDatedOverdueTasks = useMemo(() => {
    if (!prefs.showOverdue) return [];
    const overdue: Task[] = [];
    for (const t of activeTasks) {
      if (t.deletedAt || isCompleted(t)) continue;
      if (isFixedRecurring(t)) {
        const nextDate = getNextUncompletedOccurrenceDate(t, todayDate);
        if (nextDate && nextDate < todayKey) {
          overdue.push(projectTaskForDate(t, nextDate));
        }
      } else if (!t.recurrence && t.dueAt && getDueDatePart(t.dueAt) < todayKey) {
        overdue.push(t);
      }
    }
    const displayedKeys =
      calSelectedDate === todayKey
        ? new Set(displayedTasks.map((t) => `${t.id}:${t.dueAt || ''}`))
        : null;
    return sortTasksForDailyView(
      displayedKeys
        ? overdue.filter((t) => !displayedKeys.has(`${t.id}:${t.dueAt || ''}`))
        : overdue
    );
  }, [prefs.showOverdue, calSelectedDate, activeTasks, displayedTasks, todayDate, todayKey]);

  const calOverdueTasks = useMemo(() => {
    if (calSelectedDate !== todayKey) return [];
    return todayDatedOverdueTasks;
  }, [calSelectedDate, todayKey, todayDatedOverdueTasks]);

  const {
    visiblePeriodicTasks,
    overduePeriodicTasks,
    nonOverduePeriodicTasks,
    undatedOneTimeTasks,
    somedayTasks,
  } = useMemo(() => {
    const periodic: Task[] = [];
    const overduePeriodic: Task[] = [];
    const nonOverduePeriodic: Task[] = [];
    const progressById = new Map<string, WindowProgress | null>();
    const oneTime: Task[] = [];
    const someday: Task[] = [];

    for (const t of activeTasks) {
      if (t.deletedAt) continue;
      if (isWindowPeriodic(t)) {
        const prog = getWindowProgress(t, todayDate);
        if (prog?.visibleInTasks) {
          periodic.push(t);
          progressById.set(t.id, prog);
          if (isWindowProgressOverdue(prog)) {
            overduePeriodic.push(t);
          } else {
            nonOverduePeriodic.push(t);
          }
        }
      } else if (isSomedayTask(t) && !isCompleted(t)) {
        someday.push(t);
      } else if (isUndatedOneTime(t) && !isCompleted(t)) {
        oneTime.push(t);
      }
    }

    return {
      visiblePeriodicTasks: sortWindowTasks(periodic, todayDate, progressById),
      overduePeriodicTasks: sortWindowTasks(overduePeriodic, todayDate, progressById),
      nonOverduePeriodicTasks: sortWindowTasks(nonOverduePeriodic, todayDate, progressById),
      undatedOneTimeTasks: sortUndatedOneTimeTasks(oneTime),
      somedayTasks: sortUndatedOneTimeTasks(someday),
    };
  }, [activeTasks, todayDate]);

  const todayCompletedTasks = useMemo(() => {
    if (prefs.hideCompleted) return [];
    if (calSelectedDate === todayKey) return calCompletedTasks;
    return sortTasksForDailyView(completedTasksOnDate(activeTasks, todayKey));
  }, [prefs.hideCompleted, calSelectedDate, todayKey, calCompletedTasks, activeTasks]);

  const tasksIsOnSelectedToday = !prefs.showDated || calSelectedDate === todayKey;
  const tasksOverdueTasks = useMemo(() => {
    if (!prefs.showOverdue || !tasksIsOnSelectedToday) return [];
    return [...todayDatedOverdueTasks, ...overduePeriodicTasks];
  }, [prefs.showOverdue, tasksIsOnSelectedToday, todayDatedOverdueTasks, overduePeriodicTasks]);

  const tasksRecurringTasks = useMemo(() => {
    if (!prefs.showRecurring || !tasksIsOnSelectedToday) return [];
    return prefs.showOverdue ? nonOverduePeriodicTasks : visiblePeriodicTasks;
  }, [
    prefs.showRecurring,
    tasksIsOnSelectedToday,
    prefs.showOverdue,
    nonOverduePeriodicTasks,
    visiblePeriodicTasks,
  ]);

  const tasksSoonTasks = useMemo(() => {
    if (!prefs.showUndated) return [];
    return undatedOneTimeTasks;
  }, [prefs.showUndated, undatedOneTimeTasks]);

  const tasksCompletedTasks = useMemo(() => {
    if (prefs.hideCompleted) return [];
    return prefs.showDated ? calCompletedTasks : todayCompletedTasks;
  }, [prefs.hideCompleted, prefs.showDated, calCompletedTasks, todayCompletedTasks]);

  const snoozedCount = useMemo(() => {
    let count = 0;
    for (const t of activeTasks) {
      if (isTaskActivelySnoozed(t, todayDate)) count += 1;
    }
    return count;
  }, [activeTasks, todayDate]);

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
      setActiveView((prev) => (prev === 'tasks' && prefs.showDated ? 'tasks' : 'calendar'));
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

  const openCapture = useCallback(() => {
    setEditingTask(null);
    setIsTaskModalOpen(true);
  }, []);

  const closeTaskEditor = useCallback(() => {
    setIsTaskModalOpen(false);
    setEditingTask(null);
  }, []);

  const activeTasksRef = useLatest(activeTasks);
  const todayKeyRef = useLatest(todayKey);
  const hideCompletedRef = useLatest(prefs.hideCompleted);
  const activeViewRef = useLatest(activeView);
  const isSearchOpenRef = useLatest(isSearchOpen);

  const handleComplete = useCallback(async (id: string, dateStr?: string) => {
    const activeTasksNow = activeTasksRef.current;
    const target = activeTasksNow.find((t) => t.id === id) ?? (await db.tasks.get(id));
    const written = await completeTask(id, dateStr);
    scheduleSync();
    if (!target || !written) return;
    const meta = {
      taskId: target.id,
      title: target.title,
      baselineUpdatedAt: written.updatedAt,
    };
    if (isSomedayTask(target)) {
      showUndoToast(`Completed "${target.title}"`, async () => {
        await undoCompleteUndatedTask(id, { restoreSomeday: true });
        scheduleSync();
      }, meta);
    } else if (isUndatedOneTime(target)) {
      showUndoToast(`Completed "${target.title}"`, async () => {
        await undoCompleteUndatedTask(id);
        scheduleSync();
      }, meta);
    } else if (isWindowPeriodic(target)) {
      const targetDate = dateStr ?? todayKeyRef.current;
      showUndoToast(`Logged "${target.title}"`, async () => {
        await uncompleteTask(id, targetDate);
        scheduleSync();
      }, meta);
    } else {
      const currentTodayKey = todayKeyRef.current;
      const targetDate = dateStr ?? (target.dueAt ? getDueDatePart(target.dueAt) : currentTodayKey);
      const isOverdue = Boolean(
        (dateStr && dateStr < currentTodayKey) ||
          (!dateStr && target.dueAt && getDueDatePart(target.dueAt) < currentTodayKey)
      );
      if (hideCompletedRef.current || activeViewRef.current === 'recurring' || isSearchOpenRef.current || isOverdue) {
        showUndoToast(`Completed "${target.title}"`, async () => {
          await uncompleteTask(id, targetDate);
          scheduleSync();
        }, meta);
      }
    }
  }, [scheduleSync, showUndoToast, activeTasksRef, todayKeyRef, hideCompletedRef, activeViewRef, isSearchOpenRef]);

  const handleUncomplete = useCallback(async (id: string, dateStr?: string) => {
    await uncompleteTask(id, dateStr);
    scheduleSync();
  }, [scheduleSync]);

  const handleEdit = useCallback((task: Task) => {
    setEditingTask(task);
    setIsTaskModalOpen(true);
  }, []);

  const handleDelete = useCallback(async (id: string) => {
    const activeTasksNow = activeTasksRef.current;
    const previousTask = activeTasksNow.find((t) => t.id === id) ?? (await db.tasks.get(id));
    const written = await softDeleteTask(id);
    scheduleSync();
    if (!previousTask) return;
    const liveAfter = written ?? (await db.tasks.get(id));
    if (!liveAfter) return;
    showUndoToast(`Deleted "${previousTask.title}"`, async () => {
      await restoreTaskSnapshot(previousTask);
      scheduleSync();
    }, {
      taskId: previousTask.id,
      title: previousTask.title,
      baselineUpdatedAt: liveAfter.updatedAt,
    });
  }, [scheduleSync, showUndoToast, activeTasksRef]);

  const handleReorder = useCallback(
    (taskIds: string[], dateStr?: string) => {
      void reorderTasks(taskIds, dateStr).then(() => {
        scheduleSync();
      });
    },
    [scheduleSync]
  );

  const handleCalendarDayReorder = useCallback(
    (taskIds: string[]) => {
      handleReorder(taskIds, calSelectedDate ?? undefined);
    },
    [handleReorder, calSelectedDate]
  );

  const handleStopRepeating = useCallback(async (task: Task) => {
    if (editingTask?.id === task.id) {
      closeTaskEditor();
    }
    const res = await stopRecurringTask(task.id);
    scheduleSync();
    if (res) {
      showUndoToast(`Stopped "${task.title}"`, async () => {
        await setTaskEndOnDate(task.id, res.previousEndOnDate);
        scheduleSync();
      }, {
        taskId: task.id,
        title: task.title,
        baselineUpdatedAt: res.task.updatedAt,
      });
    }
  }, [closeTaskEditor, editingTask?.id, scheduleSync, showUndoToast]);

  const handleSave = async (
    taskData: TaskInput,
    options?: { recurringMoveScope?: RecurringMoveScope }
  ): Promise<boolean> => {
    const isCreating = !taskData.id;
    if (taskData.id) {
      const existing = await db.tasks.get(taskData.id);
      const fromDate = editingTask?.dueAt
        ? getDueDatePart(editingTask.dueAt)
        : existing?.dueAt
          ? getDueDatePart(existing.dueAt)
          : null;
      const toDate = taskData.dueAt ? getDueDatePart(taskData.dueAt) : null;

      if (
        existing &&
        isFixedRecurring(existing) &&
        taskData.recurrence &&
        isFixedRecurring({ recurrence: taskData.recurrence }) &&
        fromDate &&
        toDate &&
        fromDate !== toDate
      ) {
        const recurrenceChanged = !recurrenceRulesEqual(existing.recurrence, taskData.recurrence);
        if (!recurrenceChanged) {
          if (options?.recurringMoveScope === 'occurrence') {
            const res = await moveRecurringOccurrenceOnly({
              id: existing.id,
              fromDate,
              toDate,
              title: taskData.title,
              notes: taskData.notes,
            });
            setEditingTask(null);
            scheduleSync();
            if (res) {
              showUndoToast(`Moved occurrence of "${res.task.title}"`, async () => {
                await restoreTaskSnapshot(res.previousTask, res.task);
                scheduleSync();
              }, {
                taskId: res.task.id,
                title: res.task.title,
                baselineUpdatedAt: res.task.updatedAt,
              });
            }
            return true;
          }
          if (options?.recurringMoveScope === 'series') {
            const res = await moveRecurringSeries({
              id: existing.id,
              fromDate,
              toDate,
              title: taskData.title,
              notes: taskData.notes,
              newTaskPosition: prefs.newTaskPosition,
            });
            setEditingTask(null);
            scheduleSync();
            if (res) {
              showUndoToast(`Moved recurring task "${res.task.title}"`, async () => {
                await restoreTaskSnapshot(res.previousTask, res.task);
                scheduleSync();
              }, {
                taskId: res.task.id,
                title: res.task.title,
                baselineUpdatedAt: res.task.updatedAt,
              });
            }
            return true;
          }
          setPendingMove({
            source: 'sheet',
            rawTask: existing,
            fromDate,
            toDate,
            title: taskData.title,
            notes: taskData.notes,
            textChanged:
              existing.title !== taskData.title ||
              (existing.notes || undefined) !== taskData.notes,
          });
          return false;
        }
        const res = await moveRecurringSeries({
          id: existing.id,
          fromDate,
          toDate,
          title: taskData.title,
          notes: taskData.notes,
          explicitRecurrence: taskData.recurrence,
          newTaskPosition: prefs.newTaskPosition,
        });
        setEditingTask(null);
        scheduleSync();
        if (res) {
          showUndoToast(`Moved "${res.task.title}"`, async () => {
            await restoreTaskSnapshot(res.previousTask, res.task);
            scheduleSync();
          }, {
            taskId: res.task.id,
            title: res.task.title,
            baselineUpdatedAt: res.task.updatedAt,
          });
        }
        return true;
      }
    }

    const saved = await saveTask(taskData, { newTaskPosition: prefs.newTaskPosition });
    setEditingTask(null);
    scheduleSync();
    if (isCreating && prefs.newTaskPosition === 'bottom' && saved?.id) {
      if (isUndatedOneTime(saved)) {
        setCollapsedGroups((prev) =>
          prev['cal-undated-onetime']
            ? { ...prev, 'cal-undated-onetime': false }
            : prev
        );
      } else if (isWindowPeriodic(saved)) {
        const isSavedOverdue = isWindowProgressOverdue(getWindowProgress(saved, todayDate));
        const targetGroup =
          isSavedOverdue && prefs.showOverdue ? 'cal-overdue' : 'cal-undated-periodic';
        setCollapsedGroups((prev) =>
          prev[targetGroup] ? { ...prev, [targetGroup]: false } : prev
        );
      } else if (saved.dueAt && getDueDatePart(saved.dueAt) < todayKey) {
        setCollapsedGroups((prev) =>
          prev['cal-overdue'] ? { ...prev, 'cal-overdue': false } : prev
        );
      } else if (saved.dueAt) {
        setCollapsedGroups((prev) =>
          prev['cal-day'] ? { ...prev, 'cal-day': false } : prev
        );
      }
      pendingScrollTaskIdRef.current = saved.id;
      setScrollAttempt((attempt) => attempt + 1);
    }
    return true;
  };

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

  const handleRequestChangeDate = useCallback((task: Task, anchorRect?: DOMRect) => {
    if (isFixedRecurring(task) && task.completedAt == null) {
      const rawTask = activeTasksRef.current.find((t) => t.id === task.id) ?? task;
      const fromDate = task.dueAt
        ? getDueDatePart(task.dueAt)
        : rawTask.dueAt
          ? getDueDatePart(rawTask.dueAt)
          : null;
      if (fromDate) {
        setPendingMove({
          source: 'picker',
          rawTask,
          fromDate,
          toDate: null,
          title: rawTask.title,
          notes: rawTask.notes,
          textChanged: false,
        });
        return;
      }
    }
    changeDatePickerRef.current?.open(task, anchorRect);
  }, [activeTasksRef]);

  const handleRequestLogDate = useCallback((task: Task, anchorRect?: DOMRect) => {
    logDatePickerRef.current?.open(task, anchorRect);
  }, []);

  const handleRequestSnooze = useCallback((task: Task, anchorRect?: DOMRect) => {
    setSnoozeTarget({ task, anchorRect });
  }, []);

  const handleConfirmSnooze = useCallback(
    async (taskId: string, snoozedUntil: string | null) => {
      const today = todayKeyRef.current;
      const res = await setTaskSnoozedUntil(taskId, snoozedUntil, today);
      if (!res) return;
      scheduleSync();
      const dateLabel = snoozedUntil
        ? formatShortSnoozeDate(snoozedUntil, parseDate(today))
        : null;
      const msg = dateLabel
        ? `Snoozed "${res.task.title}" until ${dateLabel}`
        : `Unsnoozed "${res.task.title}"`;
      showUndoToast(
        msg,
        async () => {
          await restoreTaskSnapshot(res.previousTask, res.task);
          scheduleSync();
        },
        {
          taskId: res.task.id,
          title: res.task.title,
          baselineUpdatedAt: res.task.updatedAt,
        }
      );
    },
    [scheduleSync, showUndoToast, todayKeyRef]
  );

  const handleSnoozeAllRecurring = useCallback(
    async (snoozedUntil: string) => {
      const today = todayKeyRef.current;
      const { updatedTasks, previousTasks } = await snoozeAllRecurringTasks(snoozedUntil, today);
      const dateLabel = formatShortSnoozeDate(snoozedUntil, parseDate(today));
      if (updatedTasks.length === 0) {
        showInfoToast(`No recurring routines needed snoozing past ${dateLabel}`);
        return;
      }
      scheduleSync();
      const count = updatedTasks.length;
      const pairs = previousTasks.map((prev, i) => ({
        previousTask: prev,
        currentTask: updatedTasks[i],
      }));
      showUndoToast(
        `Snoozed ${count} ${count === 1 ? 'routine' : 'routines'} until ${dateLabel}`,
        async () => {
          await restoreTaskSnapshots(pairs);
          scheduleSync();
        },
        {
          taskId: updatedTasks[0].id,
          title: updatedTasks[0].title,
          baselineUpdatedAt: updatedTasks[0].updatedAt,
          bulkBaselines: updatedTasks.map((t) => ({
            taskId: t.id,
            title: t.title,
            baselineUpdatedAt: t.updatedAt,
          })),
        }
      );
    },
    [scheduleSync, showInfoToast, showUndoToast, todayKeyRef]
  );

  const handleUnsnoozeAll = useCallback(async () => {
    const today = todayKeyRef.current;
    const { updatedTasks, previousTasks } = await unsnoozeAllTasks(today);
    if (updatedTasks.length === 0) return;
    scheduleSync();
    const count = updatedTasks.length;
    const pairs = previousTasks.map((prev, i) => ({
      previousTask: prev,
      currentTask: updatedTasks[i],
    }));
    showUndoToast(
      `Unsnoozed ${count} ${count === 1 ? 'routine' : 'routines'}`,
      async () => {
        await restoreTaskSnapshots(pairs);
        scheduleSync();
      },
      {
        taskId: updatedTasks[0].id,
        title: updatedTasks[0].title,
        baselineUpdatedAt: updatedTasks[0].updatedAt,
        bulkBaselines: updatedTasks.map((t) => ({
          taskId: t.id,
          title: t.title,
          baselineUpdatedAt: t.updatedAt,
        })),
      }
    );
  }, [scheduleSync, showUndoToast, todayKeyRef]);

  const handleMoveToSoon = useCallback(
    async (task: Task) => {
      const activeTasksNow = activeTasksRef.current;
      const previousTask =
        activeTasksNow.find((t) => t.id === task.id) ?? (await db.tasks.get(task.id));
      if (!previousTask) return;
      const written = await saveTask(
        {
          id: previousTask.id,
          title: previousTask.title,
          notes: previousTask.notes,
          dueAt: null,
          recurrence: null,
          someday: false,
        },
        { newTaskPosition: prefs.newTaskPosition }
      );
      scheduleSync();
      if (!written) return;
      showUndoToast(
        `Moved "${previousTask.title}" to Soon`,
        async () => {
          await restoreTaskSnapshot(previousTask, written);
          scheduleSync();
        },
        {
          taskId: previousTask.id,
          title: previousTask.title,
          baselineUpdatedAt: written.updatedAt,
        }
      );
    },
    [prefs.newTaskPosition, scheduleSync, showUndoToast, activeTasksRef]
  );

  const handleConfirmChangeDateTask = useCallback(async (task: Task, newDueAt: string | null) => {
    const existing = await db.tasks.get(task.id);
    if (!existing) return;

    if (task.completedAt != null) {
      const toDate = newDueAt ? getDueDatePart(newDueAt) : null;
      if (!toDate) return;
      const fromDate = formatDate(new Date(task.completedAt));
      await updateTaskCompletionDate(existing.id, fromDate, toDate);
      scheduleSync();
      return;
    }

    const fromDate = task.dueAt
      ? getDueDatePart(task.dueAt)
      : existing.dueAt
        ? getDueDatePart(existing.dueAt)
        : null;
    const toDate = newDueAt ? getDueDatePart(newDueAt) : null;

    if (isFixedRecurring(existing) && fromDate && toDate) {
      if (fromDate === toDate) return;
      setPendingMove({
        source: 'picker',
        rawTask: existing,
        fromDate,
        toDate,
        title: existing.title,
        notes: existing.notes,
        textChanged: false,
      });
      return;
    }

    const wasSomeday = isSomedayTask(existing);
    const written = await saveTask(
      {
        id: existing.id,
        title: existing.title,
        notes: existing.notes,
        dueAt: newDueAt,
        recurrence: existing.recurrence,
        ...(wasSomeday && toDate ? { someday: false } : {}),
      },
      { newTaskPosition: prefs.newTaskPosition }
    );
    scheduleSync();
    if (wasSomeday && toDate && written) {
      showUndoToast(
        `Scheduled "${existing.title}" for ${toDate}`,
        async () => {
          await restoreTaskSnapshot(existing, written);
          scheduleSync();
        },
        {
          taskId: existing.id,
          title: existing.title,
          baselineUpdatedAt: written.updatedAt,
        }
      );
    }
  }, [prefs.newTaskPosition, scheduleSync, showUndoToast]);

  const handleConfirmMoveOccurrence = useCallback(async (chosenToDate?: string) => {
    const move = pendingMove;
    const targetDate = chosenToDate ?? move?.toDate;
    if (!move || !targetDate || targetDate === move.fromDate) return;
    const res = await moveRecurringOccurrenceOnly({
      id: move.rawTask.id,
      fromDate: move.fromDate,
      toDate: targetDate,
      title: move.title,
      notes: move.notes,
    });
    setPendingMove(null);
    if (move.source === 'sheet') {
      setIsTaskModalOpen(false);
      setEditingTask(null);
    }
    if (!res) return;
    scheduleSync();
    showUndoToast(`Moved occurrence of "${res.task.title}"`, async () => {
      await restoreTaskSnapshot(res.previousTask, res.task);
      scheduleSync();
    }, {
      taskId: res.task.id,
      title: res.task.title,
      baselineUpdatedAt: res.task.updatedAt,
    });
  }, [pendingMove, scheduleSync, showUndoToast]);

  const handleConfirmMoveSeries = useCallback(async (chosenToDate?: string) => {
    const move = pendingMove;
    const targetDate = chosenToDate ?? move?.toDate;
    if (!move || !targetDate || targetDate === move.fromDate) return;
    const res = await moveRecurringSeries({
      id: move.rawTask.id,
      fromDate: move.fromDate,
      toDate: targetDate,
      title: move.title,
      notes: move.notes,
      newTaskPosition: prefs.newTaskPosition,
    });
    setPendingMove(null);
    if (move.source === 'sheet') {
      setIsTaskModalOpen(false);
      setEditingTask(null);
    }
    if (!res) return;
    scheduleSync();
    showUndoToast(`Moved recurring task "${res.task.title}"`, async () => {
      await restoreTaskSnapshot(res.previousTask, res.task);
      scheduleSync();
    }, {
      taskId: res.task.id,
      title: res.task.title,
      baselineUpdatedAt: res.task.updatedAt,
    });
  }, [pendingMove, prefs.newTaskPosition, scheduleSync, showUndoToast]);

  const handleConfirmLogDate = useCallback(async (taskId: string, pickedDate: string | null) => {
    if (!pickedDate) return;
    await logTaskCompletion(taskId, pickedDate);
    scheduleSync();
  }, [scheduleSync]);

  const handleRemoveCompletionTimestamp = useCallback(async (taskId: string, ts: number) => {
    await removeTaskCompletion(taskId, ts);
    scheduleSync();
  }, [scheduleSync]);

  const handleUpdateCompletionDate = useCallback(
    async (taskId: string, fromDateStr: string, toDateStr: string) => {
      await updateTaskCompletionDate(taskId, fromDateStr, toDateStr);
      scheduleSync();
    },
    [scheduleSync]
  );

  const handleConfirmSkipOccurrence = async (task: Task, dateToSkip: string) => {
    const previousTask = activeTasks.find((t) => t.id === task.id) ?? (await db.tasks.get(task.id));
    const updated = await skipTaskOccurrence(task.id, dateToSkip);
    scheduleSync();
    setSkipOccurrenceTask(null);
    if (previousTask && updated) {
      showUndoToast(`Skipped "${task.title}"`, async () => {
        await restoreTaskSnapshot(previousTask, updated);
        scheduleSync();
      }, {
        taskId: task.id,
        title: task.title,
        baselineUpdatedAt: updated.updatedAt,
      });
    }
  };

  const handleUnskipOccurrence = useCallback(async (taskId: string, dateStr: string) => {
    await unskipTaskOccurrence(taskId, dateStr);
    scheduleSync();
  }, [scheduleSync]);

  const handleConfirmDelete = async (taskId: string) => {
    setDeleteConfirmTask(null);
    if (editingTask?.id === taskId) {
      closeTaskEditor();
    }
    await handleDelete(taskId);
  };

  const handleConsumeUndo = useCallback(async () => {
    const pending = takePendingUndo();
    if (!pending) return;
    try {
      if (pending.bulkBaselines && pending.bulkBaselines.length > 0) {
        const lives = await db.tasks.bulkGet(pending.bulkBaselines.map((b) => b.taskId));
        for (let i = 0; i < pending.bulkBaselines.length; i++) {
          const expected = pending.bulkBaselines[i];
          const live = lives[i];
          if (!live || live.updatedAt !== expected.baselineUpdatedAt) {
            showInfoToast(`Can't undo; "${expected.title}" changed`);
            return;
          }
        }
      } else {
        const live = await db.tasks.get(pending.taskId);
        if (!live || live.updatedAt !== pending.baselineUpdatedAt) {
          showInfoToast(`Can't undo; "${pending.title}" changed`);
          return;
        }
      }
      await pending.onUndo();
    } finally {
      endUndoConsume();
    }
  }, [endUndoConsume, showInfoToast, takePendingUndo]);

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

  const canOpenSearch = !isSearchOpen && !hasBlockingModal;
  const canUseNavShortcuts = !isSearchOpen && !hasBlockingModal;

  useKeyboardShortcuts(
    {
      onCapture: !hasBlockingModal ? () => openCapture() : undefined,
      onSearch: canOpenSearch ? openSearch : undefined,
      onViewTasks: canUseNavShortcuts
        ? () => {
            setOverflowAnchor(null);
            setActiveView('tasks');
          }
        : undefined,
      onViewCalendar: canUseNavShortcuts
        ? () => {
            setOverflowAnchor(null);
            setActiveView('calendar');
          }
        : undefined,
      onViewSoon: canUseNavShortcuts
        ? () => {
            setOverflowAnchor(null);
            setActiveView('soon');
          }
        : undefined,
      onViewSomeday: canUseNavShortcuts
        ? () => {
            setOverflowAnchor(null);
            setActiveView('someday');
          }
        : undefined,
      onViewRecurring: canUseNavShortcuts
        ? () => {
            setOverflowAnchor(null);
            setActiveView('recurring');
          }
        : undefined,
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
        canUseNavShortcuts && hasCalendarGrid
          ? () => handleStepCalendar(-1)
          : undefined,
      onNextPeriod:
        canUseNavShortcuts && hasCalendarGrid
          ? () => handleStepCalendar(1)
          : undefined,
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
          return;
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
  const prevCalHeaderTitle = calendarHeaderTitle(
    prevTitleTarget.year,
    prevTitleTarget.monthIndex
  );
  const calHeaderTitle = calendarHeaderTitle(calYear, calMonth);
  const nextCalHeaderTitle = calendarHeaderTitle(
    nextTitleTarget.year,
    nextTitleTarget.monthIndex
  );
  const canSwipePrevTitle =
    prevTitleTarget.year !== calYear || prevTitleTarget.monthIndex !== calMonth;
  const canSwipeNextTitle =
    nextTitleTarget.year !== calYear || nextTitleTarget.monthIndex !== calMonth;

  const openOverflow = (e: React.MouseEvent<HTMLButtonElement>) => {
    setOverflowAnchor(e.currentTarget.getBoundingClientRect());
  };

  const renderTaskRows = (
    tasks: Task[],
    reorderEnabled = false,
    occurrenceDateStr?: string,
    onReorderOverride?: (taskIds: string[]) => void,
  ) => {
    return (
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
            onSelect={handleEdit}
            onComplete={handleComplete}
            onUncomplete={handleUncomplete}
            onEdit={handleEdit}
            onDelete={handleDelete}
            onRequestChangeDate={handleRequestChangeDate}
            onRequestLogDate={handleRequestLogDate}
            onRequestSnooze={handleRequestSnooze}
            onRequestSkipOccurrence={setSkipOccurrenceTask}
            onRequestDelete={setDeleteConfirmTask}
            {...dragProps}
          />
        )}
      />
    );
  };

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

  const renderCalendarNavButtons = (includeOverflow = false) => (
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
      {includeOverflow && (
        <button
          ref={moreButtonRef}
          type="button"
          className="w-9 h-9 sm:w-10 sm:h-10 compact-landscape:w-8 compact-landscape:h-8 flex items-center justify-center text-ink hover:bg-sidebar rounded-lg transition-colors cursor-pointer"
          onClick={openOverflow}
          title="More options"
          aria-label="More options"
          aria-haspopup="menu"
          aria-expanded={!!overflowAnchor}
        >
          <MoreVertical className="w-5 h-5 text-secondary" strokeWidth={2} />
        </button>
      )}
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

  const renderSelectedDayListContent = (
    selectedDate: string,
    mode: 'tasks' | 'calendar' = activeView === 'tasks' ? 'tasks' : 'calendar',
    className?: string,
  ) => {
    const overdueList = mode === 'tasks' ? tasksOverdueTasks : calOverdueTasks;
    const recurringList = mode === 'tasks' ? tasksRecurringTasks : [];
    const inlineSoonList = mode === 'tasks' && !isThreePaneDashboard ? tasksSoonTasks : [];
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
                  <span>
                    {isToday ? 'No tasks scheduled for today' : 'No tasks this day'}
                  </span>
                </p>
              ))}
          </div>
        )}
        {hasRecurring && (
          <div data-testid="tasks-day-recurring">
            <PeriodicTasksSection
              periodicTasks={recurringList}
              showDetails={prefs.showDetails}
              collapsed={!!collapsedGroups['cal-undated-periodic']}
              selectedTaskId={selectedTaskId}
              onToggle={() => toggleGroup('cal-undated-periodic')}
              onSelect={handleEdit}
              onComplete={handleComplete}
              onUncomplete={handleUncomplete}
              onEdit={handleEdit}
              onDelete={handleDelete}
              onRequestLogDate={handleRequestLogDate}
              onRequestSnooze={handleRequestSnooze}
              onRequestDelete={setDeleteConfirmTask}
            />
          </div>
        )}
        {hasInlineSoon && (
          <div
            data-testid="calendar-inline-undated"
            className="pt-2 mt-2 border-t border-line/80 space-y-2"
          >
            <SoonTasksSection
              oneTimeTasks={inlineSoonList}
              showDetails={prefs.showDetails}
              collapsed={!!collapsedGroups['cal-undated-onetime']}
              selectedTaskId={selectedTaskId}
              onToggle={() => toggleGroup('cal-undated-onetime')}
              onDragActiveChange={handleDragActiveChange}
              onReorderOneTime={handleReorder}
              onSelect={handleEdit}
              onComplete={handleComplete}
              onUncomplete={handleUncomplete}
              onEdit={handleEdit}
              onDelete={handleDelete}
              onRequestChangeDate={handleRequestChangeDate}
              onRequestDelete={setDeleteConfirmTask}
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
        <div className="shrink-0 flex items-center gap-0.5">
          {renderCalendarNavButtons(false)}
        </div>
      </div>
      <div
        className={`flex-1 min-h-0 overflow-y-auto overscroll-y-contain ${
          isSpaciousDesktopCalendar ? 'px-4 py-4' : 'px-3 py-3'
        }`}
      >
        <CalendarMonthView
          ref={monthViewRef}
          year={calYear}
          monthIndex={calMonth}
          selectedDateStr={calSelectedDate}
          tasks={activeTasks}
          expanded={effectiveExpanded}
          collapsible={false}
          rowHeight={calendarRowHeight}
          onToggleExpanded={() => setIsMonthYearPickerOpen(true)}
          onSelectDate={setCalSelectedDate}
          onSwipeProgress={handleCalendarSwipeProgress}
          onMonthChange={(y, m) => {
            setCalYear(y);
            setCalMonth(m);
          }}
        />
      </div>
    </section>
  );

  const renderDesktopOverflowButton = () => (
    <button
      ref={moreButtonRef}
      type="button"
      className="shrink-0 w-8 h-8 flex items-center justify-center text-ink hover:bg-sidebar rounded-lg transition-colors cursor-pointer"
      onClick={openOverflow}
      title="More options"
      aria-label="More options"
      aria-haspopup="menu"
      aria-expanded={!!overflowAnchor}
    >
      <MoreVertical className="w-4 h-4 text-secondary" strokeWidth={2} />
    </button>
  );

  const renderMobileOverflowButton = () => (
    <button
      ref={moreButtonRef}
      type="button"
      className="w-9 h-9 sm:w-10 sm:h-10 compact-landscape:w-8 compact-landscape:h-8 flex items-center justify-center text-ink hover:bg-sidebar rounded-lg transition-colors cursor-pointer"
      onClick={openOverflow}
      title="More options"
      aria-label="More options"
      aria-haspopup="menu"
      aria-expanded={!!overflowAnchor}
    >
      <MoreVertical className="w-5 h-5 text-secondary" strokeWidth={2} />
    </button>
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
            <span className="text-[13px] text-secondary truncate">
              {selectedSubtitle}
            </span>
          )}
        </div>
        {includeOverflow && renderDesktopOverflowButton()}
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
            isThreePaneDashboard ? undefined : 'max-w-3xl mx-auto w-full',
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
  const desktopActiveNav: DesktopNavItem = isSearchOpen ? 'search' : activeView;
  const syncPhaseForUi =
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
          {renderMobileOverflowButton()}
        </div>
      </header>
    ) : (
      <header className="shrink-0 h-14 px-5 border-b border-line bg-surface flex items-center justify-between gap-2 z-20">
        <h1 className="text-[18px] font-bold tracking-tight text-ink">{title}</h1>
        {renderDesktopOverflowButton()}
      </header>
    );

  const toggleTaskSource = (key: 'showDated' | 'showRecurring' | 'showUndated') => {
    const enabledCount =
      Number(prefs.showDated) + Number(prefs.showRecurring) + Number(prefs.showUndated);
    if (prefs[key] && enabledCount <= 1 && (key !== 'showUndated' || activeView === 'tasks')) {
      return;
    }
    updatePrefs({ [key]: !prefs[key] });
  };

  const renderPureSoonList = (centered: boolean) => (
    <SoonView
      oneTimeTasks={undatedOneTimeTasks}
      showDetails={prefs.showDetails}
      centered={centered}
      selectedTaskId={selectedTaskId}
      onDragActiveChange={handleDragActiveChange}
      onReorderOneTime={handleReorder}
      onSelect={handleEdit}
      onComplete={handleComplete}
      onUncomplete={handleUncomplete}
      onEdit={handleEdit}
      onDelete={handleDelete}
      onRequestChangeDate={handleRequestChangeDate}
      onRequestDelete={setDeleteConfirmTask}
    />
  );

  const handleSyncNow = async () => {
    const res = await syncNow(true);
    if (res.backupMissing) {
      setConfirmCreateMissingBackup(true);
    }
    return res;
  };

  return (
    <div className="h-dvh bg-canvas desktop:bg-surface text-ink flex flex-col desktop:flex-row overflow-hidden safe-x">
      {layout.isDesktop && (
        <DesktopSidebar
          wide={layout.isWideDesktop}
          activeNav={desktopActiveNav}
          syncPhase={syncPhaseForUi}
          syncNeedsAuth={syncNeedsAuth}
          isSignedIn={Boolean(syncStatus.account)}
          snoozedCount={snoozedCount}
          onSelectTasks={() => selectMainView('tasks')}
          onSelectCalendar={() => selectMainView('calendar')}
          onSelectSoon={() => selectMainView('soon')}
          onSelectSomeday={() => selectMainView('someday')}
          onSelectRecurring={() => selectMainView('recurring')}
          onSelectSearch={openSearch}
          onSignIn={() => openSettings('account')}
          onOpenShortcuts={() => setShowShortcutsHelp(true)}
          onUnsnoozeAll={handleUnsnoozeAll}
          onSyncNow={() => { void handleSyncNow(); }}
          onUpdateApp={triggerAppUpdate}
          onOpenSettings={() => openSettings('root')}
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
                  onClick={() => { void handleSyncNow(); }}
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
              onComplete={handleComplete}
              onUncomplete={handleUncomplete}
              onEdit={handleEdit}
              onDelete={handleDelete}
              onMoveToSoon={handleMoveToSoon}
              onRequestChangeDate={handleRequestChangeDate}
              onRequestLogDate={handleRequestLogDate}
              onRequestSnooze={handleRequestSnooze}
              onRequestSkipOccurrence={setSkipOccurrenceTask}
              onRequestDelete={setDeleteConfirmTask}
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
          ) : activeView === 'tasks' && !prefs.showDated ? (
            <>
              {renderSimpleViewHeader('Custom')}
              <div className="flex-1 flex min-h-0 relative">
                <main className="flex-1 min-w-0 flex flex-col min-h-0 bg-canvas desktop:bg-surface">
                  <TasksOffCalendarView
                    overdueTasks={tasksOverdueTasks}
                    periodicTasks={tasksRecurringTasks}
                    oneTimeTasks={tasksSoonTasks}
                    completedTasks={tasksCompletedTasks}
                    todayDateStr={todayKey}
                    showDetails={prefs.showDetails}
                    collapsedGroups={collapsedGroups}
                    layoutMode={layout.isSplit ? 'two-column' : 'stacked'}
                    selectedTaskId={selectedTaskId}
                    onToggleGroup={toggleGroup}
                    onDragActiveChange={handleDragActiveChange}
                    onReorderOneTime={handleReorder}
                    onSelect={handleEdit}
                    onComplete={handleComplete}
                    onUncomplete={handleUncomplete}
                    onEdit={handleEdit}
                    onDelete={handleDelete}
                    onRequestChangeDate={handleRequestChangeDate}
                    onRequestLogDate={handleRequestLogDate}
                    onRequestSnooze={handleRequestSnooze}
                    onRequestSkipOccurrence={setSkipOccurrenceTask}
                    onRequestDelete={setDeleteConfirmTask}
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
              headerRight={
                layout.isDesktop ? renderDesktopOverflowButton() : renderMobileOverflowButton()
              }
              selectedTaskId={selectedTaskId}
              onReorder={handleReorder}
              onDragActiveChange={handleDragActiveChange}
              onComplete={handleComplete}
              onUncomplete={handleUncomplete}
              onEdit={handleEdit}
              onDelete={handleDelete}
              onMoveToSoon={handleMoveToSoon}
              onRequestChangeDate={handleRequestChangeDate}
              onRequestDelete={setDeleteConfirmTask}
            />
          ) : activeView === 'recurring' ? (
            <RecurringTasksView
              tasks={activeTasks}
              showDetails={prefs.showDetails}
              embedded={layout.isDesktop}
              compactHeader={!layout.isSplit}
              headerLeft={!layout.isDesktop ? renderNavMenuButton() : undefined}
              headerRight={
                layout.isDesktop ? renderDesktopOverflowButton() : renderMobileOverflowButton()
              }
              selectedTaskId={selectedTaskId}
              onComplete={handleComplete}
              onUncomplete={handleUncomplete}
              onEdit={handleEdit}
              onDelete={handleDelete}
              onRequestChangeDate={handleRequestChangeDate}
              onRequestLogDate={handleRequestLogDate}
              onRequestSnooze={handleRequestSnooze}
              onRequestSkipOccurrence={setSkipOccurrenceTask}
              onRequestDelete={setDeleteConfirmTask}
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
                    {renderCalendarNavButtons(false)}
                    {renderMobileOverflowButton()}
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
                          {renderDesktopOverflowButton()}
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
                              ref={monthViewRef}
                              year={calYear}
                              monthIndex={calMonth}
                              selectedDateStr={calSelectedDate}
                              tasks={activeTasks}
                              expanded={effectiveExpanded}
                              collapsible={false}
                              rowHeight={calendarRowHeight}
                              onToggleExpanded={() => setIsMonthYearPickerOpen(true)}
                              onSelectDate={setCalSelectedDate}
                              onSwipeProgress={handleCalendarSwipeProgress}
                              onMonthChange={(y, m) => {
                                setCalYear(y);
                                setCalMonth(m);
                              }}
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
                            ref={monthViewRef}
                            year={calYear}
                            monthIndex={calMonth}
                            selectedDateStr={calSelectedDate}
                            tasks={activeTasks}
                            expanded={effectiveExpanded}
                            collapsible={true}
                            rowHeight={calendarRowHeight}
                            onToggleExpanded={(next) =>
                              setCalExpanded((prev) => (typeof next === 'boolean' ? next : !prev))
                            }
                            onSelectDate={setCalSelectedDate}
                            onSwipeProgress={handleCalendarSwipeProgress}
                            onMonthChange={(y, m) => {
                              setCalYear(y);
                              setCalMonth(m);
                            }}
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
            isOpen={isTaskModalOpen}
            onClose={closeTaskEditor}
            onSave={handleSave}
            initialTask={editingTask}
            defaultDueAt={resolvedDefaults.dueAt}
            defaultSomeday={resolvedDefaults.someday}
            onRequestDelete={setDeleteConfirmTask}
            onLogCompletionDate={handleConfirmLogDate}
            onRemoveCompletionTimestamp={handleRemoveCompletionTimestamp}
            onUpdateCompletionDate={handleUpdateCompletionDate}
            onUnskipOccurrence={handleUnskipOccurrence}
          />
        )}
      </div>

      <UndoToast
        toast={undoToast}
        onDismiss={hideUndoToast}
        onUndo={() => { void handleConsumeUndo(); }}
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

      {!layout.isDesktop && (
        <QuickAddSheet
          presentation="sheet"
          isOpen={isTaskModalOpen}
          onClose={closeTaskEditor}
          onSave={handleSave}
          initialTask={editingTask}
          defaultDueAt={resolvedDefaults.dueAt}
          defaultSomeday={resolvedDefaults.someday}
          onRequestDelete={setDeleteConfirmTask}
          onLogCompletionDate={handleConfirmLogDate}
          onRemoveCompletionTimestamp={handleRemoveCompletionTimestamp}
          onUpdateCompletionDate={handleUpdateCompletionDate}
          onUnskipOccurrence={handleUnskipOccurrence}
        />
      )}

      {!layout.isDesktop && (
        <NavigationDrawer
          open={isNavDrawerOpen}
          activeNav={desktopActiveNav}
          syncPhase={syncPhaseForUi}
          syncNeedsAuth={syncNeedsAuth}
          isSignedIn={Boolean(syncStatus.account)}
          snoozedCount={snoozedCount}
          onClose={() => setIsNavDrawerOpen(false)}
          onSelectTasks={() => selectMainView('tasks')}
          onSelectCalendar={() => selectMainView('calendar')}
          onSelectSoon={() => selectMainView('soon')}
          onSelectSomeday={() => selectMainView('someday')}
          onSelectRecurring={() => selectMainView('recurring')}
          onSelectSearch={openSearch}
          onSignIn={() => openSettings('account')}
          onUnsnoozeAll={handleUnsnoozeAll}
          onSyncNow={() => { void handleSyncNow(); }}
          onUpdateApp={triggerAppUpdate}
          onOpenSettings={() => openSettings('root')}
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
          activeView === 'tasks' ? 'tasks' : activeView === 'calendar' ? 'calendar' : 'none'
        }
        onClose={() => setOverflowAnchor(null)}
        onToggleDetails={() => updatePrefs({ showDetails: !prefs.showDetails })}
        onToggleHideCompleted={() => updatePrefs({ hideCompleted: !prefs.hideCompleted })}
        onToggleShowOverdue={() => updatePrefs({ showOverdue: !prefs.showOverdue })}
        onToggleShowDated={() => toggleTaskSource('showDated')}
        onToggleShowRecurring={() => toggleTaskSource('showRecurring')}
        onToggleShowUndated={() => toggleTaskSource('showUndated')}
        undoLabel={pendingUndo?.message}
        onUndo={pendingUndo ? () => { void handleConsumeUndo(); } : undefined}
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
