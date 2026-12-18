import { useCallback, useEffect, useState } from 'react';
import {
  AUTO_SYNC_INTERVAL_MS,
  cancelPendingAutoSync,
  canAutoSync,
  clearSyncAuthPrompt,
  clearSyncError,
  dismissSyncAuthPrompt,
  formatSyncErrorMessage,
  getLastSyncError,
  isBackupMissingError,
  isDriveSyncInflight,
  isQuietSyncError,
  readSyncStatusSnapshot,
  runDriveSync,
  subscribeSyncStatusChange,
  triggerDebouncedSync,
  type SyncPhase,
  type SyncStatusSnapshot,
} from '../sync/autoSync';
import {
  applyRemoteSignOut,
  getStoredClientId,
  isAuthInteractionError,
  isGoogleScriptLoaded,
  isPopupBlockedError,
  loadGoogleScript,
  subscribeGoogleSignOut,
} from '../sync/googleAuth';
import { getGoogleAccount, setGoogleAccount } from '../sync/googleAccount';
import { clearSignedInSyncDisplayState } from '../sync/syncWatermark';
import { subscribeLocalPrefsChange } from '../prefs/prefs';

export interface SyncNowResult {
  synced: boolean;
  authBlocked?: boolean;
  backupMissing?: boolean;
  error?: string;
}

export function useAutoSync(): {
  status: SyncStatusSnapshot;
  syncNow: (
    interactive?: boolean,
    opts?: { allowCreateIfMissing?: boolean }
  ) => Promise<SyncNowResult>;
  scheduleSync: (delayMs?: number) => void;
  refreshStatus: () => void;
  dismissAuthPrompt: () => void;
} {
  const [status, setStatus] = useState<SyncStatusSnapshot>(() => {
    const staleError = getLastSyncError();
    if (staleError && isPopupBlockedError(staleError)) {
      clearSyncError();
      return readSyncStatusSnapshot('idle');
    }
    return readSyncStatusSnapshot();
  });

  const scheduleSync = useCallback((delayMs = 2000) => {
    triggerDebouncedSync(delayMs);
  }, []);

  const refreshStatus = useCallback((phase?: SyncPhase) => {
    setStatus(readSyncStatusSnapshot(phase ?? 'idle'));
  }, []);

  const dismissAuthPrompt = useCallback(() => {
    dismissSyncAuthPrompt();
  }, []);

  const syncNow = useCallback(
    async (
      interactive = false,
      opts?: { allowCreateIfMissing?: boolean }
    ): Promise<SyncNowResult> => {
      // Background sync requires both a client ID and an already signed-in Google account
      if (!getStoredClientId() || (!interactive && !getGoogleAccount())) {
        refreshStatus('skipped');
        return { synced: false };
      }
      setStatus((s) => ({ ...s, phase: 'syncing' }));
      try {
        const result = await runDriveSync({
          allowInteractive: interactive,
          force: true,
          ...(opts?.allowCreateIfMissing !== undefined
            ? { allowCreateIfMissing: opts.allowCreateIfMissing }
            : {}),
        });
        if (result?.success) {
          setStatus(readSyncStatusSnapshot('ok'));
          return { synced: true };
        }
        setStatus(readSyncStatusSnapshot('skipped'));
        return { synced: false };
      } catch (err: unknown) {
        if (isBackupMissingError(err)) {
          setStatus(readSyncStatusSnapshot(interactive ? 'idle' : 'error'));
          return { synced: false, backupMissing: true };
        }
        if (isPopupBlockedError(err) || isAuthInteractionError(err)) {
          setStatus(readSyncStatusSnapshot('idle'));
          return { synced: false, authBlocked: true };
        }
        // Silent background auth expiry shouldn't flag a scary error banner
        if (!interactive && isQuietSyncError(err)) {
          setStatus(readSyncStatusSnapshot('idle'));
          return { synced: false };
        }
        setStatus(readSyncStatusSnapshot('error'));
        return { synced: false, error: formatSyncErrorMessage(err) };
      }
    },
    [refreshStatus]
  );

  const hasActiveAuthPrompt = Boolean(status.authPrompt && !status.authPrompt.dismissed);

  useEffect(() => {
    if (
      hasActiveAuthPrompt &&
      getStoredClientId() &&
      !isGoogleScriptLoaded() &&
      (typeof navigator === 'undefined' || navigator.onLine !== false)
    ) {
      void loadGoogleScript().catch(() => {});
    }
  }, [hasActiveAuthPrompt]);

  useEffect(() => {
    const unsubscribeSyncStatus = subscribeSyncStatusChange(() => {
      setStatus(
        readSyncStatusSnapshot(
          isDriveSyncInflight() ? 'syncing' : getLastSyncError() ? 'error' : 'idle'
        )
      );
    });

    let initialSyncCancelled = false;
    if (canAutoSync()) {
      // syncNow sets status immediately. Defer that past this effect so the
      // first paint is not a nested update. A microtask is still before the
      // next frame.
      queueMicrotask(() => {
        if (!initialSyncCancelled) void syncNow(false);
      });
    }

    const interval = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      if (!canAutoSync()) return;
      void syncNow(false);
    }, AUTO_SYNC_INTERVAL_MS);

    const onVis = () => {
      if (document.visibilityState !== 'visible') return;
      if (!canAutoSync()) return;
      const last = readSyncStatusSnapshot().lastSyncedAt;
      if (last && Date.now() - last < 2 * 60 * 1000) return;
      void syncNow(false);
    };
    document.addEventListener('visibilitychange', onVis);

    const onOnline = () => {
      if (!canAutoSync()) return;
      void syncNow(false);
    };
    window.addEventListener('online', onOnline);
    const unsubscribeSignOut = subscribeGoogleSignOut(() => {
      applyRemoteSignOut();
      cancelPendingAutoSync();
      setGoogleAccount(null);
      clearSignedInSyncDisplayState();
      clearSyncAuthPrompt();
      clearSyncError();
      refreshStatus('idle');
    });

    const unsubscribeLocalPrefs = subscribeLocalPrefsChange(() => {
      triggerDebouncedSync();
    });

    return () => {
      initialSyncCancelled = true;
      unsubscribeSyncStatus();
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('online', onOnline);
      unsubscribeSignOut();
      unsubscribeLocalPrefs();
    };
  }, [syncNow, refreshStatus]);

  return { status, syncNow, scheduleSync, refreshStatus, dismissAuthPrompt };
}
