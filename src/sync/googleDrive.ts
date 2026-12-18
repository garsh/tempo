import { db } from '../db/db';
import { recordDiagEvent } from '../domain/diagnostics';
import {
  hasExpiredTombstones,
  mergeTasks,
  TOMBSTONE_TTL_MS,
} from '../domain/merge';
import {
  compactSyncData,
  MAX_SYNC_BYTES,
  parseSyncPayload,
  readResponseTextCapped,
  SYNC_VERSION,
  SyncPayloadError,
  utf8ByteLength,
} from '../domain/syncPayload';
import {
  getLocalSyncedBeforeForFile,
  getRememberedDriveFileId,
  getTombstonesPrunedBefore,
  hasClockBehindLastSync,
  recordSyncedFile,
  setRememberedDriveFileId,
  setTombstonesPrunedBefore,
} from './syncWatermark';
import {
  applySyncedPrefs,
  getSyncedPrefs,
  hasSyncedPrefs,
  mergePrefs,
  type SyncedPrefs,
} from '../prefs/prefs';
import type { SyncData, Task } from '../types/task';

const BACKUP_FILENAME = 'tempo_backup.json';
const DRIVE_API_URL = 'https://www.googleapis.com/drive/v3';
const UPLOAD_API_URL = 'https://www.googleapis.com/upload/drive/v3';
const DRIVE_FILE_ID_RE = /^[A-Za-z0-9_-]+$/;
const DRIVE_META_TIMEOUT_MS = 25_000;
const DRIVE_DATA_TIMEOUT_MS = 60_000;

/** Use Google Drive's resumable upload protocol above 4 MB (simple media upload limit is 5 MB). */
export const SIMPLE_UPLOAD_MAX_BYTES = 4 * 1024 * 1024;

export { SYNC_VERSION };

export interface DriveSyncResult {
  success: boolean;
  tasksCount: number;
  syncedAt: number;
  error?: string;
  staleReplaced?: boolean;
  preservedNewTasksCount?: number;
  discardedStaleEditsCount?: number;
  needsFollowUpSync?: boolean;
}

export class DriveConflictError extends Error {
  constructor(message = 'Drive upload conflict (412)') {
    super(message);
    this.name = 'DriveConflictError';
  }
}

export class DriveAuthError extends Error {
  constructor(message = 'Google Drive authorization expired (401)') {
    super(message);
    this.name = 'DriveAuthError';
  }
}

export class SyncCancelledError extends Error {
  constructor(message = 'Sync cancelled') {
    super(message);
    this.name = 'SyncCancelledError';
  }
}

export class DriveClockSkewError extends Error {
  constructor(
    message = 'Your device clock is behind your last sync time. Check your system date and time, then retry.'
  ) {
    super(message);
    this.name = 'DriveClockSkewError';
  }
}

