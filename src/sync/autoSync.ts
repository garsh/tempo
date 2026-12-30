import {
  AuthOfflineError,
  clearStoredToken,
  ensureGoogleAccessToken,
  getAuthGeneration,
  getCachedAccessToken,
  getStoredClientId,
  isAuthInteractionError,
  isPopupBlockedError,
  signOutGoogleSession,
} from './googleAuth';
import {
  DriveAuthError,
  DriveBackupMissingError,
  type DriveSyncResult,
  SyncCancelledError,
  deleteGoogleDriveBackup,
} from './driveApi';
import { syncWithGoogleDrive } from './driveSync';
import { SyncPayloadError } from './syncConstants';
import { fetchDriveAccount, getGoogleAccount, setGoogleAccount, type GoogleAccount } from './googleAccount';
import { clearSignedInSyncDisplayState, clearSyncWatermarkState } from './syncWatermark';
import { recordDiagEvent } from '../domain/diagnostics';
import { isPwaUpdateWaiting } from '../pwa/updateState';
import { readLocalStorage, removeLocalStorage, writeLocalStorage } from '../domain/storage';

const LAST_SYNC_KEY = 'tempo_last_synced_at';
const LAST_ERROR_KEY = 'tempo_last_sync_error';

/** Default interval for background sync while the app is open. */
export const AUTO_SYNC_INTERVAL_MS = 10 * 60 * 1000;

export type SyncPhase = 'idle' | 'syncing' | 'ok' | 'error' | 'skipped';

type SyncAuthPromptReason =
  | 'popup_blocked'
  | 'popup_blocked_interactive'
  | 'auth_required';

export interface SyncAuthPromptState {
  reason: SyncAuthPromptReason;
  dismissed: boolean;
}

export interface SyncStatusSnapshot {
  phase: SyncPhase;
  lastSyncedAt: number | null;
  lastError: string | null;
  account: GoogleAccount | null;
  authPrompt?: SyncAuthPromptState | null;
}

let syncAuthPrompt: SyncAuthPromptState | null = null;
const syncListeners = new Set<() => void>();
const syncCompletedListeners = new Set<(result: DriveSyncResult) => void>();

function notifySyncListeners(): void {
  for (const listener of syncListeners) {
    listener();
  }
}

export function subscribeSyncCompleted(listener: (result: DriveSyncResult) => void): () => void {
  syncCompletedListeners.add(listener);
  return () => {
    syncCompletedListeners.delete(listener);
  };
}

export function isBackupMissingError(err: unknown): boolean {
  return err instanceof DriveBackupMissingError;
}

export function getSyncAuthPrompt(): SyncAuthPromptState | null {
  return syncAuthPrompt;
}

function setSyncAuthPrompt(next: SyncAuthPromptState | null): void {
  if (
    syncAuthPrompt?.reason === next?.reason &&
    syncAuthPrompt?.dismissed === next?.dismissed
  ) {
    return;
  }
  syncAuthPrompt = next;
  notifySyncListeners();
}

export function dismissSyncAuthPrompt(): void {
  if (!syncAuthPrompt || syncAuthPrompt.dismissed) return;
  syncAuthPrompt = { ...syncAuthPrompt, dismissed: true };
  notifySyncListeners();
}

export function clearSyncAuthPrompt(): void {
  if (!syncAuthPrompt) return;
  syncAuthPrompt = null;
  notifySyncListeners();
}

export function subscribeSyncStatusChange(listener: () => void): () => void {
  syncListeners.add(listener);
  return () => {
    syncListeners.delete(listener);
  };
}

export function formatSyncErrorMessage(err: unknown): string {
  if (isPopupBlockedError(err)) {
    return 'Popups are blocked by your browser. Allow popups for this site, then try again.';
  }
  return err instanceof Error ? err.message : String(err);
}

