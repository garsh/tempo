import { CLOCK_SKEW_MS } from '../domain/syncPayload';
import { readLocalStorage, removeLocalStorage, writeLocalStorage } from '../domain/storage';

const TOMBSTONES_PRUNED_BEFORE_KEY = 'tempo_tombstones_pruned_before';
const TOMBSTONES_PRUNED_FILE_ID_KEY = 'tempo_tombstones_pruned_file_id';
const LAST_SYNCED_FILE_ID_KEY = 'tempo_last_synced_file_id';
const LAST_SYNCED_FILE_AT_KEY = 'tempo_last_synced_file_at';
const LAST_SYNC_KEY = 'tempo_last_synced_at';
const DRIVE_FILE_ID_KEY = 'tempo_drive_backup_file_id';

export function getRememberedDriveFileId(): string | null {
  return readLocalStorage(DRIVE_FILE_ID_KEY);
}

export function setRememberedDriveFileId(fileId: string): void {
  writeLocalStorage(DRIVE_FILE_ID_KEY, fileId);
}

/**
 * Read the local tombstone-pruned-before watermark (epoch ms), scoped to `fileId` when both
 * `fileId` and a stored file ID are non-empty. Returns 0 when absent or invalid.
 */
export function getTombstonesPrunedBefore(fileId?: string | null): number {
  const raw = readLocalStorage(TOMBSTONES_PRUNED_BEFORE_KEY);
  if (!raw) return 0;
  const ts = Number(raw);
  if (!Number.isFinite(ts) || ts <= 0) return 0;

  const storedFileId = readLocalStorage(TOMBSTONES_PRUNED_FILE_ID_KEY);
  if (fileId && storedFileId && storedFileId !== fileId) {
    return 0;
  }
  return ts;
}

/**
 * Advance and persist the tombstone-pruned-before watermark.
 * When `fileId` is provided, scopes the watermark to that Drive file; otherwise keeps any existing
 * scope or stores an unscoped `''` marker for the next sync.
 */
export function setTombstonesPrunedBefore(ts: number, fileId?: string | null): void {
  if (!Number.isFinite(ts) || ts <= 0) return;
  if (fileId) {
    const next = Math.max(getTombstonesPrunedBefore(fileId), ts);
    writeLocalStorage(TOMBSTONES_PRUNED_BEFORE_KEY, String(next));
    writeLocalStorage(TOMBSTONES_PRUNED_FILE_ID_KEY, fileId);
    return;
  }

  const next = Math.max(getTombstonesPrunedBefore(), ts);
  writeLocalStorage(TOMBSTONES_PRUNED_BEFORE_KEY, String(next));
  if (readLocalStorage(TOMBSTONES_PRUNED_FILE_ID_KEY) === null) {
    writeLocalStorage(TOMBSTONES_PRUNED_FILE_ID_KEY, '');
  }
}

function readSyncedTimestampForFile(fileId: string): number | null {
  if (!fileId) return null;
  const stored = readLocalStorage(LAST_SYNCED_FILE_ID_KEY);
  if (stored === '') return null;
  if (stored !== null) {
    if (stored !== fileId) return null;
  } else {
    // Upgrade fallback for devices already synced prior to LAST_SYNCED_FILE_ID_KEY.
    const legacyFileId = readLocalStorage(DRIVE_FILE_ID_KEY);
    if (legacyFileId !== fileId) return null;
  }

  const rawAt = readLocalStorage(LAST_SYNCED_FILE_AT_KEY) ?? readLocalStorage(LAST_SYNC_KEY);
  if (!rawAt) return null;
  const lastSyncedAt = Number(rawAt);
  if (!Number.isFinite(lastSyncedAt) || lastSyncedAt <= 0) {
    return null;
  }
  return lastSyncedAt;
}

/** Return true when the device clock is behind the last successful sync for `fileId` beyond `skewMs`. */
export function hasClockBehindLastSync(
  fileId: string,
  now = Date.now(),
  skewMs = CLOCK_SKEW_MS
): boolean {
  const lastSyncedAt = readSyncedTimestampForFile(fileId);
  return lastSyncedAt !== null && lastSyncedAt > now + skewMs;
}

/**
 * Return this device's last successful sync timestamp for `fileId` so merge can tell stale
 * pre-prune local records apart from offline edits or newly restored backups.
 */
export function getLocalSyncedBeforeForFile(fileId: string, now = Date.now()): number | null {
  const lastSyncedAt = readSyncedTimestampForFile(fileId);
  if (lastSyncedAt === null) return null;
  if (lastSyncedAt > now + CLOCK_SKEW_MS) {
    return null;
  }
  return Math.min(lastSyncedAt, now);
}

export function recordSyncedFile(fileId: string, syncedAt?: number): void {
  if (!fileId) return;
  writeLocalStorage(LAST_SYNCED_FILE_ID_KEY, fileId);
  if (syncedAt !== undefined && Number.isFinite(syncedAt) && syncedAt > 0) {
    writeLocalStorage(LAST_SYNCED_FILE_AT_KEY, String(syncedAt));
  }
}

/**
 * Mark that a local JSON restore just occurred so the next Drive sync treats older restored
 * active tasks as new local state rather than stale deleted items.
 */
export function markLocalRestorePending(): void {
  writeLocalStorage(LAST_SYNCED_FILE_ID_KEY, '');
  removeLocalStorage(LAST_SYNCED_FILE_AT_KEY);
}

/**
 * Clear signed-in UI display state on plain sign-out while preserving file-scoped sync
 * provenance (`LAST_SYNCED_FILE_ID_KEY`, `LAST_SYNCED_FILE_AT_KEY`, and tombstone prune watermarks)
 * so signing back into the same Drive backup does not resurrect old deleted tasks.
 */
export function clearSignedInSyncDisplayState(): void {
  removeLocalStorage(DRIVE_FILE_ID_KEY);
  removeLocalStorage(LAST_SYNC_KEY);
}

export function clearSyncWatermarkState(): void {
  removeLocalStorage(TOMBSTONES_PRUNED_BEFORE_KEY);
  removeLocalStorage(TOMBSTONES_PRUNED_FILE_ID_KEY);
  removeLocalStorage(LAST_SYNCED_FILE_ID_KEY);
  removeLocalStorage(LAST_SYNCED_FILE_AT_KEY);
  removeLocalStorage(DRIVE_FILE_ID_KEY);
  removeLocalStorage(LAST_SYNC_KEY);
}
