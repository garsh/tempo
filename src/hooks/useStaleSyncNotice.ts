import { useEffect, useMemo, useRef, useState } from 'react';
import { subscribeSyncCompleted } from '../sync/autoSync';
import { isLocalSnapshotStale } from '../sync/driveSync';

interface UseStaleSyncNoticeParams {
  hasAccount: boolean;
  lastSyncedAt: number | null;
  todayKey: string;
  showInfoToast: (message: string) => void;
}

/**
 * Track whether the local snapshot has gone stale beyond the tombstone window and
 * notify the user when a stale sync replaces local state from Google Drive.
 */
export function useStaleSyncNotice({
  hasAccount,
  lastSyncedAt,
  todayKey,
  showInfoToast,
}: UseStaleSyncNoticeParams): boolean {
  const [staleCheckNowMs, setStaleCheckNowMs] = useState(() => Date.now());
  const prevDepsRef = useRef({ todayKey, lastSyncedAt });

  useEffect(() => {
    if (
      prevDepsRef.current.todayKey === todayKey &&
      prevDepsRef.current.lastSyncedAt === lastSyncedAt
    ) {
      return;
    }
    prevDepsRef.current = { todayKey, lastSyncedAt };
    const timer = window.setTimeout(() => {
      setStaleCheckNowMs(Date.now());
    }, 0);
    return () => window.clearTimeout(timer);
  }, [todayKey, lastSyncedAt]);

  const isSyncStale = useMemo(
    () => hasAccount && isLocalSnapshotStale(lastSyncedAt, staleCheckNowMs),
    [hasAccount, lastSyncedAt, staleCheckNowMs]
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

  return isSyncStale;
}
