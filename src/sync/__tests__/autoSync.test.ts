import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import * as autoSync from '../autoSync';
import * as googleAuth from '../googleAuth';
import * as googleAccount from '../googleAccount';
import * as driveApi from '../driveApi';
import * as driveSync from '../driveSync';
import * as syncWatermark from '../syncWatermark';
import { setPwaUpdateWaiting } from '../../pwa/updateState';
import { isQuietSyncError } from '../autoSync';

function createMockStorage() {
  const store = new Map<string, string>();
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => store.set(key, String(value)),
    removeItem: (key: string) => store.delete(key),
    clear: () => store.clear(),
  };
}

describe('autoSync', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', createMockStorage());
    vi.stubGlobal('sessionStorage', createMockStorage());
    vi.clearAllMocks();
    googleAuth.clearStoredToken();
    autoSync.clearSyncAuthPrompt();
    vi.useFakeTimers();
  });

  afterEach(() => {
    setPwaUpdateWaiting(false);
    autoSync.clearSyncAuthPrompt();
    googleAuth.clearStoredToken();
    vi.restoreAllMocks();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('records sync success and errors', () => {
    expect(autoSync.getLastSyncedAt()).toBeNull();
    expect(autoSync.getLastSyncError()).toBeNull();

    autoSync.recordSyncSuccess(123456789);
    expect(autoSync.getLastSyncedAt()).toBe(123456789);
    expect(autoSync.getLastSyncError()).toBeNull();

    autoSync.recordSyncError('Network request failed');
    expect(autoSync.getLastSyncError()).toBe('Network request failed');

    // Success clears error
    autoSync.recordSyncSuccess(987654321);
    expect(autoSync.getLastSyncedAt()).toBe(987654321);
    expect(autoSync.getLastSyncError()).toBeNull();

    // clearSyncError removes stored error without erasing lastSyncedAt
    autoSync.recordSyncError('Upload interrupted');
    expect(autoSync.getLastSyncError()).toBe('Upload interrupted');
    autoSync.clearSyncError();
    expect(autoSync.getLastSyncError()).toBeNull();
    expect(autoSync.getLastSyncedAt()).toBe(987654321);
  });

  it('reads sync status snapshot with requested phase', () => {
    autoSync.recordSyncSuccess(1000);
    const snap = autoSync.readSyncStatusSnapshot('syncing');
    expect(snap.phase).toBe('syncing');
    expect(snap.lastSyncedAt).toBe(1000);
    expect(snap.lastError).toBeNull();
  });

  it('pauses sync when offline and does not drop the account or record an error', async () => {
    vi.spyOn(googleAuth, 'getStoredClientId').mockReturnValue('client-123');
    vi.spyOn(googleAccount, 'getGoogleAccount').mockReturnValue({ email: 'test@example.com' });
    vi.spyOn(googleAuth, 'ensureGoogleAccessToken').mockRejectedValue(new googleAuth.AuthOfflineError());
    const setAccount = vi.spyOn(googleAccount, 'setGoogleAccount');

    const result = await autoSync.runDriveSync();

    expect(result).toBeNull();
    expect(autoSync.getLastSyncError()).toBeNull();
    expect(setAccount).not.toHaveBeenCalled();
  });

  it('triggerDebouncedSync debounces calls and executes when configured', async () => {
    vi.spyOn(googleAuth, 'getStoredClientId').mockReturnValue('client-123');
    vi.spyOn(googleAccount, 'getGoogleAccount').mockReturnValue({ email: 'test@example.com' });
    vi.spyOn(googleAuth, 'loadGoogleScript').mockResolvedValue();
    vi.spyOn(googleAuth, 'ensureGoogleAccessToken').mockResolvedValue('test-token');
    vi.spyOn(googleAccount, 'fetchDriveAccount').mockResolvedValue(null);
    vi.spyOn(driveSync, 'syncWithGoogleDrive').mockResolvedValue({
      success: true,
      tasksCount: 0,
      syncedAt: Date.now(),
    });

    autoSync.triggerDebouncedSync(500);
    autoSync.triggerDebouncedSync(500);

    // Should not fire immediately
    expect(vi.getTimerCount()).toBe(1);

    vi.advanceTimersByTime(499);
    expect(vi.getTimerCount()).toBe(1);

    // Fast-forward past delay
    vi.advanceTimersByTime(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('runDriveSync returns null if no client ID is configured', async () => {
    vi.spyOn(googleAuth, 'getStoredClientId').mockReturnValue('');
    const result = await autoSync.runDriveSync({ force: true });
    expect(result).toBeNull();
  });

  it('handles background popup_failed_to_open without storing lastError, clears stale error, and pauses repeat background popups', async () => {
    vi.spyOn(googleAuth, 'getStoredClientId').mockReturnValue('client-123');
    vi.spyOn(googleAccount, 'getGoogleAccount').mockReturnValue({ email: 'test@example.com' });
    vi.spyOn(googleAuth, 'loadGoogleScript').mockResolvedValue();
    const tokenSpy = vi
      .spyOn(googleAuth, 'ensureGoogleAccessToken')
      .mockRejectedValue(
        new googleAuth.GoogleAuthError('Failed to open popup window', 'popup_failed_to_open')
      );
    autoSync.recordSyncError('Failed to open popup window');

    const listener = vi.fn();
    const unsubscribe = autoSync.subscribeSyncStatusChange(listener);
    try {
      const first = await autoSync.runDriveSync();
      expect(first).toBeNull();
      expect(autoSync.getLastSyncError()).toBeNull();
      expect(autoSync.getSyncAuthPrompt()).toEqual({
        reason: 'popup_blocked',
        dismissed: false,
      });
      expect(listener).toHaveBeenCalled();

      // Subsequent background sync must not keep retrying popups while authPrompt is active
      const second = await autoSync.runDriveSync();
      expect(second).toBeNull();
      expect(tokenSpy).toHaveBeenCalledTimes(1);

      // Dismissing hides the toast but continues to suppress background popup attempts
      autoSync.dismissSyncAuthPrompt();
      expect(autoSync.getSyncAuthPrompt()).toEqual({
        reason: 'popup_blocked',
        dismissed: true,
      });
      await autoSync.runDriveSync();
      expect(tokenSpy).toHaveBeenCalledTimes(1);
    } finally {
      unsubscribe();
    }
  });

  it('sets popup_blocked_interactive on interactive popup block and clears authPrompt once interactive sync succeeds', async () => {
    vi.spyOn(googleAuth, 'getStoredClientId').mockReturnValue('client-123');
    vi.spyOn(googleAccount, 'getGoogleAccount').mockReturnValue({ email: 'test@example.com' });
    vi.spyOn(googleAuth, 'loadGoogleScript').mockResolvedValue();
    const tokenSpy = vi
      .spyOn(googleAuth, 'ensureGoogleAccessToken')
      .mockRejectedValueOnce(
        new googleAuth.GoogleAuthError('Failed to open popup window', 'popup_failed_to_open')
      );

    await expect(
      autoSync.runDriveSync({ allowInteractive: true, force: true })
    ).rejects.toMatchObject({ code: 'popup_failed_to_open' });

    expect(autoSync.getLastSyncError()).toBeNull();
    expect(autoSync.getSyncAuthPrompt()).toEqual({
      reason: 'popup_blocked_interactive',
      dismissed: false,
    });

    tokenSpy.mockResolvedValueOnce('fresh-token');
    vi.spyOn(googleAccount, 'fetchDriveAccount').mockResolvedValue(null);
    vi.spyOn(driveSync, 'syncWithGoogleDrive').mockResolvedValue({
      success: true,
      tasksCount: 1,
      syncedAt: 555_000,
    });

    const result = await autoSync.runDriveSync({ allowInteractive: true, force: true });
    expect(result?.success).toBe(true);
    expect(autoSync.getSyncAuthPrompt()).toBeNull();
    expect(autoSync.getLastSyncError()).toBeNull();
  });

  it('retries once with a fresh token when Drive returns 401 (DriveAuthError)', async () => {
    vi.spyOn(googleAuth, 'getStoredClientId').mockReturnValue('client-123');
    vi.spyOn(googleAccount, 'getGoogleAccount').mockReturnValue({ email: 'test@example.com' });
    vi.spyOn(googleAccount, 'fetchDriveAccount').mockResolvedValue(null);
    googleAuth.storeAccessToken('stale-token', 3600);
    const tokenSpy = vi
      .spyOn(googleAuth, 'ensureGoogleAccessToken')
      .mockResolvedValueOnce('stale-token')
      .mockResolvedValueOnce('fresh-token');
    const syncSpy = vi
      .spyOn(driveSync, 'syncWithGoogleDrive')
      .mockRejectedValueOnce(new driveApi.DriveAuthError())
      .mockResolvedValueOnce({
        success: true,
        tasksCount: 2,
        syncedAt: 777_000,
      });

    const result = await autoSync.runDriveSync({ allowInteractive: true, force: true });
    expect(result?.success).toBe(true);
    expect(tokenSpy).toHaveBeenCalledTimes(2);
    expect(syncSpy).toHaveBeenNthCalledWith(1, 'stale-token', expect.any(Object));
    expect(syncSpy).toHaveBeenNthCalledWith(2, 'fresh-token', expect.any(Object));
  });

  it('cancelPendingAutoSync cancels pending debounced sync and clearSyncWatermarkState clears lastSyncedAt', () => {
    vi.spyOn(googleAuth, 'getStoredClientId').mockReturnValue('client-123');
    vi.spyOn(googleAccount, 'getGoogleAccount').mockReturnValue({ email: 'test@example.com' });
    autoSync.recordSyncSuccess(123_456);
    expect(autoSync.getLastSyncedAt()).toBe(123_456);

    autoSync.triggerDebouncedSync(2000);
    expect(vi.getTimerCount()).toBe(1);
    autoSync.cancelPendingAutoSync();
    expect(vi.getTimerCount()).toBe(0);

    syncWatermark.clearSyncWatermarkState();
    expect(autoSync.getLastSyncedAt()).toBeNull();
  });

  it('interactive runDriveSync waits for failed silent inflight sync and retries interactively', async () => {
    vi.spyOn(googleAuth, 'getStoredClientId').mockReturnValue('client-123');
    vi.spyOn(googleAccount, 'getGoogleAccount').mockReturnValue({ email: 'test@example.com' });
    vi.spyOn(googleAccount, 'fetchDriveAccount').mockResolvedValue(null);

    let rejectSilent!: (err: unknown) => void;
    const silentPromise = new Promise<string>((_res, rej) => {
      rejectSilent = rej;
    });

    vi.spyOn(googleAuth, 'ensureGoogleAccessToken')
      .mockReturnValueOnce(silentPromise)
      .mockResolvedValueOnce('interactive-token');
    vi.spyOn(driveSync, 'syncWithGoogleDrive').mockResolvedValueOnce({
      success: true,
      tasksCount: 1,
      syncedAt: 888_000,
    });

    const silentRun = autoSync.runDriveSync({ allowInteractive: false });
    const interactiveRun = autoSync.runDriveSync({ allowInteractive: true, force: true });

    rejectSilent(new googleAuth.GoogleAuthError('interaction_required', 'interaction_required'));
    await expect(silentRun).resolves.toBeNull();
    const interactiveResult = await interactiveRun;
    expect(interactiveResult?.success).toBe(true);
  });

  it('deleteDriveBackupAndSignOut deletes Drive backup, signs out, and clears watermarks', async () => {
    vi.spyOn(googleAuth, 'getStoredClientId').mockReturnValue('client-123');
    vi.spyOn(googleAccount, 'getGoogleAccount').mockReturnValue({ email: 'test@example.com' });
    const setAccountSpy = vi.spyOn(googleAccount, 'setGoogleAccount');
    const signOutSpy = vi.spyOn(googleAuth, 'signOutGoogleSession').mockResolvedValue();
    const clearWatermarkSpy = vi.spyOn(syncWatermark, 'clearSyncWatermarkState');
    vi.spyOn(googleAuth, 'ensureGoogleAccessToken').mockResolvedValue('interactive-token');
    const delSpy = vi
      .spyOn(driveApi, 'deleteGoogleDriveBackup')
      .mockResolvedValue({ deletedFiles: 1 });

    const res = await autoSync.deleteDriveBackupAndSignOut();

    expect(res).toEqual({ deletedFiles: 1 });
    expect(delSpy).toHaveBeenCalledWith('interactive-token');
    expect(signOutSpy).toHaveBeenCalledTimes(1);
    expect(setAccountSpy).toHaveBeenCalledWith(null);
    expect(clearWatermarkSpy).toHaveBeenCalledTimes(1);
  });

  it('deleteDriveBackupAndSignOut retries once on DriveAuthError after clearing token', async () => {
    vi.spyOn(googleAuth, 'getStoredClientId').mockReturnValue('client-123');
    vi.spyOn(googleAccount, 'getGoogleAccount').mockReturnValue({ email: 'test@example.com' });
    vi.spyOn(googleAuth, 'signOutGoogleSession').mockResolvedValue();
    const clearTokenSpy = vi.spyOn(googleAuth, 'clearStoredToken');
    const tokenSpy = vi
      .spyOn(googleAuth, 'ensureGoogleAccessToken')
      .mockResolvedValueOnce('stale-token')
      .mockResolvedValueOnce('fresh-token');
    const delSpy = vi
      .spyOn(driveApi, 'deleteGoogleDriveBackup')
      .mockRejectedValueOnce(new driveApi.DriveAuthError())
      .mockResolvedValueOnce({ deletedFiles: 1 });

    const res = await autoSync.deleteDriveBackupAndSignOut();

    expect(res).toEqual({ deletedFiles: 1 });
    expect(clearTokenSpy).toHaveBeenCalledTimes(1);
    expect(tokenSpy).toHaveBeenCalledTimes(2);
    expect(delSpy).toHaveBeenNthCalledWith(1, 'stale-token');
    expect(delSpy).toHaveBeenNthCalledWith(2, 'fresh-token');
  });

  it('deleteDriveBackupAndSignOut does not sign out when Drive deletion fails', async () => {
    vi.spyOn(googleAuth, 'getStoredClientId').mockReturnValue('client-123');
    vi.spyOn(googleAccount, 'getGoogleAccount').mockReturnValue({ email: 'test@example.com' });
    const setAccountSpy = vi.spyOn(googleAccount, 'setGoogleAccount');
    const signOutSpy = vi.spyOn(googleAuth, 'signOutGoogleSession').mockResolvedValue();
    vi.spyOn(googleAuth, 'ensureGoogleAccessToken').mockResolvedValue('interactive-token');
    vi.spyOn(driveApi, 'deleteGoogleDriveBackup').mockRejectedValue(new Error('Network down'));

    await expect(autoSync.deleteDriveBackupAndSignOut()).rejects.toThrow('Network down');
    expect(signOutSpy).not.toHaveBeenCalled();
    expect(setAccountSpy).not.toHaveBeenCalled();
  });

  it('skips silent background sync while a PWA update is waiting, but allows explicit interactive sync', async () => {
    setPwaUpdateWaiting(true);
    vi.spyOn(googleAuth, 'getStoredClientId').mockReturnValue('client-123');
    vi.spyOn(googleAccount, 'getGoogleAccount').mockReturnValue({ email: 'test@example.com' });
    vi.spyOn(googleAccount, 'fetchDriveAccount').mockResolvedValue(null);
    const tokenSpy = vi
      .spyOn(googleAuth, 'ensureGoogleAccessToken')
      .mockResolvedValue('interactive-token');
    vi.spyOn(driveSync, 'syncWithGoogleDrive').mockResolvedValue({
      success: true,
      tasksCount: 1,
      syncedAt: 1000,
    });

    const silentResult = await autoSync.runDriveSync({ allowInteractive: false, force: true });
    expect(silentResult).toBeNull();
    expect(tokenSpy).not.toHaveBeenCalled();

    const interactiveResult = await autoSync.runDriveSync({ allowInteractive: true, force: true });
    expect(interactiveResult).toEqual({ success: true, tasksCount: 1, syncedAt: 1000 });
    expect(tokenSpy).toHaveBeenCalledTimes(1);
  });

  it('clearSignedInSyncDisplayState clears UI lastSyncedAt while keeping file-scoped sync provenance', () => {
    autoSync.recordSyncSuccess(500_000);
    syncWatermark.recordSyncedFile('file-1', 500_000);

    syncWatermark.clearSignedInSyncDisplayState();

    expect(autoSync.getLastSyncedAt()).toBeNull();
    expect(syncWatermark.getLocalSyncedBeforeForFile('file-1', 600_000)).toBe(500_000);
  });

  it('records error and returns null on silent DriveBackupMissingError, but rethrows on interactive sync', async () => {
    vi.spyOn(googleAuth, 'getStoredClientId').mockReturnValue('client-123');
    vi.spyOn(googleAccount, 'getGoogleAccount').mockReturnValue({ email: 'test@example.com' });
    vi.spyOn(googleAccount, 'fetchDriveAccount').mockResolvedValue(null);
    vi.spyOn(googleAuth, 'ensureGoogleAccessToken').mockResolvedValue('token-123');
    vi.spyOn(driveSync, 'syncWithGoogleDrive').mockRejectedValue(
      new driveApi.DriveBackupMissingError()
    );

    const silentResult = await autoSync.runDriveSync({ allowInteractive: false, force: true });
    expect(silentResult).toBeNull();
    expect(autoSync.getLastSyncError()).toContain('backup was removed');

    autoSync.clearSyncError();
    await expect(
      autoSync.runDriveSync({ allowInteractive: true, force: true })
    ).rejects.toBeInstanceOf(driveApi.DriveBackupMissingError);
    expect(autoSync.getLastSyncError()).toBeNull();
  });
});

describe('autoSync', () => {
  it('handles transient proxy errors during silent runDriveSync', async () => {
    vi.spyOn(googleAuth, 'getStoredClientId').mockReturnValue('client-123');
    vi.spyOn(googleAccount, 'getGoogleAccount').mockReturnValue({ email: 'test@example.com' });
    vi.spyOn(googleAuth, 'ensureGoogleAccessToken').mockRejectedValue(
      new Error('upstream_unavailable')
    );

    const result = await autoSync.runDriveSync();

    expect(result).toBeNull();
    expect(autoSync.getLastSyncError()).toBeNull();
    expect(autoSync.getSyncAuthPrompt()).toBeNull();
    expect(isQuietSyncError(new Error('upstream_unavailable'))).toBe(true);
  });

  it('handles transient proxy errors during silent runDriveSync with Failed to refresh Google session', async () => {
    vi.spyOn(googleAuth, 'getStoredClientId').mockReturnValue('client-123');
    vi.spyOn(googleAccount, 'getGoogleAccount').mockReturnValue({ email: 'test@example.com' });
    vi.spyOn(googleAuth, 'ensureGoogleAccessToken').mockRejectedValue(
      new Error('Failed to refresh Google session')
    );

    const result = await autoSync.runDriveSync();

    expect(result).toBeNull();
    expect(autoSync.getLastSyncError()).toBeNull();
    expect(autoSync.getSyncAuthPrompt()).toBeNull();
    expect(isQuietSyncError(new Error('Failed to refresh Google session'))).toBe(true);
  });
});
