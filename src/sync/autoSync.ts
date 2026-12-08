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
  deleteGoogleDriveBackup,
  DriveAuthError,
  SyncCancelledError,
  syncWithGoogleDrive,
  type DriveSyncResult,
} from './googleDrive';
import { fetchDriveAccount, getGoogleAccount, setGoogleAccount, type GoogleAccount } from './googleAccount';
import { clearSyncWatermarkState } from './syncWatermark';

const LAST_SYNC_KEY = 'tempo_last_synced_at';
const LAST_ERROR_KEY = 'tempo_last_sync_error';

function readStorage(key: string): string | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(key, value);
  } catch {
    /* private mode / unavailable storage */
  }
}

function removeStorage(key: string): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.removeItem(key);
  } catch {
    /* private mode / unavailable storage */
  }
}

/** Default interval for background sync while the app is open. */
export const AUTO_SYNC_INTERVAL_MS = 10 * 60 * 1000;

export type SyncPhase = 'idle' | 'syncing' | 'ok' | 'error' | 'skipped';

export type SyncAuthPromptReason =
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

function notifySyncListeners(): void {
  for (const listener of syncListeners) {
    listener();
  }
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
  const raw = readStorage(LAST_SYNC_KEY);
  if (!raw) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

export function getLastSyncError(): string | null {
  return readStorage(LAST_ERROR_KEY);
}

export function recordSyncSuccess(syncedAt: number): void {
  writeStorage(LAST_SYNC_KEY, String(syncedAt));
  removeStorage(LAST_ERROR_KEY);
  notifySyncListeners();
}

export function recordSyncError(message: string): void {
  writeStorage(LAST_ERROR_KEY, message);
  notifySyncListeners();
}

export function clearSyncError(): void {
  removeStorage(LAST_ERROR_KEY);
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
export async function refreshGoogleAccount(
  accessToken: string,
  isCancelled?: () => boolean
): Promise<void> {
  const account = await fetchDriveAccount(accessToken);
  if (account && !isCancelled?.()) setGoogleAccount(account);
}

let inflight: Promise<DriveSyncResult | null> | null = null;
let queuedOpts: { allowInteractive?: boolean; force?: boolean } | null = null;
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
  /popup_closed|access_denied|interaction_required|user_logged_out|user_closed|Token request failed|Offline; sync paused|failed to fetch|networkerror|offline/i;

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
} = {}): Promise<DriveSyncResult | null> {
  const clientId = getStoredClientId();
  if (!clientId) return null;
  if (!opts.allowInteractive && !getGoogleAccount()) return null;
  if (!opts.allowInteractive && !getCachedAccessToken() && syncAuthPrompt) return null;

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
    };
    return inflight;
  }

  inflight = (async () => {
    const generation = getAuthGeneration();
    const signedOut = () => generation !== getAuthGeneration();

    const syncOnce = async (token: string): Promise<DriveSyncResult | null> => {
      if (!getGoogleAccount()) {
        await refreshGoogleAccount(token, signedOut);
        if (signedOut()) return null;
      }
      const result = await syncWithGoogleDrive(token, { isCancelled: signedOut });
      if (signedOut()) return null;
      if (result.success) {
        syncAuthPrompt = null;
        recordSyncSuccess(result.syncedAt);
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
      const message = err instanceof Error ? err.message : String(err);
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
      if (nextQueued && !signedOut()) {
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
  cancelPendingAutoSync();
  setGoogleAccount(null);
  clearSyncWatermarkState();
  clearSyncAuthPrompt();
  clearSyncError();
  notifySyncListeners();

  return result;
}
