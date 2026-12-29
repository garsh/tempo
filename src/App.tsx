import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, initDatabase } from './db/schema';
import type { Task } from './types/task';
import { parseDate } from './domain/dateUtils';
import { initDiagnostics, recordDiagEvent } from './domain/diagnostics';
import { usePrefs } from './prefs/prefs';
import { resolveNewTaskDefaults } from './components/calendar/calendarNav';
import {
  type ActiveMainView,
  readStoredActiveView,
  saveStoredActiveView,
} from './components/calendar/calendarStorage';
import { getSyncAttention, type NavDestinationId } from './components/shell/navAttention';
import { triggerAppUpdate, usePwaUpdateWaiting } from './pwa/updateState';
import type { SyncStatusSnapshot } from './sync/autoSync';
import { useAutoSync } from './hooks/useAutoSync';
import { useCalendarPullGesture } from './hooks/useCalendarPullGesture';
import { useCalendarState } from './hooks/useCalendarState';
import { useDerivedTasks } from './hooks/useDerivedTasks';
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts';
import { useLayoutMode } from './hooks/useLayoutMode';
import { useScrollNewTaskIntoView } from './hooks/useScrollNewTaskIntoView';
import { useShareTarget } from './hooks/useShareTarget';
import { useStaleSyncNotice } from './hooks/useStaleSyncNotice';
import { useTaskActions } from './hooks/useTaskActions';
import { useTodayKey } from './hooks/useTodayKey';
import { useUndoToast } from './hooks/useUndoToast';
import { QuickAddSheet } from './components/quickAdd/QuickAddSheet';
import type { SettingsPageId } from './components/settings/SettingsPage';
import { AppMainContent } from './components/shell/AppMainContent';
import { AppOverlays } from './components/shell/AppOverlays';
import { DesktopSidebar } from './components/shell/DesktopSidebar';
import { StaleSyncBanner } from './components/shell/StaleSyncBanner';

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
  const {
    calSelectedDate,
    setCalSelectedDate,
    calYear,
    setCalYear,
    calMonth,
    setCalMonth,
    calExpanded,
    setCalExpanded,
    effectiveExpanded,
    isMonthYearPickerOpen,
    setIsMonthYearPickerOpen,
    monthViewRef,
    calScrollRef,
    readCalScrollTop,
    restoreCalScrollTop,
    collapsedGroups,
    setCollapsedGroups,
    toggleGroup,
    applyCalendarTarget,
    handleStepCalendar,
    handleJumpToToday,
    handleSelectMonthYear,
  } = useCalendarState({ todayKey, isSplit: layout.isSplit });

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

  const { handleDragActiveChange, cancelPull, areaPointerProps } = useCalendarPullGesture({
    calAreaRef,
    calScrollRef,
    monthViewRef,
    calExpanded,
    setCalExpanded,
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

  useShareTarget((stashed) => {
    setEditingTask({ title: stashed } as Task);
    setIsTaskModalOpen(true);
  });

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
  const isSyncStale = useStaleSyncNotice({
    hasAccount: Boolean(syncStatus.account),
    lastSyncedAt: syncStatus.lastSyncedAt,
    todayKey,
    showInfoToast,
  });

  const {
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

  const { handleAfterCreateTask } = useScrollNewTaskIntoView({
    allTasks,
    activeView,
    showDated: prefs.showDated,
    showRecurring: prefs.showRecurring,
    showUndated: prefs.showUndated,
    isSearchOpen,
    calSelectedDate,
    collapsedGroups,
  });

  const actions = useTaskActions({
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

  const openSearch = useCallback(() => {
    cancelPull();
    savedCalScrollTopRef.current = readCalScrollTop();
    setOverflowAnchor(null);
    setIsSearchOpen(true);
  }, [cancelPull, readCalScrollTop]);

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
    [applyCalendarTarget, setCollapsedGroups, prefs.hideCompleted, prefs.showDated, updatePrefs]
  );

  useLayoutEffect(() => {
    if (isSearchOpen) return;
    if (savedCalScrollTopRef.current != null) {
      restoreCalScrollTop(savedCalScrollTopRef.current);
    }
    savedCalScrollTopRef.current = null;
    if (restoreNavFocusRef.current) {
      restoreNavFocusRef.current = false;
      const focusTarget = navMenuButtonRef.current?.isConnected
        ? navMenuButtonRef.current
        : moreButtonRef.current;
      focusTarget?.focus({ preventScroll: true });
    }
  }, [isSearchOpen, restoreCalScrollTop]);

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
            if (!hasCalendarGrid) setActiveView('calendar');
            handleJumpToToday();
          }
        : undefined,
      onPrevPeriod:
        canUseNavShortcuts && hasCalendarGrid ? () => handleStepCalendar(-1) : undefined,
      onNextPeriod:
        canUseNavShortcuts && hasCalendarGrid ? () => handleStepCalendar(1) : undefined,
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
    !isMonthYearPickerOpen && !actions.pendingMove
  );

  const openOverflow = (e: React.MouseEvent<HTMLButtonElement>) => {
    setOverflowAnchor(e.currentTarget.getBoundingClientRect());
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

  const toggleTaskSource = (key: 'showDated' | 'showRecurring' | 'showUndated') => {
    const enabledCount =
      Number(prefs.showDated) + Number(prefs.showRecurring) + Number(prefs.showUndated);
    if (prefs[key] && enabledCount <= 1 && (key !== 'showUndated' || activeView === 'custom')) {
      return;
    }
    updatePrefs({ [key]: !prefs[key] });
  };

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
            <StaleSyncBanner
              lastSyncedAt={syncStatus.lastSyncedAt}
              syncPhase={syncStatus.phase}
              pwaUpdateWaiting={pwaUpdateWaiting}
              onUpdateApp={triggerAppUpdate}
              onSyncNow={() => {
                void handleSyncNow();
              }}
            />
          )}
          <AppMainContent
            layout={layout}
            activeView={activeView}
            isSearchOpen={isSearchOpen}
            searchQuery={searchQuery}
            onSearchQueryChange={setSearchQuery}
            onCloseSearch={closeSearch}
            onJumpToDate={handleJumpToDate}
            isThreePaneDashboard={isThreePaneDashboard}
            isSpaciousDesktopCalendar={isSpaciousDesktopCalendar}
            calendarRowHeight={calendarRowHeight}
            todayKey={todayKey}
            todayDate={todayDate}
            showDetails={prefs.showDetails}
            showDated={prefs.showDated}
            selectedTaskId={selectedTaskId}
            isNavDrawerOpen={isNavDrawerOpen}
            onOpenNavDrawer={() => setIsNavDrawerOpen(true)}
            syncAttention={syncAttention}
            isOverflowOpen={!!overflowAnchor}
            onOpenOverflow={openOverflow}
            navMenuButtonRef={navMenuButtonRef}
            moreButtonRef={moreButtonRef}
            searchInputRef={searchInputRef}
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
            collapsedGroups={collapsedGroups}
            toggleGroup={toggleGroup}
            activeTasks={activeTasks}
            displayedTasks={displayedTasks}
            calCompletedTasks={calCompletedTasks}
            calOverdueTasks={calOverdueTasks}
            customOverdueTasks={customOverdueTasks}
            customRecurringTasks={customRecurringTasks}
            customRecurringSubtitles={customRecurringSubtitles}
            customSoonTasks={customSoonTasks}
            customCompletedTasks={customCompletedTasks}
            soonTasks={soonTasks}
            somedayTasks={somedayTasks}
            actions={actions}
            handleDragActiveChange={handleDragActiveChange}
          />
        </div>

        {layout.isDesktop && (
          <QuickAddSheet
            presentation="drawer"
            overlayDrawer={isThreePaneDashboard}
            {...quickAddProps}
          />
        )}
      </div>

      <AppOverlays
        isDesktop={layout.isDesktop}
        isTaskModalOpen={isTaskModalOpen}
        quickAddProps={quickAddProps}
        onOpenCapture={openCapture}
        isNavDrawerOpen={isNavDrawerOpen}
        onCloseNavDrawer={() => setIsNavDrawerOpen(false)}
        sharedNavProps={sharedNavProps}
        undoToast={undoToast}
        pendingUndo={pendingUndo}
        onDismissUndoToast={hideUndoToast}
        syncStatus={syncStatus}
        isSyncStale={isSyncStale}
        onReconnect={handleSyncNow}
        onDismissAuthPrompt={() => dismissAuthPrompt?.()}
        isSettingsModalOpen={isSettingsModalOpen}
        settingsPage={settingsPage}
        onCloseSettings={() => setIsSettingsModalOpen(false)}
        allTasks={allTasks}
        onRefreshSyncStatus={() => refreshSyncStatus()}
        showShortcutsHelp={showShortcutsHelp}
        onCloseShortcutsHelp={() => setShowShortcutsHelp(false)}
        calSelectedDate={calSelectedDate}
        collapsedGroups={collapsedGroups}
        prefs={prefs}
        updatePrefs={updatePrefs}
        activeView={activeView}
        overflowAnchor={overflowAnchor}
        onCloseOverflow={() => setOverflowAnchor(null)}
        onToggleTaskSource={toggleTaskSource}
        todayKey={todayKey}
        todayDate={todayDate}
        actions={actions}
        confirmCreateMissingBackup={confirmCreateMissingBackup}
        onCancelCreateMissingBackup={() => setConfirmCreateMissingBackup(false)}
        onConfirmCreateMissingBackup={() => {
          setConfirmCreateMissingBackup(false);
          void syncNow(true, { allowCreateIfMissing: true });
        }}
      />
    </div>
  );
}

export default App;