export function getLastSyncedAt(): number | null {
  const raw = readLocalStorage(LAST_SYNC_KEY);
  if (!raw) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

export function getLastSyncError(): string | null {
  return readLocalStorage(LAST_ERROR_KEY);
}

export function recordSyncSuccess(syncedAt: number): void {
  writeLocalStorage(LAST_SYNC_KEY, String(syncedAt));
  removeLocalStorage(LAST_ERROR_KEY);
  notifySyncListeners();
}

export function recordSyncError(message: string): void {
  writeLocalStorage(LAST_ERROR_KEY, message);
  notifySyncListeners();
}

export function clearSyncError(): void {
  removeLocalStorage(LAST_ERROR_KEY);
  notifySyncListeners();
}

export function readSyncStatusSnapshot(phase: SyncPhase = 'idle'): SyncStatusSnapshot {
  return {
    phase,
    lastSyncedAt: getLastSyncedAt(),
    lastError: getLastSyncError(),
    account: getGoogleAccount(),
    authPrompt: syncAuthPrompt,
  };
}

/** Cache the Drive account (email/avatar) for the drawer + Settings. Never throws. */
async function refreshGoogleAccount(
  accessToken: string,
  isCancelled?: () => boolean
): Promise<void> {
  const account = await fetchDriveAccount(accessToken);
  if (account && !isCancelled?.()) setGoogleAccount(account);
}

let inflight: Promise<DriveSyncResult | null> | null = null;
let queuedOpts: { allowInteractive?: boolean; force?: boolean; allowCreateIfMissing?: boolean } | null = null;
let syncDebounceTimer: ReturnType<typeof setTimeout> | null = null;
let accountRefreshedThisSession = false;

export function isDriveSyncInflight(): boolean {
  return inflight !== null;
}

/** Cancel any pending debounced or queued background sync (e.g. on sign-out). */
export function cancelPendingAutoSync(): void {
  if (syncDebounceTimer) {
    clearTimeout(syncDebounceTimer);
    syncDebounceTimer = null;
  }
  queuedOpts = null;
  accountRefreshedThisSession = false;
}

const QUIET_SYNC_ERROR_RE =
  /popup_closed|access_denied|interaction_required|user_logged_out|user_closed|Token request failed|Offline; sync paused|failed to fetch|networkerror|offline|upstream_unavailable|Failed to refresh Google session/i;

export function isQuietSyncError(err: unknown): boolean {
  if (err instanceof AuthOfflineError) return true;
  if (isPopupBlockedError(err) || isAuthInteractionError(err)) return true;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  const message = err instanceof Error ? err.message : String(err);
  return QUIET_SYNC_ERROR_RE.test(message);
}

function clearStalePopupError(): void {
  const existing = getLastSyncError();
  if (existing && isPopupBlockedError(existing)) {
    clearSyncError();
  }
}

export function canAutoSync(): boolean {
  return Boolean(getStoredClientId() && getGoogleAccount());
}

/**
 * Schedule a background Drive sync after a brief debounce period (e.g. after local edits).
 */
export function triggerDebouncedSync(delayMs = 2000): void {
  if (!canAutoSync()) return;
  if (syncDebounceTimer) clearTimeout(syncDebounceTimer);
  syncDebounceTimer = setTimeout(() => {
    syncDebounceTimer = null;
    if (!canAutoSync()) return;
    void runDriveSync();
  }, delayMs);
}

/**
 * Run a Drive sync if a client ID is configured.
 * Silent by default (no OAuth popup). Interactive when allowInteractive.
 * Dedupes concurrent calls and queues follow-up if called while in-flight.
 */
export async function runDriveSync(opts: {
  allowInteractive?: boolean;
  force?: boolean;
  allowCreateIfMissing?: boolean;
} = {}): Promise<DriveSyncResult | null> {
  const clientId = getStoredClientId();
  if (!clientId) return null;
  if (!opts.allowInteractive && !getGoogleAccount()) return null;
  if (!opts.allowInteractive && !getCachedAccessToken() && syncAuthPrompt) return null;
  if (!opts.allowInteractive && isPwaUpdateWaiting()) {
    recordDiagEvent('drive_sync_deferred_update', 'waiting_sw');
    return null;
  }

  const startGen = getAuthGeneration();
  if (inflight) {
    if (opts.allowInteractive) {
      const prior = await inflight.catch(() => null);
      if (prior?.success) return prior;
      if (getAuthGeneration() !== startGen) return null;
      return runDriveSync(opts);
    }
    queuedOpts = {
      allowInteractive: Boolean(queuedOpts?.allowInteractive || opts.allowInteractive),
      force: Boolean(queuedOpts?.force || opts.force),
      allowCreateIfMissing: Boolean(
        queuedOpts?.allowCreateIfMissing || opts.allowCreateIfMissing
      ),
    };
    return inflight;
  }

  inflight = (async () => {
    const generation = getAuthGeneration();
    const signedOut = () => generation !== getAuthGeneration();
    let abortQueuedSilent = false;

    const syncOnce = async (token: string): Promise<DriveSyncResult | null> => {
      if (!getGoogleAccount()) {
        await refreshGoogleAccount(token, signedOut);
        if (signedOut()) return null;
      }
      const result = await syncWithGoogleDrive(token, {
        isCancelled: signedOut,
        ...(opts.allowCreateIfMissing !== undefined
          ? { allowCreateIfMissing: opts.allowCreateIfMissing }
          : {}),
      });
      if (signedOut()) return null;
      if (result.success) {
        syncAuthPrompt = null;
        recordSyncSuccess(result.syncedAt);
        for (const listener of syncCompletedListeners) {
          listener(result);
        }
        if (result.needsFollowUpSync) {
          triggerDebouncedSync(1000);
        }
        if (!accountRefreshedThisSession) {
          accountRefreshedThisSession = true;
          void refreshGoogleAccount(token, signedOut);
        }
      }
      return result;
    };

    try {
      let token = await ensureGoogleAccessToken(clientId, {
        allowInteractive: opts.allowInteractive === true,
        hint: getGoogleAccount()?.email,
      });
      if (signedOut()) return null;

      try {
        return await syncOnce(token);
      } catch (err) {
        if (err instanceof DriveAuthError && !signedOut()) {
          clearStoredToken();
          token = await ensureGoogleAccessToken(clientId, {
            allowInteractive: opts.allowInteractive === true,
            hint: getGoogleAccount()?.email,
          });
          if (signedOut()) return null;
          return await syncOnce(token);
        }
        throw err;
      }
    } catch (err) {
      if (err instanceof SyncCancelledError || signedOut()) return null;
      if (err instanceof SyncPayloadError && err.code === 'unsupported_version') {
        abortQueuedSilent = true;
      }
      const message = err instanceof Error ? err.message : String(err);
      if (err instanceof DriveBackupMissingError) {
        if (opts.allowInteractive) {
          throw err;
        }
        recordSyncError(message);
        return null;
      }
      if (!opts.allowInteractive) {
        if (isPopupBlockedError(err)) {
          clearStalePopupError();
          if (getGoogleAccount()) {
            setSyncAuthPrompt({
              reason: 'popup_blocked',
              dismissed:
                syncAuthPrompt?.reason === 'popup_blocked' ? syncAuthPrompt.dismissed : false,
            });
          }
          return null;
        }
        if (isAuthInteractionError(err)) {
          clearStalePopupError();
          if (getGoogleAccount()) {
            setSyncAuthPrompt({
              reason: 'auth_required',
              dismissed:
                syncAuthPrompt?.reason === 'auth_required' ? syncAuthPrompt.dismissed : false,
            });
          }
          return null;
        }
        // Silent failures and offline reloads stay quiet. The cached account is kept.
        if (isQuietSyncError(err)) return null;
      } else {
        if (isPopupBlockedError(err)) {
          clearStalePopupError();
          if (getGoogleAccount()) {
            setSyncAuthPrompt({ reason: 'popup_blocked_interactive', dismissed: false });
          }
          throw err;
        }
        if (isAuthInteractionError(err)) {
          clearStalePopupError();
          if (getGoogleAccount()) {
            setSyncAuthPrompt({ reason: 'auth_required', dismissed: false });
          }
          throw err;
        }
      }
      recordSyncError(message);
      throw err;
    } finally {
      inflight = null;
      const nextQueued = queuedOpts;
      queuedOpts = null;
      notifySyncListeners();
      if (abortQueuedSilent && nextQueued && !nextQueued.allowInteractive) {
        // Avoid auto-retrying a silent sync against a newer backup schema.
      } else if (nextQueued && !signedOut()) {
        if (nextQueued.force || nextQueued.allowInteractive) {
          void runDriveSync(nextQueued);
        } else if (!syncAuthPrompt) {
          triggerDebouncedSync(1000);
        }
      }
    }
  })();

  notifySyncListeners();
  return inflight;
}

export function clearLocalSyncSession(opts?: { clearWatermarks?: 'all' | 'display' }): void {
  cancelPendingAutoSync();
  setGoogleAccount(null);
  if (opts?.clearWatermarks === 'all') {
    clearSyncWatermarkState();
  } else {
    clearSignedInSyncDisplayState();
  }
  clearSyncAuthPrompt();
  clearSyncError();
  notifySyncListeners();
}

/**
 * Permanently delete Tempo's backup file(s) from Google Drive and sign out on this device,
 * keeping local tasks intact.
 */
export async function deleteDriveBackupAndSignOut(): Promise<{ deletedFiles: number }> {
  const clientId = getStoredClientId();
  if (!clientId) {
    throw new Error('Google Drive sign-in is not configured.');
  }
  if (!getGoogleAccount()) {
    throw new Error('Not signed in to Google Drive.');
  }

  cancelPendingAutoSync();
  queuedOpts = null;
  if (inflight) {
    await inflight.catch(() => null);
    cancelPendingAutoSync();
  }

  const account = getGoogleAccount();
  if (!account) {
    throw new Error('Not signed in to Google Drive.');
  }

  let token = await ensureGoogleAccessToken(clientId, {
    allowInteractive: true,
    hint: account.email,
  });

  let result: { deletedFiles: number };
  try {
    result = await deleteGoogleDriveBackup(token);
  } catch (err) {
    if (err instanceof DriveAuthError) {
      clearStoredToken();
      token = await ensureGoogleAccessToken(clientId, {
        allowInteractive: true,
        hint: account.email,
      });
      result = await deleteGoogleDriveBackup(token);
    } else {
      throw err;
    }
  }

  void signOutGoogleSession();
  clearLocalSyncSession({ clearWatermarks: 'all' });

  return result;
}
