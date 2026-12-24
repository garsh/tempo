import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { AlertCircle, MoreVertical, Plus } from 'lucide-react';
import { db, initDatabase } from './db/schema';
import type { Task } from './types/task';
import { parseDate } from './domain/dateUtils';
import { usePrefs } from './prefs/prefs';
import { resolveNewTaskDefaults } from './components/calendar/calendarNav';
import { type ActiveMainView, readStoredActiveView, saveStoredActiveView } from './components/calendar/calendarStorage';
import { type NavDestinationId, getSyncAttention } from './components/shell/navShared';
import { triggerAppUpdate } from './pwa/updateState';
import { initDiagnostics, recordDiagEvent } from './domain/diagnostics';
import { findTaskElementById, scrollTaskElementIntoView } from './domain/scrollTaskIntoView';
import { takeSharedText } from './pwa/shareText';
import { usePwaUpdateWaiting } from './pwa/updateState';
import { subscribeSyncCompleted, type SyncStatusSnapshot } from './sync/autoSync';
import { isLocalSnapshotStale } from './sync/driveSync';
import { useAutoSync } from './hooks/useAutoSync';
import { useCalendarPullGesture } from './hooks/useCalendarPullGesture';
import { useCalendarState } from './hooks/useCalendarState';
import { useDerivedTasks } from './hooks/useDerivedTasks';
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts';
import { useLayoutMode } from './hooks/useLayoutMode';
import { useTaskActions } from './hooks/useTaskActions';
import { useTodayKey } from './hooks/useTodayKey';
import { useUndoToast } from './hooks/useUndoToast';
import { CalendarWorkspace } from './components/calendar/CalendarWorkspace';
import { CustomOffCalendarView } from './components/CustomView';
import { SoonView } from './components/soon/SoonView';
import { ShortcutsHelpDialog } from './components/dialogs/ShortcutsHelpDialog';
import { TaskActionDialogs } from './components/dialogs/TaskActionDialogs';
import { InstallPrompt } from './components/InstallPrompt';
import { OverflowMenu } from './components/menu/OverflowMenu';
import { QuickAddSheet } from './components/quickAdd/QuickAddSheet';
import { RecurringTasksView } from './components/RecurringTasksView';
import { TaskSearchView } from './components/search/TaskSearchView';
import { SettingsPage, type SettingsPageId } from './components/settings/SettingsPage';
import { DesktopSidebar } from './components/shell/DesktopSidebar';
import { NavigationDrawer, NavMenuButton } from './components/shell/NavigationDrawer';
import { SomedayTasksView } from './components/SomedayTasksView';
import { SyncReconnectPrompt } from './components/SyncReconnectPrompt';
import { ConfirmDialog } from './components/ui/Sheet';
import { UndoToast } from './components/ui/UndoToast';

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
  const [settingsPage, setSettingsPage] = useState<SettingsPageId>('root');
  const [overflowAnchor, setOverflowAnchor] = useState<DOMRect | null>(null);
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
  const cal = useCalendarState({ todayKey, isSplit: layout.isSplit });

  useEffect(() => {
    saveStoredActiveView(activeView);
  }, [activeView]);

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

  const calAreaRef = useRef<HTMLDivElement>(null);
  const navMenuButtonRef = useRef<HTMLButtonElement>(null);
  const moreButtonRef = useRef<HTMLButtonElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const savedCalScrollTopRef = useRef<number | null>(null);
  const restoreNavFocusRef = useRef(false);
  const pendingScrollTaskIdRef = useRef<string | null>(null);
  const [scrollAttempt, setScrollAttempt] = useState(0);

  const { handleDragActiveChange, cancelPull, areaPointerProps } = useCalendarPullGesture({
    calAreaRef,
    calScrollRef: cal.calScrollRef,
    monthViewRef: cal.monthViewRef,
    calExpanded: cal.calExpanded,
    setCalExpanded: cal.setCalExpanded,
    active: !layout.isSplit && hasCalendarGrid && !isSearchOpen,
  });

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
          `Synced latest tasks from Google Drive. Kept ${preserved} new task${preserved === 1 ? '' : 's'}; ${discarded} edit${discarded === 1 ? '' : 's'} to tasks removed on Drive ${discarded === 1 ? 'was' : 'were'} discarded.`
        );
      } else if (preserved > 0) {
        showInfoToast(
          `Synced latest tasks from Google Drive. Kept ${preserved} new task${preserved === 1 ? '' : 's'}.`
        );
      } else if (discarded > 0) {
        showInfoToast(
          `Synced latest tasks from Google Drive (${discarded} edit${discarded === 1 ? '' : 's'} to tasks removed on Drive ${discarded === 1 ? 'was' : 'were'} discarded).`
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
    calSelectedDate: cal.calSelectedDate,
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

  const actions = useTaskActions({
    activeTasks,
    selectedTaskId,
    editingTask,
    setEditingTask,
    setIsTaskModalOpen,
    closeTaskEditor,
    calSelectedDate: cal.calSelectedDate,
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
    setCollapsedGroups: cal.setCollapsedGroups,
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
    cal.calSelectedDate,
    cal.collapsedGroups,
  ]);

  const openSearch = useCallback(() => {
    cancelPull();
    savedCalScrollTopRef.current = cal.calScrollRef.current?.scrollTop ?? null;
    setOverflowAnchor(null);
    setIsSearchOpen(true);
  }, [cancelPull, cal.calScrollRef]);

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
        cal.setCollapsedGroups((prev) =>
          prev['cal-completed'] ? { ...prev, 'cal-completed': false } : prev
        );
      }
      const [y, m] = dateStr.split('-').map(Number);
      if (!Number.isNaN(y) && !Number.isNaN(m)) {
        cal.applyCalendarTarget({ year: y, monthIndex: m - 1, dateStr });
      }
    },
    [cal.applyCalendarTarget, cal.setCollapsedGroups, prefs.hideCompleted, prefs.showDated, updatePrefs]
  );

  useLayoutEffect(() => {
    if (isSearchOpen) return;
    if (savedCalScrollTopRef.current != null && cal.calScrollRef.current) {
      cal.calScrollRef.current.scrollTop = savedCalScrollTopRef.current;
    }
    savedCalScrollTopRef.current = null;
    if (restoreNavFocusRef.current) {
      restoreNavFocusRef.current = false;
      const focusTarget = navMenuButtonRef.current?.isConnected
        ? navMenuButtonRef.current
        : moreButtonRef.current;
      focusTarget?.focus({ preventScroll: true });
    }
  }, [isSearchOpen, cal.calScrollRef]);

  const hasBlockingModal =
    isTaskModalOpen ||
    isSettingsModalOpen ||
    isNavDrawerOpen ||
    !!overflowAnchor ||
    !!actions.snoozeTarget ||
    showShortcutsHelp ||
    !!actions.skipOccurrenceTask ||
    !!actions.deleteConfirmTask ||
    !!actions.pendingMove ||
    cal.isMonthYearPickerOpen;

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
            if (!hasCalendarGrid) setActiveView('calendar');
            cal.handleJumpToToday();
          }
        : undefined,
      onPrevPeriod:
        canUseNavShortcuts && hasCalendarGrid ? () => cal.handleStepCalendar(-1) : undefined,
      onNextPeriod:
        canUseNavShortcuts && hasCalendarGrid ? () => cal.handleStepCalendar(1) : undefined,
      onEscape: () => {
        if (actions.pendingMove) return;
        if (showShortcutsHelp) {
          setShowShortcutsHelp(false);
          return;
        }
        if (actions.deleteConfirmTask) {
          actions.setDeleteConfirmTask(null);
          return;
        }
        if (actions.skipOccurrenceTask) {
          actions.setSkipOccurrenceTask(null);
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
    !cal.isMonthYearPickerOpen && !actions.pendingMove
  );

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

  const resolvedDefaults = resolveNewTaskDefaults({
    activeView,
    showDated: prefs.showDated,
    showUndated: prefs.showUndated,
    newTaskDefaultDate: prefs.newTaskDefaultDate,
    selectedDateStr: cal.calSelectedDate,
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
    onUnsnoozeAll: actions.handleUnsnoozeAll,
    onSyncNow: () => {
      void handleSyncNow();
    },
    onUpdateApp: triggerAppUpdate,
    onOpenSettings: () => openSettings('root'),
  };

  const quickAddProps = {
    isOpen: isTaskModalOpen,
    onClose: closeTaskEditor,
    onSave: actions.handleSave,
    initialTask: editingTask,
    defaultDueAt: resolvedDefaults.dueAt,
    defaultSomeday: resolvedDefaults.someday,
    onRequestDelete: actions.setDeleteConfirmTask,
    onLogCompletionDate: actions.handleConfirmLogDate,
    onRemoveCompletionTimestamp: actions.handleRemoveCompletionTimestamp,
    onUpdateCompletionDate: actions.handleUpdateCompletionDate,
    onUnskipOccurrence: actions.handleUnskipOccurrence,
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
      onReorderSoon={actions.handleReorder}
      {...actions.taskCardActions}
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
                  . Tasks deleted on another device over 30 days ago won&apos;t be restored.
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
                    collapsedGroups={cal.collapsedGroups}
                    layoutMode={layout.isSplit ? 'two-column' : 'stacked'}
                    onToggleGroup={cal.toggleGroup}
                    onDragActiveChange={handleDragActiveChange}
                    onReorderSoon={actions.handleReorder}
                    {...actions.taskCardActions}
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
          ) : activeView === 'recurring' ? (
            <RecurringTasksView
              tasks={activeTasks}
              showDetails={prefs.showDetails}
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
          ) : (
            <CalendarWorkspace
              layout={layout}
              activeView={activeView}
              isThreePaneDashboard={isThreePaneDashboard}
              isSpaciousDesktopCalendar={isSpaciousDesktopCalendar}
              calendarRowHeight={calendarRowHeight}
              todayKey={todayKey}
              todayDate={todayDate}
              calAreaRef={calAreaRef}
              monthViewRef={cal.monthViewRef}
              calScrollRef={cal.calScrollRef}
              areaPointerProps={areaPointerProps}
              calSelectedDate={cal.calSelectedDate}
              setCalSelectedDate={cal.setCalSelectedDate}
              calYear={cal.calYear}
              setCalYear={cal.setCalYear}
              calMonth={cal.calMonth}
              setCalMonth={cal.setCalMonth}
              setCalExpanded={cal.setCalExpanded}
              effectiveExpanded={cal.effectiveExpanded}
              isMonthYearPickerOpen={cal.isMonthYearPickerOpen}
              setIsMonthYearPickerOpen={cal.setIsMonthYearPickerOpen}
              handleStepCalendar={cal.handleStepCalendar}
              handleJumpToToday={cal.handleJumpToToday}
              handleSelectMonthYear={cal.handleSelectMonthYear}
              activeTasks={activeTasks}
              displayedTasks={displayedTasks}
              calCompletedTasks={calCompletedTasks}
              calOverdueTasks={calOverdueTasks}
              customOverdueTasks={customOverdueTasks}
              customRecurringTasks={customRecurringTasks}
              customSoonTasks={customSoonTasks}
              collapsedGroups={cal.collapsedGroups}
              toggleGroup={cal.toggleGroup}
              showDetails={prefs.showDetails}
              selectedTaskId={selectedTaskId}
              taskCardActions={actions.taskCardActions}
              handleDragActiveChange={handleDragActiveChange}
              handleReorder={actions.handleReorder}
              handleCalendarDayReorder={actions.handleCalendarDayReorder}
              renderNavMenuButton={renderNavMenuButton}
              renderOverflowButton={renderOverflowButton}
              renderPureSoonList={renderPureSoonList}
            />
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
          void actions.handleConsumeUndo();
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
          calSelectedDate: cal.calSelectedDate,
          collapsedGroups: cal.collapsedGroups,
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
                void actions.handleConsumeUndo();
              }
            : undefined
        }
      />

      <InstallPrompt />

      <ShortcutsHelpDialog open={showShortcutsHelp} onClose={() => setShowShortcutsHelp(false)} />

      <TaskActionDialogs
        todayDateStr={todayKey}
        todayDate={todayDate}
        changeDatePickerRef={actions.changeDatePickerRef}
        logDatePickerRef={actions.logDatePickerRef}
        snoozeTarget={actions.snoozeTarget}
        setSnoozeTarget={actions.setSnoozeTarget}
        pendingMove={actions.pendingMove}
        setPendingMove={actions.setPendingMove}
        skipOccurrenceTask={actions.skipOccurrenceTask}
        setSkipOccurrenceTask={actions.setSkipOccurrenceTask}
        deleteConfirmTask={actions.deleteConfirmTask}
        setDeleteConfirmTask={actions.setDeleteConfirmTask}
        onConfirmChangeDateTask={actions.handleConfirmChangeDateTask}
        onConfirmLogDate={actions.handleConfirmLogDate}
        onConfirmSnooze={actions.handleConfirmSnooze}
        onConfirmMoveOccurrence={actions.handleConfirmMoveOccurrence}
        onConfirmMoveSeries={actions.handleConfirmMoveSeries}
        onConfirmSkipOccurrence={actions.handleConfirmSkipOccurrence}
        onConfirmDelete={actions.handleConfirmDelete}
        onStopRepeating={actions.handleStopRepeating}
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
