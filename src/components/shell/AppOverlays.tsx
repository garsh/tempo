import { lazy, Suspense, type ComponentProps } from 'react';
import { Plus } from 'lucide-react';
import type { ActiveMainView } from '../calendar/calendarStorage';
import { MissingBackupConfirmDialog } from '../dialogs/MissingBackupConfirmDialog';
import { TaskActionDialogs } from '../dialogs/TaskActionDialogs';
import { InstallPrompt } from '../InstallPrompt';
import { OverflowMenu } from '../menu/OverflowMenu';
import { loadQuickAddSheet } from '../quickAdd/quickAddLoader';
import type { SettingsPageId } from '../settings/SettingsPage';
import { SyncReconnectPrompt } from '../SyncReconnectPrompt';
import { UndoToast } from '../ui/UndoToast';
import type { useTaskActions } from '../../hooks/useTaskActions';
import type { PendingUndo, UndoToastState } from '../../hooks/useUndoToast';
import type { Prefs } from '../../prefs/prefs';
import type { SyncStatusSnapshot } from '../../sync/autoSync';
import type { Task } from '../../types/task';
import { NavigationDrawer } from './NavigationDrawer';
import type { NavShellProps } from './navShared';

const LazyQuickAddSheet = lazy(loadQuickAddSheet);
const LazySettingsPage = lazy(() =>
  import('../settings/SettingsPage').then((m) => ({ default: m.SettingsPage }))
);
const LazyShortcutsHelpDialog = lazy(() =>
  import('../dialogs/ShortcutsHelpDialog').then((m) => ({ default: m.ShortcutsHelpDialog }))
);

type TaskActionsState = ReturnType<typeof useTaskActions>;

interface AppOverlaysProps {
  isDesktop: boolean;
  isTaskModalOpen: boolean;
  quickAddProps: Omit<ComponentProps<typeof LazyQuickAddSheet>, 'presentation' | 'overlayDrawer'>;
  onOpenCapture: () => void;
  isNavDrawerOpen: boolean;
  onCloseNavDrawer: () => void;
  sharedNavProps: NavShellProps;
  undoToast: UndoToastState | null;
  pendingUndo: PendingUndo | null;
  onDismissUndoToast: () => void;
  syncStatus: SyncStatusSnapshot;
  isSyncStale: boolean;
  onReconnect: () => void;
  onDismissAuthPrompt: () => void;
  isSettingsModalOpen: boolean;
  settingsPage: SettingsPageId;
  onCloseSettings: () => void;
  allTasks: Task[];
  onRefreshSyncStatus: () => void;
  showShortcutsHelp: boolean;
  onCloseShortcutsHelp: () => void;
  calSelectedDate: string | null;
  collapsedGroups: Record<string, boolean>;
  prefs: Prefs;
  updatePrefs: (patch: Partial<Prefs>) => void;
  activeView: ActiveMainView;
  overflowAnchor: DOMRect | null;
  onCloseOverflow: () => void;
  onToggleTaskSource: (key: 'showDated' | 'showRecurring' | 'showUndated') => void;
  todayKey: string;
  todayDate: Date;
  actions: TaskActionsState;
  confirmCreateMissingBackup: boolean;
  onCancelCreateMissingBackup: () => void;
  onConfirmCreateMissingBackup: () => void;
}

