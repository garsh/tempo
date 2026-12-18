import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useEscapeKey } from '../../hooks/useEscapeKey';
import { useLayoutMode } from '../../hooks/useLayoutMode';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Copy,
  Key,
  Keyboard,
  LogOut,
  RefreshCw,
  Sparkles,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import type { Task } from '../../types/task';
import {
  clearAllData,
  clearSampleTasks,
  db,
  getClearAllDataPreview,
  isSampleId,
  loadSampleTasks,
  type ClearAllDataPreview,
} from '../../db/db';
import {
  clearStoredToken,
  getStoredClientId,
  isGoogleScriptLoaded,
  isPopupBlockedError,
  loadGoogleScript,
  signOutGoogleSession,
} from '../../sync/googleAuth';
import {
  cancelPendingAutoSync,
  clearSyncAuthPrompt,
  clearSyncError,
  deleteDriveBackupAndSignOut,
  formatSyncErrorMessage,
  isBackupMissingError,
  runDriveSync,
  type SyncStatusSnapshot,
} from '../../sync/autoSync';
import { setGoogleAccount } from '../../sync/googleAccount';
import { clearSignedInSyncDisplayState } from '../../sync/syncWatermark';
import { BUILD_ID, buildDiagnosticsSummary } from '../../domain/diagnostics';
import {
  usePrefs,
  type Hemisphere,
  type NewTaskDefaultDate,
  type NewTaskPosition,
  type ThemePref,
  type WeekStart,
} from '../../prefs/prefs';
import { ConfirmDialog } from '../ui/Sheet';
import { formatByteSize, MAX_SYNC_BYTES } from '../../domain/syncPayload';
import {
  exportJsonBackup,
  importJsonBackup,
  previewJsonBackup,
  readFileText,
  type JsonImportPreview,
} from './dataTransfer';
import { KEYBOARD_SHORTCUTS } from '../dialogs/keyboardShortcuts';
import { Avatar, Card, NavRow, SectionLabel, SelectRow, SettingsHeader } from './settingsUi';
import {
  AccountIcon,
  ExportIcon,
  GeneralIcon,
  GoogleGIcon,
  ImportIcon,
} from './settingsIcons';

export type SettingsPageId = 'root' | 'account' | 'general' | 'backup' | 'advanced' | 'shortcuts';

const TITLES: Record<SettingsPageId, string> = {
  root: 'Settings',
  account: 'Account',
  general: 'Preferences',
  backup: 'Backup',
  advanced: 'Advanced',
  shortcuts: 'Keyboard shortcuts',
};

interface SettingsPageProps {
  isOpen: boolean;
  initialPage?: SettingsPageId;
  onClose: () => void;
  tasks: Task[];
  syncStatus: SyncStatusSnapshot;
  onSyncStatusChange: () => void;
  diagnosticsContext?: Record<string, unknown>;
  suppressEscape?: boolean;
}

type Status = { type: 'success' | 'error'; message: string } | null;

/**
 * Mount fresh per open (App keys it) so the page stack + banner reset each time.
 *
 * Settings: a full page on phones (← Settings, grouped white cards on
 * the gray page), a centered panel on desktop. Sub-pages hold every setting that used
 * to live in the old Settings & Sync modal.
 */
