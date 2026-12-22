import { useEffect, useState } from 'react';
import { AlertCircle, Clock, Key, LogOut, RefreshCw } from 'lucide-react';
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
  formatSyncErrorMessage,
  isBackupMissingError,
  runDriveSync,
} from '../../sync/autoSync';
import { setGoogleAccount } from '../../sync/googleAccount';
import { clearSignedInSyncDisplayState } from '../../sync/syncWatermark';
import { ConfirmDialog } from '../ui/Sheet';
import { Avatar, Card } from './settingsUi';
import { GoogleGIcon } from './settingsIcons';
import type { SettingsPageProps, Status } from './useBusyAction';

const ACCOUNT_ACTION_BTN =
  'w-full h-12 desktop:h-11 rounded-xl text-[17px] desktop:text-[15px] flex items-center justify-center transition-colors cursor-pointer';
const ACCOUNT_PRIMARY_BTN = `${ACCOUNT_ACTION_BTN} bg-accent hover:bg-accent-hover disabled:opacity-60 text-white font-semibold`;
const ACCOUNT_SECONDARY_BTN = `${ACCOUNT_ACTION_BTN} bg-elevated hover:bg-hover text-ink border border-line font-medium`;
const ACCOUNT_ACTION_ICON = 'w-5 h-5 desktop:w-4 desktop:h-4';

export function AccountPage({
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