/** Global toasts, FAB, mobile drawer/sheet, menus, settings, and confirmation dialogs. */
export function AppOverlays({
  isDesktop,
  isTaskModalOpen,
  quickAddProps,
  onOpenCapture,
  isNavDrawerOpen,
  onCloseNavDrawer,
  sharedNavProps,
  undoToast,
  pendingUndo,
  onDismissUndoToast,
  syncStatus,
  isSyncStale,
  onReconnect,
  onDismissAuthPrompt,
  isSettingsModalOpen,
  settingsPage,
  onCloseSettings,
  allTasks,
  onRefreshSyncStatus,
  showShortcutsHelp,
  onCloseShortcutsHelp,
  calSelectedDate,
  collapsedGroups,
  prefs,
  updatePrefs,
  activeView,
  overflowAnchor,
  onCloseOverflow,
  onToggleTaskSource,
  todayKey,
  todayDate,
  actions,
  confirmCreateMissingBackup,
  onCancelCreateMissingBackup,
  onConfirmCreateMissingBackup,
}: AppOverlaysProps) {
  return (
    <>
      <UndoToast
        toast={undoToast}
        onDismiss={onDismissUndoToast}
        onUndo={() => {
          void actions.handleConsumeUndo();
        }}
      />
      <SyncReconnectPrompt
        authPrompt={syncStatus.authPrompt}
        hidden={isSettingsModalOpen || Boolean(undoToast)}
        isStale={isSyncStale}
        onReconnect={onReconnect}
        onDismiss={onDismissAuthPrompt}
      />

      {/* FAB (all layouts; hidden on desktop while the right-hand task drawer is open) */}
      {!(isDesktop && isTaskModalOpen) && (
        <button
          type="button"
          onClick={onOpenCapture}
          onPointerEnter={() => void loadQuickAddSheet()}
          onFocus={() => void loadQuickAddSheet()}
          className="fixed z-40 w-14 h-14 compact-landscape:w-12 compact-landscape:h-12 rounded-full bg-accent hover:bg-accent-hover text-white flex items-center justify-center shadow-[0_6px_18px_rgba(71,114,250,0.35)] cursor-pointer hover:scale-105 active:scale-95 transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-surface"
          style={{
            bottom: 'calc(16px + env(safe-area-inset-bottom))',
            right: 'max(20px, env(safe-area-inset-right))',
          }}
          title={isDesktop ? 'Add task (N)' : 'Add task'}
          aria-label="Add task"
          aria-keyshortcuts="n"
        >
          <Plus className="w-7 h-7 compact-landscape:w-6 compact-landscape:h-6" strokeWidth={2.25} />
        </button>
      )}

      {!isDesktop && isTaskModalOpen && (
        <Suspense fallback={null}>
          <LazyQuickAddSheet presentation="sheet" {...quickAddProps} />
        </Suspense>
      )}

      {!isDesktop && (
        <NavigationDrawer
          open={isNavDrawerOpen}
          onClose={onCloseNavDrawer}
          {...sharedNavProps}
        />
      )}

      {isSettingsModalOpen && (
        <Suspense fallback={null}>
          <LazySettingsPage
            key={`open-${settingsPage}`}
            isOpen={true}
            initialPage={settingsPage}
            onClose={onCloseSettings}
            tasks={allTasks}
            syncStatus={syncStatus}
            onSyncStatusChange={onRefreshSyncStatus}
            suppressEscape={showShortcutsHelp}
            diagnosticsContext={{
              calSelectedDate,
              collapsedGroups,
              hideCompleted: prefs.hideCompleted,
            }}
          />
        </Suspense>
      )}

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
        onClose={onCloseOverflow}
        onToggleDetails={() => updatePrefs({ showDetails: !prefs.showDetails })}
        onToggleHideCompleted={() => updatePrefs({ hideCompleted: !prefs.hideCompleted })}
        onToggleShowOverdue={() => updatePrefs({ showOverdue: !prefs.showOverdue })}
        onToggleShowDated={() => onToggleTaskSource('showDated')}
        onToggleShowRecurring={() => onToggleTaskSource('showRecurring')}
        onToggleShowUndated={() => onToggleTaskSource('showUndated')}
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

      {showShortcutsHelp && (
        <Suspense fallback={null}>
          <LazyShortcutsHelpDialog open={true} onClose={onCloseShortcutsHelp} />
        </Suspense>
      )}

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

      <MissingBackupConfirmDialog
        open={confirmCreateMissingBackup}
        onCancel={onCancelCreateMissingBackup}
        onConfirm={onConfirmCreateMissingBackup}
      />
    </>
  );
}