export class DriveBackupMissingError extends Error {
  constructor(
    message = 'Your Google Drive backup was removed on another device. Open Settings to Sync Now (create a new backup) or Sign out.'
  ) {
    super(message);
    this.name = 'DriveBackupMissingError';
  }
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  if (typeof AbortController === 'undefined') {
    return fetch(url, init);
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function formatHttpFailure(prefix: string, res: Response): string {
  const parts = [res.status ? String(res.status) : '', res.statusText || ''].filter(Boolean);
  return parts.length > 0 ? `${prefix}: ${parts.join(' ')}` : prefix;
}

export function isSafeDriveFileId(id: string): boolean {
  return DRIVE_FILE_ID_RE.test(id);
}

/**
 * Keep using the remembered file when it is still in the list.
 * Otherwise use the newest safe id. This steady-state choice never deletes extras.
 * `idsNewestFirst` must already be ordered by modifiedTime descending.
 */
export function selectBackupFileId(remembered: string | null, idsNewestFirst: string[]): string | null {
  const safe = idsNewestFirst.filter(isSafeDriveFileId);
  if (remembered && isSafeDriveFileId(remembered) && safe.includes(remembered)) return remembered;
  return safe[0] ?? null;
}

interface BackupFileListing {
  id?: string;
  modifiedTime?: string;
  createdTime?: string;
}

interface CreatedBackupPlan {
  keepId: string;
  deleteIds: string[];
}

/**
 * Two devices that both see an empty app folder can each create a file before either
 * search sees the other. Files created within this window of each other are that race.
 * Older files are established backups and are not deleted from this path.
 */
const BACKUP_CREATE_RACE_WINDOW_MS = 2 * 60 * 1000;

function parseDriveTime(value: string | undefined): number | null {
  if (!value) return null;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : ms;
}

function safeBackupFiles(
  files: ReadonlyArray<BackupFileListing>
): Array<BackupFileListing & { id: string }> {
  return files.filter(
    (file): file is BackupFileListing & { id: string } =>
      typeof file.id === 'string' && isSafeDriveFileId(file.id)
  );
}

/**
 * Earliest createdTime wins so the first file in the race is the one both devices keep.
 * Equal timestamps tie-break by id. modifiedTime is ignored because an upload changes it.
 * Missing createdTime sorts last.
 */
export function chooseCreatedBackupWinner(files: ReadonlyArray<BackupFileListing>): string | null {
  const safe = safeBackupFiles(files);
  if (safe.length === 0) return null;
  const ranked = [...safe].sort((a, b) => {
    const created = compareDriveTimeAsc(a.createdTime, b.createdTime);
    if (created !== 0) return created;
    if (a.id === b.id) return 0;
    return a.id < b.id ? -1 : 1;
  });
  return ranked[0].id;
}

function compareDriveTimeAsc(a: string | undefined, b: string | undefined): number {
  const aMs = parseDriveTime(a);
  const bMs = parseDriveTime(b);
  if (aMs === bMs) return 0;
  if (aMs == null) return 1;
  if (bMs == null) return -1;
  return aMs < bMs ? -1 : 1;
}

/**
 * Decide which file to sync after this device created one because the folder looked empty.
 * Same-race duplicates are removed. A file created earlier than the race window is kept,
 * and only the file this device just created is removed in that case.
 */
export function planCreatedBackupReconcile(
  createdId: string,
  files: ReadonlyArray<BackupFileListing>,
  raceWindowMs = BACKUP_CREATE_RACE_WINDOW_MS
): CreatedBackupPlan {
  const safe = safeBackupFiles(files);
  const ours = safe.find((file) => file.id === createdId);

  if (!ours) {
    if (safe.length === 0) return { keepId: createdId, deleteIds: [] };
    if (safe.length === 1) return { keepId: safe[0].id, deleteIds: [] };
    const keepId = selectBackupFileId(null, orderBackupFileIdsNewestFirst(safe)) ?? safe[0].id;
    return { keepId, deleteIds: [] };
  }

  if (safe.length === 1) return { keepId: ours.id, deleteIds: [] };

  const ourTime = parseDriveTime(ours.createdTime);
  const peers = safe.filter((file) => file.id !== createdId);
  const datedPeers = peers.flatMap((file) => {
    const created = parseDriveTime(file.createdTime);
    return created == null ? [] : [{ file, created }];
  });

  if (ourTime == null) {
    const keepId = selectBackupFileId(null, orderBackupFileIdsNewestFirst(peers)) ?? peers[0].id;
    return { keepId, deleteIds: [createdId] };
  }

  const preexisting = datedPeers.filter((peer) => ourTime - peer.created >= raceWindowMs);
  if (preexisting.length > 0) {
    const keepId =
      selectBackupFileId(
        null,
        orderBackupFileIdsNewestFirst(preexisting.map((peer) => peer.file))
      ) ?? preexisting[0].file.id;
    return { keepId, deleteIds: [createdId] };
  }

  const racePeers = datedPeers.filter((peer) => ourTime - peer.created < raceWindowMs);
  if (racePeers.length === 0) {
    const keepId = selectBackupFileId(null, orderBackupFileIdsNewestFirst(peers)) ?? peers[0].id;
    return { keepId, deleteIds: [createdId] };
  }

  const cluster = [ours, ...racePeers.map((peer) => peer.file)];
  const keepId = chooseCreatedBackupWinner(cluster) ?? createdId;
  const deleteIds = cluster.map((file) => file.id).filter((id) => id !== keepId);
  return { keepId, deleteIds };
}

/**
 * Order Drive file metadata objects newest-first by `modifiedTime` descending.
 * Entries without a valid timestamp are sorted after dated ones, preserving order on ties.
 */
export function orderBackupFileIdsNewestFirst(
  files: ReadonlyArray<{ id?: string; modifiedTime?: string }>
): string[] {
  const parseModifiedMs = (value: string | undefined): number => {
    if (!value) return -Infinity;
    const ms = Date.parse(value);
    return Number.isNaN(ms) ? -Infinity : ms;
  };
  return [...files]
    .sort((a, b) => {
      const aTime = parseModifiedMs(a.modifiedTime);
      const bTime = parseModifiedMs(b.modifiedTime);
      if (aTime === bTime) return 0;
      return bTime > aTime ? 1 : -1;
    })
    .map((file) => file.id ?? '');
}

export function driveFileResourcePath(fileId: string): string {
  if (!isSafeDriveFileId(fileId)) throw new Error('Invalid Drive file id');
  return `/files/${encodeURIComponent(fileId)}`;
}

async function searchAppDataBackupFiles(accessToken: string): Promise<BackupFileListing[]> {
  const query = encodeURIComponent(`name='${BACKUP_FILENAME}' and trashed=false`);
  const fields = 'files(id,name,modifiedTime,createdTime)';
  const searchUrl =
    `${DRIVE_API_URL}/files?spaces=appDataFolder&q=${query}&orderBy=modifiedTime desc&pageSize=10&fields=${fields}`;
  let searchRes = await fetchWithTimeout(
    searchUrl,
    { headers: { Authorization: `Bearer ${accessToken}` } },
    DRIVE_META_TIMEOUT_MS
  );
  // Some Drive views reject orderBy. Fall back so sync still finds the file.
  if (searchRes.status === 400) {
    searchRes = await fetchWithTimeout(
      `${DRIVE_API_URL}/files?spaces=appDataFolder&q=${query}&pageSize=10&fields=${fields}`,
      { headers: { Authorization: `Bearer ${accessToken}` } },
      DRIVE_META_TIMEOUT_MS
    );
  }

  if (searchRes.status === 401) {
    throw new DriveAuthError();
  }
  if (!searchRes.ok) {
    throw new Error(formatHttpFailure('Drive search failed', searchRes));
  }

  const searchData = (await searchRes.json()) as { files?: BackupFileListing[] };
  return searchData.files ?? [];
}

async function deleteAppDataBackupFile(fileId: string, accessToken: string): Promise<void> {
  const res = await fetchWithTimeout(
    `${DRIVE_API_URL}${driveFileResourcePath(fileId)}`,
    {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${accessToken}` },
    },
    DRIVE_META_TIMEOUT_MS
  );
  if (res.status === 401) {
    throw new DriveAuthError();
  }
  // The other device may already have removed this duplicate.
  if (res.status === 404 || res.ok) return;
  throw new Error(formatHttpFailure('Failed to remove duplicate Drive backup', res));
}

export async function getOrCreateAppDataFile(
  accessToken: string,
  isCancelled?: () => boolean,
  options?: { allowCreateIfMissing?: boolean }
): Promise<string> {
  const found = await searchAppDataBackupFiles(accessToken);
  const ids = orderBackupFileIdsNewestFirst(found);
  const remembered = getRememberedDriveFileId();
  const chosen = selectBackupFileId(remembered, ids);
  if (chosen) {
    if (isCancelled?.()) throw new SyncCancelledError();
    setRememberedDriveFileId(chosen);
    recordDiagEvent('drive_file', `chosen=${chosen} matches=${ids.filter(isSafeDriveFileId).length}`);
    return chosen;
  }

  if (remembered && options?.allowCreateIfMissing !== true) {
    recordDiagEvent('drive_backup_missing', `remembered=${remembered}`);
    throw new DriveBackupMissingError();
  }

  if (isCancelled?.()) throw new SyncCancelledError();

  const createRes = await fetchWithTimeout(
    `${DRIVE_API_URL}/files`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: BACKUP_FILENAME,
        parents: ['appDataFolder'],
      }),
    },
    DRIVE_META_TIMEOUT_MS
  );

  if (createRes.status === 401) {
    throw new DriveAuthError();
  }
  if (!createRes.ok) {
    throw new Error(formatHttpFailure('Failed to create backup file in Drive', createRes));
  }

  const createdFile = (await createRes.json()) as { id?: string };
  if (!createdFile.id || !isSafeDriveFileId(createdFile.id)) {
    throw new Error('Drive returned an invalid file id');
  }
  if (isCancelled?.()) throw new SyncCancelledError();

  const listed = await searchAppDataBackupFiles(accessToken);
  if (isCancelled?.()) throw new SyncCancelledError();
  const plan = planCreatedBackupReconcile(createdFile.id, listed);
  for (const extraId of plan.deleteIds) {
    if (isCancelled?.()) throw new SyncCancelledError();
    await deleteAppDataBackupFile(extraId, accessToken);
  }
  setRememberedDriveFileId(plan.keepId);
  recordDiagEvent(
    'drive_file',
    plan.deleteIds.length > 0
      ? `created=${createdFile.id} kept=${plan.keepId} removed=${plan.deleteIds.join(',')}`
      : `created=${createdFile.id}`
  );
  return plan.keepId;
}

export async function downloadDriveBackup(
  fileId: string,
  accessToken: string
): Promise<{ data: SyncData | null; etag: string | null }> {
  const res = await fetchWithTimeout(
    `${DRIVE_API_URL}${driveFileResourcePath(fileId)}?alt=media`,
    { headers: { Authorization: `Bearer ${accessToken}` } },
    DRIVE_DATA_TIMEOUT_MS
  );

  if (res.status === 401) {
    throw new DriveAuthError();
  }

  if (res.status === 404 || res.headers.get('content-length') === '0') {
    return { data: null, etag: res.headers.get('ETag') };
  }

  if (!res.ok) {
    throw new Error(formatHttpFailure('Failed to download backup', res));
  }

  let text: string;
  try {
    text = await readResponseTextCapped(res, MAX_SYNC_BYTES);
  } catch (err) {
    if (err instanceof SyncPayloadError) {
      recordDiagEvent('drive_download_rejected', err.message);
    }
    throw err;
  }
  if (!text || text.trim() === '') {
    return { data: null, etag: res.headers.get('ETag') };
  }

  try {
    const parsed = parseSyncPayload(text);
    const data: SyncData = {
      version: SYNC_VERSION,
      exportedAt: parsed.exportedAt ?? Date.now(),
      ...(parsed.tombstonesPrunedBefore !== undefined
        ? { tombstonesPrunedBefore: parsed.tombstonesPrunedBefore }
        : {}),
      tasks: parsed.tasks,
      ...(parsed.prefs !== undefined ? { prefs: parsed.prefs } : {}),
    };
    return { data, etag: res.headers.get('ETag') };
  } catch (err) {
    // Do not replace a rejected backup with a local upload.
    if (err instanceof SyncPayloadError) {
      recordDiagEvent('drive_download_rejected', err.message);
      throw err;
    }
    return { data: null, etag: res.headers.get('ETag') };
  }
}

function isSafeDriveUploadUrl(rawUrl: string): boolean {
  try {
    const url = new URL(rawUrl);
    return (
      url.protocol === 'https:' &&
      url.hostname === 'www.googleapis.com' &&
      url.pathname.startsWith('/upload/drive/v3/')
    );
  } catch {
    return false;
  }
}

function checkUploadResponse(res: Response): void {
  if (res.status === 401) {
    throw new DriveAuthError();
  }
  if (res.status === 412) {
    throw new DriveConflictError();
  }
  if (!res.ok) {
    throw new Error(formatHttpFailure('Failed to upload to Drive', res));
  }
}

export async function uploadDriveBackup(
  fileId: string,
  accessToken: string,
  data: SyncData,
  etag?: string | null
): Promise<string | null> {
  const bodyText = JSON.stringify(compactSyncData(data));
  const byteLen = utf8ByteLength(bodyText);
  const filePath = driveFileResourcePath(fileId);

  if (byteLen <= SIMPLE_UPLOAD_MAX_BYTES) {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    };
    if (etag) {
      headers['If-Match'] = etag;
    }

    const res = await fetchWithTimeout(
      `${UPLOAD_API_URL}${filePath}?uploadType=media`,
      {
        method: 'PATCH',
        headers,
        body: bodyText,
      },
      DRIVE_DATA_TIMEOUT_MS
    );
    checkUploadResponse(res);
    recordDiagEvent('drive_upload', `bytes=${byteLen} mode=media`);
    return res.headers.get('ETag');
  }

  const initHeaders: Record<string, string> = {
    Authorization: `Bearer ${accessToken}`,
    'Content-Type': 'application/json; charset=UTF-8',
    'X-Upload-Content-Type': 'application/json',
    'X-Upload-Content-Length': String(byteLen),
  };
  if (etag) {
    initHeaders['If-Match'] = etag;
  }

  const initRes = await fetchWithTimeout(
    `${UPLOAD_API_URL}${filePath}?uploadType=resumable`,
    {
      method: 'PATCH',
      headers: initHeaders,
      body: '{}',
    },
    DRIVE_META_TIMEOUT_MS
  );
  checkUploadResponse(initRes);

  const uploadUrl = initRes.headers.get('Location');
  if (!uploadUrl || !isSafeDriveUploadUrl(uploadUrl)) {
    throw new Error('Failed to upload to Drive: invalid resumable upload URL');
  }

  const putRes = await fetchWithTimeout(
    uploadUrl,
    {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
      },
      body: bodyText,
    },
    DRIVE_DATA_TIMEOUT_MS
  );
  checkUploadResponse(putRes);
  recordDiagEvent('drive_upload', `bytes=${byteLen} mode=resumable`);
  return putRes.headers.get('ETag');
}

function getChangedEntities<T extends { id: string }>(local: T[], merged: T[]): T[] {
  const localMap = new Map(local.map((item) => [item.id, item]));
  return merged.filter((item) => {
    const existing = localMap.get(item.id);
    if (!existing) return true;
    return JSON.stringify(existing) !== JSON.stringify(item);
  });
}

interface PrunedEntityIds {
  tasks: string[];
}

interface MergedSyncResult {
  tasks: Task[];
  prefs?: SyncedPrefs;
  tombstonesPrunedBefore: number;
  prunedIds: PrunedEntityIds;
  /** Last sync is at least the tombstone window old; write `tasks` only after the Drive upload succeeds. */
  replaceLocal?: boolean;
  preservedNewTasksCount?: number;
  discardedStaleEditsCount?: number;
}

function collectPrunedIds<T extends { id: string }>(localItems: T[], mergedItems: T[]): string[] {
  const mergedIds = new Set(mergedItems.map((item) => item.id));
  return localItems.filter((item) => !mergedIds.has(item.id)).map((item) => item.id);
}

interface PrunableTable<T> {
  bulkGet?: (ids: string[]) => Promise<(T | undefined)[]>;
  bulkDelete?: (ids: string[]) => Promise<void>;
}

async function deleteStillPrunableRows<
  T extends { id: string; updatedAt: number; deletedAt?: number | null },
>(table: PrunableTable<T>, ids: string[], cutoff: number): Promise<void> {
  if (ids.length === 0 || typeof table.bulkDelete !== 'function') return;
  if (typeof table.bulkGet !== 'function') {
    await table.bulkDelete(ids);
    return;
  }
  const current = await table.bulkGet(ids);
  const safeToDelete: string[] = [];
  for (let i = 0; i < ids.length; i++) {
    const row = current[i];
    if (!row) continue;
    if (row.deletedAt) {
      if (cutoff <= 0 || row.deletedAt <= cutoff) safeToDelete.push(ids[i]);
    } else if (cutoff > 0 && row.updatedAt <= cutoff) {
      safeToDelete.push(ids[i]);
    }
  }
  if (safeToDelete.length > 0) {
    await table.bulkDelete(safeToDelete);
  }
}

/** Local snapshot is older than the deletion-marker window for this Drive file. */
export function isLocalSnapshotStale(lastSyncedAt: number | null, now: number): boolean {
  return lastSyncedAt != null && now - lastSyncedAt >= TOMBSTONE_TTL_MS;
}

async function replaceLocalTasks(
  remoteTasks: Task[],
  removeIds: string[],
  snapshotStartedAt: number
): Promise<boolean> {
  let hadConcurrentLocalEdit = false;
  await db.transaction('rw', db.tasks, async () => {
    if (remoteTasks.length > 0) {
      if (typeof db.tasks.bulkGet === 'function') {
        const liveRows = await db.tasks.bulkGet(remoteTasks.map((t) => t.id));
        const safeToPut: Task[] = [];
        for (let i = 0; i < remoteTasks.length; i++) {
          const live = liveRows[i];
          if (live && live.updatedAt > snapshotStartedAt) {
            hadConcurrentLocalEdit = true;
          } else {
            safeToPut.push(remoteTasks[i]);
          }
        }
        if (safeToPut.length > 0) await db.tasks.bulkPut(safeToPut);
      } else {
        await db.tasks.bulkPut(remoteTasks);
      }
    }
    if (removeIds.length > 0 && typeof db.tasks.bulkDelete === 'function') {
      if (typeof db.tasks.bulkGet === 'function') {
        const liveDrops = await db.tasks.bulkGet(removeIds);
        const safeToDelete: string[] = [];
        for (let i = 0; i < removeIds.length; i++) {
          const live = liveDrops[i];
          if (live && live.updatedAt > snapshotStartedAt) {
            hadConcurrentLocalEdit = true;
          } else {
            safeToDelete.push(removeIds[i]);
          }
        }
        if (safeToDelete.length > 0) await db.tasks.bulkDelete(safeToDelete);
      } else {
        await db.tasks.bulkDelete(removeIds);
      }
    }
  });
  return hadConcurrentLocalEdit;
}

async function deletePrunedEntities(prunedIds: PrunedEntityIds, cutoff: number): Promise<void> {
  if (prunedIds.tasks.length === 0) return;

  await db.transaction('rw', db.tasks, async () => {
    await deleteStillPrunableRows(
      db.tasks as unknown as PrunableTable<Task>,
      prunedIds.tasks,
      cutoff
    );
  });
}

async function mergeRemoteIntoLocal(
  remoteData: SyncData | null,
  fileId: string,
  now: number,
  isCancelled?: () => boolean
): Promise<MergedSyncResult> {
  const remoteTasks: Task[] = remoteData?.tasks || [];
  const localPrefs = getSyncedPrefs();
  const localPrunedBefore = getTombstonesPrunedBefore(fileId);
  const localSyncedBefore = getLocalSyncedBeforeForFile(fileId, now);
  let effectivePrunedBefore = Math.max(
    localPrunedBefore,
    remoteData?.tombstonesPrunedBefore ?? 0
  );

  return await db.transaction('rw', db.tasks, async () => {
    const localTasks = await db.tasks.toArray();

    if (isCancelled?.()) throw new SyncCancelledError();

    // A device that has not synced this file for 30 days adopts the downloaded snapshot,
    // while preserving brand-new active tasks created locally after `localSyncedBefore`.
    // Writes wait until the upload succeeds, so a failed sync keeps the local tasks.
    if (remoteData !== null && localSyncedBefore != null && isLocalSnapshotStale(localSyncedBefore, now)) {
      const remoteIds = new Set(remoteTasks.map((task) => task.id));
      const newlyCreatedLocal: Task[] = [];
      const dropIds: string[] = [];
      let discardedStaleEditsCount = 0;

      for (const task of localTasks) {
        if (!remoteIds.has(task.id)) {
          if (!task.deletedAt && task.createdAt > localSyncedBefore) {
            newlyCreatedLocal.push(task);
          } else {
            dropIds.push(task.id);
            if (task.createdAt <= localSyncedBefore && task.updatedAt > localSyncedBefore) {
              discardedStaleEditsCount += 1;
            }
          }
        } else if (task.createdAt <= localSyncedBefore && task.updatedAt > localSyncedBefore) {
          discardedStaleEditsCount += 1;
        }
      }

      const nextTasks = [...remoteTasks, ...newlyCreatedLocal];
      recordDiagEvent(
        'drive_sync_stale_replace',
        `local=${localTasks.length} remote=${remoteTasks.length} drop=${dropIds.length} preservedNew=${newlyCreatedLocal.length} discardedEdits=${discardedStaleEditsCount}`
      );
      const stalePrefs = remoteData.prefs !== undefined ? remoteData.prefs : undefined;
      return {
        tasks: nextTasks,
        ...(stalePrefs !== undefined ? { prefs: stalePrefs } : {}),
        tombstonesPrunedBefore: remoteData.tombstonesPrunedBefore ?? 0,
        prunedIds: { tasks: dropIds },
        replaceLocal: true,
        preservedNewTasksCount: newlyCreatedLocal.length,
        discardedStaleEditsCount,
      };
    }

    const autoCutoff = now - TOMBSTONE_TTL_MS;
    if (
      autoCutoff > effectivePrunedBefore &&
      (hasExpiredTombstones(localTasks, autoCutoff) ||
        hasExpiredTombstones(remoteTasks, autoCutoff))
    ) {
      effectivePrunedBefore = autoCutoff;
    }

    const pruneOptions = {
      prunedBefore: effectivePrunedBefore,
      localSyncedBefore,
      hasRemote: remoteData !== null,
    };

    const mergedTasks = mergeTasks(localTasks, remoteTasks, pruneOptions);
    const mergedPrefs = mergePrefs(localPrefs, remoteData?.prefs);
    const tasksToPut = getChangedEntities(localTasks, mergedTasks);

    if (isCancelled?.()) throw new SyncCancelledError();

    if (tasksToPut.length > 0) await db.tasks.bulkPut(tasksToPut);

    const prunedIds: PrunedEntityIds = {
      tasks: collectPrunedIds(localTasks, mergedTasks),
    };

    recordDiagEvent(
      'drive_sync',
      `local=${localTasks.length} remote=${remoteTasks.length} merged=${mergedTasks.length} updatedTasks=${tasksToPut.length} pruned=${prunedIds.tasks.length}`
    );

    return {
      tasks: mergedTasks,
      ...(hasSyncedPrefs(mergedPrefs) ? { prefs: mergedPrefs } : {}),
      tombstonesPrunedBefore: effectivePrunedBefore,
      prunedIds,
    };
  });
}

function syncContentSignature(data: SyncData): string {
  const compact = compactSyncData(data);
  const byId = <T extends { id: string }>(items: T[]) =>
    [...items].sort((a, b) => a.id.localeCompare(b.id));
  return JSON.stringify({
    tombstonesPrunedBefore: compact.tombstonesPrunedBefore ?? 0,
    tasks: byId(compact.tasks),
    ...(compact.prefs ? { prefs: compact.prefs } : {}),
  });
}

/**
 * Full Drive sync with ETag / If-Match. On 412 conflict, re-download, re-merge, retry once.
 */
export async function syncWithGoogleDrive(
  accessToken: string,
  options?: { isCancelled?: () => boolean; allowCreateIfMissing?: boolean }
): Promise<DriveSyncResult> {
  const isCancelled = options?.isCancelled;
  const assertNotCancelled = () => {
    if (isCancelled?.()) throw new SyncCancelledError();
  };

  assertNotCancelled();

  const fileId = await getOrCreateAppDataFile(accessToken, isCancelled, {
    allowCreateIfMissing: options?.allowCreateIfMissing,
  });

  const attempt = async (): Promise<DriveSyncResult> => {
    assertNotCancelled();
    const { data: remoteData, etag } = await downloadDriveBackup(fileId, accessToken);
    assertNotCancelled();
    const now = Date.now();
    if (hasClockBehindLastSync(fileId, now)) {
      recordDiagEvent('drive_sync_clock_skew', `file=${fileId}`);
      throw new DriveClockSkewError();
    }
    const merged = await mergeRemoteIntoLocal(remoteData, fileId, now, isCancelled);
    assertNotCancelled();

    const syncPayload: SyncData = {
      version: SYNC_VERSION,
      exportedAt: now,
      ...(merged.tombstonesPrunedBefore > 0
        ? { tombstonesPrunedBefore: merged.tombstonesPrunedBefore }
        : {}),
      tasks: merged.tasks,
      ...(merged.prefs ? { prefs: merged.prefs } : {}),
    };

    if (remoteData !== null && syncContentSignature(remoteData) === syncContentSignature(syncPayload)) {
      recordDiagEvent('drive_sync_noop', 'upload skipped');
    } else {
      await uploadDriveBackup(fileId, accessToken, syncPayload, etag);
    }

    assertNotCancelled();
    let hadConcurrentLocalEdit = false;
    if (merged.replaceLocal) {
      hadConcurrentLocalEdit = await replaceLocalTasks(
        merged.tasks,
        merged.prunedIds.tasks,
        now
      );
      if (merged.prefs && remoteData?.prefs !== undefined) {
        applySyncedPrefs(merged.prefs, { replaceBefore: now });
      }
    } else {
      await deletePrunedEntities(merged.prunedIds, merged.tombstonesPrunedBefore);
      if (merged.prefs) {
        applySyncedPrefs(merged.prefs);
      }
    }
    assertNotCancelled();
    recordSyncedFile(fileId, now);
    if (merged.tombstonesPrunedBefore > 0) {
      setTombstonesPrunedBefore(merged.tombstonesPrunedBefore, fileId);
    }

    return {
      success: true,
      tasksCount: merged.tasks.length,
      syncedAt: now,
      ...(merged.replaceLocal
        ? {
            staleReplaced: true,
            preservedNewTasksCount: merged.preservedNewTasksCount ?? 0,
            discardedStaleEditsCount: merged.discardedStaleEditsCount ?? 0,
            ...(hadConcurrentLocalEdit ? { needsFollowUpSync: true } : {}),
          }
        : {}),
    };
  };

  try {
    return await attempt();
  } catch (err) {
    if (err instanceof DriveConflictError && !isCancelled?.()) {
      // Another client wrote — merge again and retry upload once
      return await attempt();
    }
    throw err;
  }
}

/**
 * Permanently delete all Tempo backup files (`tempo_backup.json`) from Google Drive's
 * hidden `appDataFolder`.
 */
export async function deleteGoogleDriveBackup(
  accessToken: string
): Promise<{ deletedFiles: number }> {
  const query = encodeURIComponent(`name='${BACKUP_FILENAME}' and trashed=false`);
  const fileIds: string[] = [];
  let pageToken: string | undefined;

  do {
    const pageParam = pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '';
    const searchUrl =
      `${DRIVE_API_URL}/files?spaces=appDataFolder&q=${query}&pageSize=100&fields=nextPageToken,files(id)${pageParam}`;
    const searchRes = await fetchWithTimeout(
      searchUrl,
      { headers: { Authorization: `Bearer ${accessToken}` } },
      DRIVE_META_TIMEOUT_MS
    );

    if (searchRes.status === 401) {
      throw new DriveAuthError();
    }
    if (!searchRes.ok) {
      throw new Error(formatHttpFailure('Drive search failed', searchRes));
    }

    const searchData = (await searchRes.json()) as {
      nextPageToken?: string;
      files?: { id?: string }[];
    };
    for (const file of searchData.files ?? []) {
      if (file.id && isSafeDriveFileId(file.id)) {
        fileIds.push(file.id);
      }
    }
    pageToken = searchData.nextPageToken;
  } while (pageToken);

  let deletedFiles = 0;
  for (const fileId of fileIds) {
    const delRes = await fetchWithTimeout(
      `${DRIVE_API_URL}${driveFileResourcePath(fileId)}`,
      {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${accessToken}` },
      },
      DRIVE_META_TIMEOUT_MS
    );
    if (delRes.status === 401) {
      throw new DriveAuthError();
    }
    if (delRes.status === 404) {
      continue;
    }
    if (!delRes.ok) {
      throw new Error(formatHttpFailure('Failed to delete backup from Drive', delRes));
    }
    deletedFiles += 1;
  }

  recordDiagEvent('drive_delete_backup', `deletedFiles=${deletedFiles}`);
  return { deletedFiles };
}
