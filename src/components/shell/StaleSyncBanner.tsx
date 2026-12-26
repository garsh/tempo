import { AlertCircle } from 'lucide-react';
import type { SyncStatusSnapshot } from '../../sync/autoSync';

interface StaleSyncBannerProps {
  lastSyncedAt: number;
  syncPhase: SyncStatusSnapshot['phase'];
  pwaUpdateWaiting: boolean;
  onUpdateApp: () => void;
  onSyncNow: () => void;
}

/** Status banner displayed when the local snapshot has not synced within the tombstone window. */
export function StaleSyncBanner({
  lastSyncedAt,
  syncPhase,
  pwaUpdateWaiting,
  onUpdateApp,
  onSyncNow,
}: StaleSyncBannerProps) {
  return (
    <div
      role="status"
      data-testid="stale-sync-banner"
      className="shrink-0 flex items-center justify-between gap-2 px-3 sm:px-5 py-2 text-[13px] bg-amber-500/10 border-b border-amber-500/30 text-warning-text"
    >
      <div className="flex items-center gap-2 min-w-0">
        <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
        <span className="truncate">
          Tasks haven&apos;t synced since{' '}
          {new Date(lastSyncedAt).toLocaleDateString(undefined, {
            month: 'short',
            year: 'numeric',
          })}
          . Tasks deleted on another device over 30 days ago won&apos;t be restored.
        </span>
      </div>
      {pwaUpdateWaiting ? (
        <button
          type="button"
          onClick={onUpdateApp}
          className="shrink-0 px-2.5 py-1 rounded-lg text-xs font-semibold bg-accent hover:bg-accent-hover text-white cursor-pointer"
        >
          Update app
        </button>
      ) : (
        <button
          type="button"
          disabled={syncPhase === 'syncing'}
          onClick={onSyncNow}
          className="shrink-0 px-2.5 py-1 rounded-lg text-xs font-semibold bg-accent hover:bg-accent-hover text-white disabled:opacity-60 cursor-pointer"
        >
          {syncPhase === 'syncing' ? 'Syncing…' : 'Sync now'}
        </button>
      )}
    </div>
  );
}