export function SettingsPage(props: SettingsPageProps) {
  const { isOpen, initialPage = 'root', onClose, suppressEscape = false } = props;
  const layout = useLayoutMode();
  const isTwoPane = layout.isSplit;
  const [page, setPage] = useState<SettingsPageId>(initialPage);
  const [status, setStatus] = useState<Status>(null);
  const [hasChildDialog, setHasChildDialog] = useState(false);

  const activePage: SettingsPageId = isTwoPane && page === 'root' ? 'general' : page;
  const [seenActivePage, setSeenActivePage] = useState(activePage);
  if (seenActivePage !== activePage) {
    setSeenActivePage(activePage);
    setHasChildDialog(false);
  }

  useEscapeKey(
    isOpen && !suppressEscape && !hasChildDialog,
    () => {
      if (isTwoPane || page === 'root' || page === initialPage) onClose();
      else setPage('root');
    },
    { capture: true, stopPropagation: true }
  );

  if (!isOpen) return null;

  const go = (p: SettingsPageId) => {
    setStatus(null);
    setPage(p);
  };
  const back = () => (page === 'root' || page === initialPage ? onClose() : go('root'));

  let body: ReactNode;
  switch (activePage) {
    case 'root':
      body = <RootPage {...props} go={go} />;
      break;
    case 'account':
      body = (
        <AccountPage
          {...props}
          setStatus={setStatus}
          onChildDialogChange={setHasChildDialog}
          suppressLastErrorBanner={status?.type === 'error'}
        />
      );
      break;
    case 'general':
      body = <PreferencesSections showHeading={!isTwoPane} />;
      break;
    case 'backup':
      body = <BackupPage {...props} setStatus={setStatus} onChildDialogChange={setHasChildDialog} />;
      break;
    case 'advanced':
      body = <AdvancedPage {...props} setStatus={setStatus} onChildDialogChange={setHasChildDialog} />;
      break;
    case 'shortcuts':
      body = <ShortcutsPage />;
      break;
  }

  const statusBanner = status && (
    <div
      role="status"
      className={`mx-4 mb-4 p-3 rounded-xl flex items-start gap-2.5 text-[13px] ${
        status.type === 'success' ? 'bg-success/10 text-success-text' : 'bg-overdue/10 text-overdue'
      }`}
    >
      {status.type === 'success' ? (
        <CheckCircle2 className="w-4 h-4 shrink-0 mt-px" />
      ) : (
        <AlertCircle className="w-4 h-4 shrink-0 mt-px" />
      )}
      <span className="flex-1">{status.message}</span>
    </div>
  );

  if (isTwoPane) {
    const navItems: ReadonlyArray<{ id: Exclude<SettingsPageId, 'root'>; icon: ReactNode; label: string }> = [
      { id: 'general', icon: <GeneralIcon />, label: 'Preferences' },
      { id: 'account', icon: <AccountIcon />, label: 'Account' },
      { id: 'backup', icon: <ExportIcon />, label: 'Backup' },
      { id: 'advanced', icon: <Wrench className="w-5 h-5 text-icon-amber" />, label: 'Advanced' },
      { id: 'shortcuts', icon: <Keyboard className="w-5 h-5 text-accent" />, label: 'Keyboard shortcuts' },
    ];

    return (
      <div
        className="fixed inset-0 z-[55] bg-scrim flex items-center justify-center p-4 compact-landscape:p-0"
        onClick={(e) => e.target === e.currentTarget && onClose()}
        data-testid="settings-page"
        data-settings-page={activePage}
        data-settings-layout="two-pane"
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-label={TITLES[activePage]}
          className="w-full max-w-[820px] h-[min(680px,86dvh)] rounded-2xl shadow-2xl border border-line bg-canvas flex flex-col overflow-hidden compact-landscape:max-w-none compact-landscape:h-full compact-landscape:rounded-none compact-landscape:border-0 compact-landscape:pt-[env(safe-area-inset-top)] safe-x"
        >
          <header className="shrink-0 h-14 compact-landscape:h-12 px-5 border-b border-line bg-surface flex items-center justify-between">
            <h1 className="text-[19px] font-bold text-ink">Settings</h1>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close settings"
              className="w-9 h-9 flex items-center justify-center rounded-lg text-secondary hover:text-ink hover:bg-hover transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </header>

          <div className="flex-1 min-h-0 flex overflow-hidden">
            <nav
              aria-label="Settings categories"
              className="w-[220px] compact-landscape:w-[190px] shrink-0 border-r border-line bg-sidebar overflow-y-auto p-2.5 space-y-1"
            >
              {navItems.map((item) => {
                const selected = activePage === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => go(item.id)}
                    aria-current={selected ? 'page' : undefined}
                    className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-[14px] text-left transition-colors cursor-pointer ${
                      selected
                        ? 'bg-accent-soft text-accent dark:text-blue-300 font-semibold'
                        : 'text-ink hover:bg-hover font-medium'
                    }`}
                  >
                    <span className="w-5 h-5 shrink-0 flex items-center justify-center">{item.icon}</span>
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </nav>

            <div
              className="flex-1 min-w-0 overflow-y-auto scroll-stable py-4 compact-landscape:py-2.5"
              style={{ paddingBottom: 'max(24px, env(safe-area-inset-bottom))' }}
            >
              {statusBanner}
              {body}
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className="fixed inset-0 z-[55] bg-canvas flex flex-col"
      onClick={(e) => e.target === e.currentTarget && onClose()}
      data-testid="settings-page"
      data-settings-page={activePage}
      data-settings-layout="drilldown"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={TITLES[activePage]}
        className="h-full w-full bg-canvas flex flex-col overflow-hidden"
        style={{ paddingTop: 'env(safe-area-inset-top)' }}
      >
        <SettingsHeader title={TITLES[activePage]} onBack={back} backLabel={activePage === 'root' ? 'Close settings' : 'Back'} />
        <div className="flex-1 min-h-0 overflow-y-auto pb-6" style={{ paddingBottom: 'max(24px, env(safe-area-inset-bottom))' }}>
          {statusBanner}
          {body}
        </div>
      </div>
    </div>
  );
}

/* ───────────────────────────── Root ───────────────────────────── */

function RootPage({ go }: SettingsPageProps & { go: (p: SettingsPageId) => void }) {
  return (
    <>
      <PreferencesSections />
      <Card>
        <NavRow icon={<AccountIcon />} label="Account" onClick={() => go('account')} />
      </Card>
      <Card>
        <NavRow icon={<ExportIcon />} label="Backup" onClick={() => go('backup')} />
      </Card>
      <Card>
        <NavRow icon={<Wrench className="w-5 h-5 text-icon-amber" />} label="Advanced" onClick={() => go('advanced')} />
      </Card>
      <Card>
        <NavRow icon={<Keyboard className="w-5 h-5 text-accent" />} label="Keyboard shortcuts" onClick={() => go('shortcuts')} />
      </Card>
    </>
  );
}

/* ───────────────────────────── Account ───────────────────────────── */

const ACCOUNT_ACTION_BTN =
  'w-full h-12 desktop:h-11 rounded-xl text-[17px] desktop:text-[15px] flex items-center justify-center transition-colors cursor-pointer';
const ACCOUNT_PRIMARY_BTN = `${ACCOUNT_ACTION_BTN} bg-accent hover:bg-accent-hover disabled:opacity-60 text-white font-semibold`;
const ACCOUNT_SECONDARY_BTN = `${ACCOUNT_ACTION_BTN} bg-elevated hover:bg-hover text-ink border border-line font-medium`;
const ACCOUNT_ACTION_ICON = 'w-5 h-5 desktop:w-4 desktop:h-4';

const ADVANCED_ACTION_BTN =
  'w-full min-h-[48px] desktop:min-h-[42px] px-4 py-2.5 rounded-xl text-[17px] desktop:text-[15px] font-medium flex items-center justify-center gap-2 border transition-colors cursor-pointer';
const ADVANCED_NEUTRAL_BTN = `${ADVANCED_ACTION_BTN} bg-canvas hover:bg-hover active:bg-hover dark:bg-white/[0.06] dark:hover:bg-white/[0.1] border-line text-ink`;
const ADVANCED_DANGER_BTN = `${ADVANCED_ACTION_BTN} bg-overdue/10 hover:bg-overdue/15 active:bg-overdue/20 border-overdue/30 text-overdue`;
const ADVANCED_MUTED_BTN = `${ADVANCED_ACTION_BTN} bg-canvas/60 dark:bg-white/[0.03] border-line/80 text-muted`;

function AccountPage({
  syncStatus,
  onSyncStatusChange,
  setStatus,
  onChildDialogChange,
  suppressLastErrorBanner = false,
}: SettingsPageProps & {
  setStatus: (s: Status) => void;
  onChildDialogChange?: (open: boolean) => void;
  suppressLastErrorBanner?: boolean;
}) {
  const [isSyncing, setIsSyncing] = useState(false);
  const [confirmSignOut, setConfirmSignOut] = useState(false);
  const [confirmCreateMissingBackup, setConfirmCreateMissingBackup] = useState(false);

  useEffect(() => {
    onChildDialogChange?.(confirmSignOut || confirmCreateMissingBackup);
    return () => onChildDialogChange?.(false);
  }, [confirmSignOut, confirmCreateMissingBackup, onChildDialogChange]);
  const activeClientId = getStoredClientId();
  const hasActiveClientId = Boolean(activeClientId);
  const isSignedIn = Boolean(syncStatus.account);

  useEffect(() => {
    if (
      hasActiveClientId &&
      !isGoogleScriptLoaded() &&
      (typeof navigator === 'undefined' || navigator.onLine !== false)
    ) {
      void loadGoogleScript().catch(() => {});
    }
  }, [hasActiveClientId]);

  const lastSynced = syncStatus.lastSyncedAt ? new Date(syncStatus.lastSyncedAt).toLocaleString() : 'Never';

  const handleGoogleSync = async (syncOpts?: { allowCreateIfMissing?: boolean }) => {
    const targetClientId = getStoredClientId();
    if (!targetClientId) {
      setStatus({
        type: 'error',
        message: 'Google Sign-In is not configured for this build (VITE_GOOGLE_CLIENT_ID is missing).',
      });
      return;
    }
    setIsSyncing(true);
    setStatus(null);
    try {
      if (!syncStatus.account) {
        clearStoredToken();
      }
      const result = await runDriveSync({
        allowInteractive: true,
        force: true,
        ...(syncOpts?.allowCreateIfMissing !== undefined
          ? { allowCreateIfMissing: syncOpts.allowCreateIfMissing }
          : {}),
      });
      setIsSyncing(false);
      onSyncStatusChange();
      if (result?.success) {
        setStatus({
          type: 'success',
          message: `Synced ${result.tasksCount} task${result.tasksCount === 1 ? '' : 's'}!`,
        });
      }
    } catch (err: unknown) {
      setIsSyncing(false);
      onSyncStatusChange();
      if (isBackupMissingError(err)) {
        setConfirmCreateMissingBackup(true);
        return;
      }
      const message = formatSyncErrorMessage(err);
      setStatus({
        type: 'error',
        message: isPopupBlockedError(err) ? message : `Sync failed: ${message}`,
      });
    }
  };

  const handleSignOut = () => {
    void signOutGoogleSession();
    cancelPendingAutoSync();
    setGoogleAccount(null);
    clearSignedInSyncDisplayState();
    clearSyncAuthPrompt();
    clearSyncError();
    setStatus({ type: 'success', message: 'Signed out on this device. Local tasks are kept.' });
    onSyncStatusChange();
  };

  const setupRequiredCard = !hasActiveClientId && (
    <Card className="p-4 space-y-2 border border-amber-500/30 bg-amber-500/5 mb-3">
      <div className="flex items-start gap-2.5">
        <Key className="w-4 h-4 text-warning-text shrink-0 mt-0.5" />
        <div className="text-[13px] text-ink font-medium">Google Sign-In Setup Required</div>
      </div>
      <p className="text-[12px] text-secondary leading-relaxed">
        To let users sign in with their Gmail accounts, Tempo needs an OAuth Client ID configured for this app.
        Set <code className="text-ink px-1 py-0.5 bg-field rounded">VITE_GOOGLE_CLIENT_ID</code> in the build environment.
      </p>
    </Card>
  );

  if (!isSignedIn) {
    return (
      <>
        {setupRequiredCard}

        <div className="mx-4 mt-2 mb-5">
          <button
            type="button"
            disabled={isSyncing}
            onClick={() => void handleGoogleSync()}
            className={`${ACCOUNT_PRIMARY_BTN} gap-2.5`}
          >
            {isSyncing ? (
              <>
                <RefreshCw className={`${ACCOUNT_ACTION_ICON} animate-spin`} />
                <span>Connecting to Google…</span>
              </>
            ) : (
              <>
                <div className="w-5 h-5 bg-white rounded-full flex items-center justify-center shadow-xs">
                  <GoogleGIcon className="w-3.5 h-3.5" />
                </div>
                <span>Sign in with Google</span>
              </>
            )}
          </button>
        </div>

        <div className="px-5 space-y-3 text-[16px] desktop:text-[15px] leading-relaxed text-ink">
          <p>
            Signing in with Google backs up your tasks and preferences to a private file in your Google Drive, keeping them accessible and in sync across your devices. Only you have access to this file, and Tempo cannot see any of your other Google Drive files.
          </p>
          <p>
            Signing in is optional — without it, Tempo still works normally and keeps your tasks on this device.
          </p>
        </div>
      </>
    );
  }

  return (
    <>
      <div className="flex flex-col items-center text-center pt-2 pb-6 px-4">
        <Avatar account={syncStatus.account} size={74} />
        <div className="mt-3 text-[19px] font-bold text-ink">{syncStatus.account?.email}</div>
        <div className="mt-1.5 inline-flex flex-wrap items-center justify-center gap-1.5 text-[15px] desktop:text-[14px] text-secondary">
          <Clock className="w-[18px] h-[18px] desktop:w-4 desktop:h-4 shrink-0" />
          <span>Last synced: {lastSynced}</span>
        </div>
      </div>

      {setupRequiredCard}

      {syncStatus.lastError && !isSyncing && !suppressLastErrorBanner && (
        <div
          role="alert"
          className="mx-4 mb-4 p-3 rounded-xl flex items-start gap-2.5 text-[13px] border border-overdue/30 bg-overdue/10 text-overdue"
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-px" />
          <span className="flex-1 break-words">Last sync failed: {syncStatus.lastError}</span>
        </div>
      )}

      {syncStatus.authPrompt && !syncStatus.lastError && !isSyncing && !suppressLastErrorBanner && (
        <div
          role="status"
          className="mx-4 mb-4 p-3 rounded-xl flex items-start gap-2.5 text-[13px] border border-amber-500/30 bg-amber-500/10 text-warning-text"
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-px" />
          <span className="flex-1 break-words">
            {syncStatus.authPrompt.reason === 'popup_blocked_interactive'
              ? 'Your browser blocked the Google sign-in popup. Allow popups for this site in your browser settings, then tap Sync Now below.'
              : syncStatus.authPrompt.reason === 'popup_blocked'
                ? 'Background sync is paused because your browser blocked the popup window. Tap Sync Now below to reconnect.'
                : 'Google Drive sign-in expired. Tap Sync Now below to reconnect.'}
          </span>
        </div>
      )}

      <div className="mx-4 mb-4 space-y-2.5">
        <button
          type="button"
          disabled={isSyncing}
          onClick={() => void handleGoogleSync()}
          className={`${ACCOUNT_PRIMARY_BTN} gap-2`}
        >
          {isSyncing ? (
            <>
              <RefreshCw className={`${ACCOUNT_ACTION_ICON} animate-spin`} />
              <span>Syncing…</span>
            </>
          ) : (
            <>
              <RefreshCw className={ACCOUNT_ACTION_ICON} />
              <span>Sync Now</span>
            </>
          )}
        </button>

        <button
          type="button"
          onClick={() => setConfirmSignOut(true)}
          className={`${ACCOUNT_SECONDARY_BTN} gap-2`}
        >
          <LogOut className={`${ACCOUNT_ACTION_ICON} text-secondary`} />
          <span>Sign out on this device</span>
        </button>
      </div>

      <ConfirmDialog
        open={confirmSignOut}
        title="Sign out on this device?"
        confirmLabel="Sign out"
        tone="primary"
        onCancel={() => setConfirmSignOut(false)}
        onConfirm={() => {
          setConfirmSignOut(false);
          handleSignOut();
        }}
        message={
          <>
            <p>
              <strong>Your tasks stay on this device:</strong> Signing out does not delete any tasks from this device
              or from Google Drive.
            </p>
            <p>
              <strong>Syncing stops on this device:</strong> Future changes you make here will remain local only and will
              not sync to Google Drive or your other devices (and updates from other devices will not appear here).
            </p>
            <p>
              <strong>Signing back in later:</strong> Reconnecting the same Google account will merge your local tasks
              back with Google Drive. If you sign into a different Google account later without clearing data first,
              tasks on this device will merge into that account.
            </p>
          </>
        }
      />

      <ConfirmDialog
        open={confirmCreateMissingBackup}
        title="Google Drive backup not found"
        confirmLabel="Create new backup"
        tone="primary"
        onCancel={() => setConfirmCreateMissingBackup(false)}
        onConfirm={() => {
          setConfirmCreateMissingBackup(false);
          void handleGoogleSync({ allowCreateIfMissing: true });
        }}
        message={
          <p>
            Your previous Google Drive backup wasn&apos;t found—it may have been deleted on another device.
            Create a new backup using the tasks currently on this device? Cancel if you want to sign out instead.
          </p>
        }
      />
    </>
  );
}

/* ─────────────────────────── Preferences ─────────────────────────── */

const THEME_OPTIONS: ReadonlyArray<{ value: ThemePref; label: string }> = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];

const NEW_TASK_POSITION_OPTIONS: ReadonlyArray<{ value: NewTaskPosition; label: string }> = [
  { value: 'bottom', label: 'Bottom' },
  { value: 'top', label: 'Top' },
];

const NEW_TASK_DEFAULT_DATE_OPTIONS: ReadonlyArray<{ value: NewTaskDefaultDate; label: string }> = [
  { value: 'dated', label: 'Selected day' },
  { value: 'undated', label: 'Soon' },
];

const WEEK_START_OPTIONS: ReadonlyArray<{ value: `${WeekStart}`; label: string }> = [
  { value: '0', label: 'Sunday' },
  { value: '1', label: 'Monday' },
  { value: '6', label: 'Saturday' },
];

const HEMISPHERE_OPTIONS: ReadonlyArray<{ value: Hemisphere; label: string }> = [
  { value: 'north', label: 'Northern' },
  { value: 'south', label: 'Southern' },
];

function PreferencesSections({ showHeading = true }: { showHeading?: boolean } = {}) {
  const [prefs, update] = usePrefs();
  return (
    <>
      {showHeading && <SectionLabel>Preferences</SectionLabel>}
      <Card className="divide-y divide-line/50">
        <SelectRow
          label="Theme"
          value={prefs.theme}
          options={THEME_OPTIONS}
          onChange={(theme) => update({ theme })}
        />
        <SelectRow
          label="New task placement"
          value={prefs.newTaskPosition}
          options={NEW_TASK_POSITION_OPTIONS}
          onChange={(newTaskPosition) => update({ newTaskPosition })}
        />
        <SelectRow
          label="New task date"
          value={prefs.newTaskDefaultDate}
          options={NEW_TASK_DEFAULT_DATE_OPTIONS}
          onChange={(newTaskDefaultDate) => update({ newTaskDefaultDate })}
        />
        <SelectRow
          label="Week starts on"
          value={String(prefs.weekStart) as `${WeekStart}`}
          options={WEEK_START_OPTIONS}
          onChange={(v) => update({ weekStart: Number(v) as WeekStart })}
        />
        <SelectRow
          label="Hemisphere (for seasons)"
          value={prefs.hemisphere}
          options={HEMISPHERE_OPTIONS}
          onChange={(hemisphere) => update({ hemisphere })}
        />
      </Card>
    </>
  );
}

function ShortcutsPage() {
  return (
    <Card className="divide-y divide-line/50">
      <p className="px-4 py-3.5 text-[18px] desktop:text-[15px] leading-relaxed text-secondary">
        Shortcuts work while viewing your tasks (when no dialog or Settings is open and you aren&apos;t typing in a
        field). Press{' '}
        <kbd className="kbd-key min-w-[24px] h-[24px] px-2 mx-0.5 align-middle text-[13px] desktop:text-[12px]">
          ?
        </kbd>{' '}
        to open this list anytime.
      </p>
      <ul className="divide-y divide-line/50">
        {KEYBOARD_SHORTCUTS.map(([keys, description]) => (
          <li key={description} className="min-h-[50px] flex items-center justify-between gap-3 pl-4 pr-[18px]">
            <span className="text-[17px] desktop:text-[15px] text-ink">{description}</span>
            <span className="shrink-0 inline-flex items-center gap-1.5">
              {keys.map((key) => (
                <kbd key={key} className="kbd-key min-w-[30px] h-[28px] px-2.5 text-[13px] desktop:text-[12px]">
                  {key}
                </kbd>
              ))}
            </span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/* ────────────────────── Backup ────────────────────── */

function FileRow({
  icon,
  label,
  accept,
  disabled,
  onFile,
}: {
  icon: ReactNode;
  label: string;
  accept: string;
  disabled?: boolean;
  onFile: (file: File) => void;
}) {
  return (
    <label
      className={`${ADVANCED_NEUTRAL_BTN} focus-within:ring-2 focus-within:ring-accent ${
        disabled ? 'opacity-50 pointer-events-none' : ''
      }`}
    >
      <span className="w-5 h-5 shrink-0 flex items-center justify-center">{icon}</span>
      <span>{label}</span>
      <input
        type="file"
        accept={accept}
        disabled={disabled}
        className="sr-only"
        aria-label={label}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onFile(f);
          e.target.value = '';
        }}
      />
    </label>
  );
}

function BackupPage(
  props: SettingsPageProps & {
    setStatus: (s: Status) => void;
    onChildDialogChange?: (open: boolean) => void;
  },
) {
  return <DataDiagnosticsPage {...props} section="backup" />;
}

function AdvancedPage(
  props: SettingsPageProps & {
    setStatus: (s: Status) => void;
    onChildDialogChange?: (open: boolean) => void;
  },
) {
  return <DataDiagnosticsPage {...props} section="advanced" />;
}

function DataDiagnosticsPage({
  tasks,
  syncStatus,
  onSyncStatusChange,
  diagnosticsContext,
  setStatus,
  onChildDialogChange,
  section,
}: SettingsPageProps & {
  setStatus: (s: Status) => void;
  onChildDialogChange?: (open: boolean) => void;
  section: 'backup' | 'advanced';
}) {
  const [clearPreview, setClearPreview] = useState<ClearAllDataPreview | null>(null);
  const [confirmDeleteDrive, setConfirmDeleteDrive] = useState(false);
  const [pendingImport, setPendingImport] = useState<{
    fileName: string;
    fileSize: number;
    content: string;
    preview: JsonImportPreview;
  } | null>(null);
  const [busyLabel, setBusyLabel] = useState<string | null>(null);
  const anyDialogOpen = pendingImport !== null || clearPreview !== null || confirmDeleteDrive;

  useEffect(() => {
    onChildDialogChange?.(anyDialogOpen);
    return () => onChildDialogChange?.(false);
  }, [anyDialogOpen, onChildDialogChange]);
  const diag = buildDiagnosticsSummary(tasks, diagnosticsContext);
  const hasSampleTasks = useMemo(() => tasks.some((t) => isSampleId(t.id) && !t.deletedAt), [tasks]);

  const run = async (label: string, fn: () => Promise<string>, failPrefix: string) => {
    if (busyLabel) return;
    setStatus(null);
    setBusyLabel(label);
    try {
      await new Promise((r) => setTimeout(r, 16));
      const message = await fn();
      setStatus({ type: 'success', message });
    } catch (err: unknown) {
      setStatus({
        type: 'error',
        message: `${failPrefix}: ${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      setBusyLabel(null);
    }
  };

  const handleCopyDiagnostics = async () => {
    const idbTasks = await db.tasks.toArray().catch(() => []);
    const reportTasks = idbTasks.length > 0 && tasks.length === 0 ? idbTasks : tasks;
    const report = buildDiagnosticsSummary(reportTasks, {
      ...diagnosticsContext,
      origin: typeof window !== 'undefined' ? window.location.origin : '',
      liveQueryTaskCount: tasks.length,
      idbTaskCount: idbTasks.length,
      sync: {
        hasClientId: Boolean(getStoredClientId()),
        lastSyncedAt: syncStatus.lastSyncedAt,
        lastError: syncStatus.lastError,
      },
    });
    const json = JSON.stringify(report, null, 2);
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(json);
        setStatus({ type: 'success', message: 'Copied diagnostics JSON to clipboard.' });
        return;
      }
    } catch {
      /* fallback below when clipboard permission is unavailable */
    }
    setStatus({
      type: 'error',
      message: `Clipboard unavailable. Build ${report.buildId}: ${report.counts.datedOneTimeTasks} dated, ${report.counts.undatedOneTimeTasks} soon, ${report.counts.somedayTasks} someday, ${report.counts.fixedRecurringTasks} fixed, ${report.counts.approximateTasks} approximate, ${report.counts.annualWindowTasks} time-of-year, ${report.counts.completedTasks} completed, ${report.counts.tombstonedTasks} tombstones.`,
    });
  };

  const handleSelectBackupFile = async (f: File) => {
    if (busyLabel) return;
    if (f.size > MAX_SYNC_BYTES) {
      setStatus({
        type: 'error',
        message: `Import failed: Backup is too large (${formatByteSize(f.size)}, max ${formatByteSize(MAX_SYNC_BYTES)}).`,
      });
      return;
    }
    setStatus(null);
    setBusyLabel('Reading JSON backup…');
    try {
      await new Promise((r) => setTimeout(r, 16));
      const content = await readFileText(f);
      const preview = await previewJsonBackup(content);
      setPendingImport({ fileName: f.name, fileSize: f.size, content, preview });
    } catch (err: unknown) {
      setStatus({
        type: 'error',
        message: `Import failed: ${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      setBusyLabel(null);
    }
  };

  const handleConfirmImport = () => {
    const target = pendingImport;
    if (!target) return;
    setPendingImport(null);
    void run('Restoring JSON backup…', () => importJsonBackup(target.content), 'Import failed');
  };

  const handleOpenClear = async () => {
    if (busyLabel) return;
    setStatus(null);
    setBusyLabel('Scanning current data…');
    try {
      const preview = await getClearAllDataPreview();
      setClearPreview(preview);
    } catch (err: unknown) {
      setStatus({
        type: 'error',
        message: `Could not inspect current data: ${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      setBusyLabel(null);
    }
  };

  const handleConfirmClear = () => {
    setClearPreview(null);
    void run(
      'Clearing current data…',
      async () => {
        const n = await clearAllData();
        onSyncStatusChange();
        return n > 0 ? `Cleared ${n} task${n === 1 ? '' : 's'}.` : 'Cleared all current data.';
      },
      'Clear failed',
    );
  };

  const handleOpenDeleteDrive = () => {
    if (busyLabel) return;
    if (!syncStatus.account) {
      setStatus({
        type: 'error',
        message: 'Sign in to Google Drive on the Account screen first to delete your Drive backup.',
      });
      return;
    }
    setStatus(null);
    setConfirmDeleteDrive(true);
  };

  const handleConfirmDeleteDrive = () => {
    setConfirmDeleteDrive(false);
    void run(
      'Deleting Google Drive backup…',
      async () => {
        const r = await deleteDriveBackupAndSignOut();
        onSyncStatusChange();
        return r.deletedFiles > 0
          ? 'Deleted Google Drive backup and signed out on this device. Local tasks were kept.'
          : 'No Google Drive backup file was found. Signed out on this device; local tasks were kept.';
      },
      'Delete Drive backup failed',
    );
  };

  const importDialogMessage = useMemo(() => {
    if (!pendingImport) return null;
    const { fileName, fileSize, preview } = pendingImport;
    const exportedText = preview.exportedAt ? new Date(preview.exportedAt).toLocaleString() : null;
    return (
      <>
        <p>
          File: <strong className="text-ink">{fileName}</strong> ({formatByteSize(fileSize)}
          {exportedText ? `, exported ${exportedText}` : ''}).
        </p>
        <ul className="list-disc pl-4 space-y-1">
          <li>
            <strong>In backup:</strong> {preview.incomingActiveTasks.toLocaleString()} active task(s) (
            {preview.incomingOpenTasks.toLocaleString()} open, {preview.incomingCompletedTasks.toLocaleString()}{' '}
            completed
            {preview.incomingRecurringTasks > 0
              ? `, ${preview.incomingRecurringTasks.toLocaleString()} recurring`
              : ''}
            ).
          </li>
          <li>
            <strong>Merge impact:</strong> {preview.newTasksToAdd.toLocaleString()} new task(s) added,{' '}
            {preview.existingTasksToUpdate.toLocaleString()} existing task(s) updated, and{' '}
            {preview.existingLocalTasksKept.toLocaleString()} local task(s) not in this file kept.
          </li>
          {preview.incomingTombstonedTasks > 0 && (
            <li>
              <strong>Deleted markers in file:</strong> {preview.incomingTombstonedTasks.toLocaleString()} deleted task
              tombstone(s)
              {preview.skippedPrunedTombstones > 0
                ? ` (${preview.skippedPrunedTombstones.toLocaleString()} already pruned and skipped; any remaining may delete older matching local tasks)`
                : ' (may delete older matching local tasks)'}
              .
            </li>
          )}
          {(preview.incomingPrefsChanged ?? 0) > 0 && (
            <li>
              <strong>Preferences:</strong> {preview.incomingPrefsChanged} preference(s) will be updated.
            </li>
          )}
        </ul>
        <p>
          Tempo merges backups using newest-edit-wins and combines completion history rather than wiping unrelated
          tasks.
          {syncStatus.account
            ? ` Merged changes will also sync to Google Drive (${syncStatus.account.email}) on the next sync.`
            : ''}
        </p>
      </>
    );
  }, [pendingImport, syncStatus.account]);

  const clearDialogMessage = useMemo(() => {
    if (!clearPreview) return null;
    return (
      <>
        <p>This will permanently remove the following active tasks from this device:</p>
        <ul className="list-disc pl-4 space-y-1">
          <li>
            <strong>{clearPreview.activeTasks.toLocaleString()}</strong> active task(s) (
            {clearPreview.openTasks.toLocaleString()} open, {clearPreview.completedTasks.toLocaleString()} completed)
          </li>
        </ul>
        <p>
          <strong>What happens locally:</strong> All tasks and hidden deletion records are permanently removed from
          this device without creating deletion markers. Export a JSON backup first if you are not backed up to
          Google Drive and might need this data back.
        </p>
        <p>
          <strong>Google Drive sync:</strong>{' '}
          {syncStatus.account
            ? `You are signed in as ${syncStatus.account.email}. Your Google Drive backup and other signed-in devices will not be changed, and your backed-up tasks will be downloaded back onto this device on the next automatic or manual sync. Sign out first if you want this device to stay empty.`
            : 'Google Drive sync is currently signed out, so this permanently clears all tasks on this device only. If you sign in to Google Drive later, your backed-up tasks will download without being deleted.'}
        </p>
      </>
    );
  }, [clearPreview, syncStatus.account]);

  const deleteDriveDialogMessage = useMemo(() => {
    if (!confirmDeleteDrive || !syncStatus.account) return null;
    return (
      <>
        <p>
          This will permanently delete Tempo&apos;s backup file from Google Drive (
          <strong className="text-ink">{syncStatus.account.email}</strong>) and sign out on this device.
        </p>
        <p>
          <strong>This device:</strong> Your local tasks will stay on this device, and syncing will stop here. (You
          can also run <strong>Clear all current data</strong> afterwards if you want to erase this device too.)
        </p>
        <p>
          <strong>Other signed-in devices:</strong> Sign out on all other devices first. Any device that stays
          signed in will recreate the backup and re-upload its tasks to Google Drive the next time it syncs.
        </p>
      </>
    );
  }, [confirmDeleteDrive, syncStatus.account]);

  return (
    <>
      {busyLabel && (
        <div
          role="status"
          className="mx-4 mb-4 p-3 rounded-xl flex items-center gap-2.5 text-[13px] bg-accent/10 text-accent"
        >
          <RefreshCw className="w-4 h-4 shrink-0 animate-spin" />
          <span className="flex-1">{busyLabel}</span>
        </div>
      )}
      {section === 'backup' && (
        <>
          <Card className="p-4 space-y-3">
            <p className="text-[18px] desktop:text-[15px] leading-relaxed text-secondary">
              Exports your active tasks and preferences. Restoring a JSON backup merges with your current tasks and preferences after confirmation.
            </p>
            <div className="space-y-2.5">
              <button
                type="button"
                onClick={() => void run('Exporting JSON backup…', exportJsonBackup, 'Export failed')}
                className={ADVANCED_NEUTRAL_BTN}
              >
                <span className="w-5 h-5 shrink-0 flex items-center justify-center">
                  <ExportIcon />
                </span>
                <span>Export JSON backup</span>
              </button>
              <FileRow
                icon={<ImportIcon />}
                label="Restore JSON backup"
                accept=".json,application/json"
                disabled={!!busyLabel}
                onFile={(f) => void handleSelectBackupFile(f)}
              />
            </div>
          </Card>
          <ConfirmDialog
            open={pendingImport !== null}
            title="Restore JSON backup?"
            message={importDialogMessage}
            confirmLabel="Restore Backup"
            tone="primary"
            onCancel={() => setPendingImport(null)}
            onConfirm={handleConfirmImport}
          />
        </>
      )}
      {section === 'advanced' && (
        <>
          <SectionLabel>Software Version</SectionLabel>
          <Card>
            <div className="px-4 py-3 text-[18px] desktop:text-[15px] font-mono text-ink">Build {BUILD_ID}</div>
          </Card>
          <SectionLabel>Task Counts</SectionLabel>
          <Card>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 px-4 py-3 text-[18px] desktop:text-[15px]">
              <div className="flex items-center justify-between gap-2">
                <dt className="text-secondary">Dated</dt>
                <dd className="font-medium text-ink tabular-nums">{diag.counts.datedOneTimeTasks}</dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-secondary">Fixed interval</dt>
                <dd className="font-medium text-ink tabular-nums">{diag.counts.fixedRecurringTasks}</dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-secondary">Soon</dt>
                <dd className="font-medium text-ink tabular-nums">{diag.counts.undatedOneTimeTasks}</dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-secondary">Someday</dt>
                <dd className="font-medium text-ink tabular-nums">{diag.counts.somedayTasks}</dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-secondary">Approximate</dt>
                <dd className="font-medium text-ink tabular-nums">{diag.counts.approximateTasks}</dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-secondary">Completed</dt>
                <dd className="font-medium text-ink tabular-nums">{diag.counts.completedTasks}</dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-secondary">Time of year</dt>
                <dd className="font-medium text-ink tabular-nums">{diag.counts.annualWindowTasks}</dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-secondary">Tombstones</dt>
                <dd className="font-medium text-ink tabular-nums">{diag.counts.tombstonedTasks}</dd>
              </div>
            </dl>
          </Card>
          <SectionLabel>Diagnostic Report</SectionLabel>
          <Card className="p-4 space-y-3">
            <p className="text-[18px] desktop:text-[15px] leading-relaxed text-secondary">
              Copies a JSON troubleshooting summary to your clipboard with the app version, task counts, sync status,
              and recent app events. Recent events may include short task title snippets, but no OAuth tokens or Google
              account email.
            </p>
            <button
              type="button"
              onClick={() => !busyLabel && void handleCopyDiagnostics()}
              className={ADVANCED_NEUTRAL_BTN}
            >
              <Copy className="w-[18px] h-[18px] text-secondary shrink-0" strokeWidth={1.8} />
              <span>Copy Diagnostics Report</span>
            </button>
          </Card>
          <SectionLabel>Data</SectionLabel>
          <Card className="divide-y divide-line">
            <div className="p-4 space-y-3">
              <p className="text-[18px] desktop:text-[15px] leading-relaxed text-secondary">
                <strong className="font-medium text-ink">Clear all current data</strong> permanently removes all
                tasks and deleted-task records from this device without creating deletion markers. It does not change
                your Google Drive backup or other signed-in devices. If you are signed in to Google Drive, your
                backed-up tasks will be downloaded back onto this device on the next sync. Sign out first if you want
                this device to stay empty.
              </p>
              <button
                type="button"
                onClick={() => void handleOpenClear()}
                className={ADVANCED_DANGER_BTN}
              >
                <Trash2 className="w-[18px] h-[18px] shrink-0" strokeWidth={1.8} />
                <span>Clear all current data</span>
              </button>
            </div>
            <div className="p-4 space-y-3">
              <p className="text-[18px] desktop:text-[15px] leading-relaxed text-secondary">
                <strong className="font-medium text-ink">Delete Google Drive backup</strong> permanently deletes
                Tempo&apos;s backup file from your Google Drive and signs you out on this device, while keeping your
                local tasks here. Sign out on all other signed-in devices first; otherwise, another signed-in device
                will re-upload its tasks to Google Drive the next time it syncs.
              </p>
              <button
                type="button"
                onClick={() => handleOpenDeleteDrive()}
                className={syncStatus.account ? ADVANCED_DANGER_BTN : ADVANCED_MUTED_BTN}
              >
                <Trash2 className="w-[18px] h-[18px] shrink-0" strokeWidth={1.8} />
                <span>Delete Google Drive backup</span>
              </button>
            </div>
          </Card>
          <SectionLabel>Sample Tasks</SectionLabel>
          <Card>
            <div data-tempo-sample-tasks="1" className="p-4 space-y-3">
              <p className="text-[18px] desktop:text-[15px] leading-relaxed text-secondary">
                Sample tasks help you explore the app. Clearing sample tasks removes only the sample tasks, even if they were edited. Any tasks you added will remain.
              </p>
              <div className="space-y-2.5">
                <button
                  type="button"
                  onClick={() =>
                    !busyLabel &&
                    void run('Loading sample tasks…', () => loadSampleTasks().then((n) => `Loaded ${n} sample tasks.`), 'Load failed')
                  }
                  className={ADVANCED_NEUTRAL_BTN}
                >
                  <Sparkles className="w-5 h-5 text-accent shrink-0" />
                  <span>Load sample tasks</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    !busyLabel &&
                    void run(
                      'Clearing sample tasks…',
                      () =>
                        clearSampleTasks().then((n) =>
                          n ? `Removed ${n} sample tasks.` : 'No sample tasks to remove.'
                        ),
                      'Clear failed',
                    )
                  }
                  className={hasSampleTasks ? ADVANCED_DANGER_BTN : ADVANCED_MUTED_BTN}
                >
                  <Trash2 className="w-5 h-5 shrink-0" />
                  <span>Clear sample tasks</span>
                </button>
              </div>
            </div>
          </Card>
          <ConfirmDialog
            open={clearPreview !== null}
            title="Clear all current data?"
            message={clearDialogMessage}
            confirmLabel="Clear all data"
            tone="danger"
            onCancel={() => setClearPreview(null)}
            onConfirm={handleConfirmClear}
          />
          <ConfirmDialog
            open={confirmDeleteDrive}
            title="Delete Google Drive backup?"
            message={deleteDriveDialogMessage}
            confirmLabel="Delete Drive backup"
            tone="danger"
            onCancel={() => setConfirmDeleteDrive(false)}
            onConfirm={handleConfirmDeleteDrive}
          />
        </>
      )}
    </>
  );
}
