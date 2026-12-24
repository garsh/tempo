import { db } from '../db/schema';
import { recordDiagEvent } from '../domain/diagnostics';
import {
  applySyncedPrefs,
  getSyncedPrefs,
  hasSyncedPrefs,
  mergePrefs,
  type SyncedPrefs,
} from '../prefs/prefs';
import type { SyncData, Task } from '../types/task';
import {
  downloadDriveBackup,
  DriveClockSkewError,
  DriveConflictError,
  getOrCreateAppDataFile,
  SyncCancelledError,
  uploadDriveBackup,
  type DriveSyncResult,
} from './driveApi';
import { hasExpiredTombstones, mergeTasks, TOMBSTONE_TTL_MS } from './merge';
import { SYNC_VERSION } from './syncConstants';
import { compactSyncData } from './syncPayload';
import {
  getLocalSyncedBeforeForFile,
  getTombstonesPrunedBefore,
  hasClockBehindLastSync,
  recordSyncedFile,
  setTombstonesPrunedBefore,
} from './syncWatermark';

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

    // A device that has not synced this file for 30 days still merges tasks that exist on Drive
    // (preserving newer local edits/completions and fresh local deletes) plus brand-new active
    // local tasks created after `localSyncedBefore`. Pre-existing local tasks missing from Drive
    // (expired remote deletes) and expired local tombstones are dropped. Writes wait until the
    // upload succeeds, so a failed sync keeps the local tasks.
    if (remoteData !== null && localSyncedBefore != null && isLocalSnapshotStale(localSyncedBefore, now)) {
      const remoteIds = new Set(remoteTasks.map((task) => task.id));
      const localForMerge: Task[] = [];
      let preservedNewTasksCount = 0;
      let discardedStaleEditsCount = 0;

      for (const task of localTasks) {
        if (task.deletedAt && task.deletedAt <= localSyncedBefore) {
          continue;
        }
        if (remoteIds.has(task.id)) {
          localForMerge.push(task);
        } else if (!task.deletedAt && task.createdAt > localSyncedBefore) {
          localForMerge.push(task);
          preservedNewTasksCount += 1;
        } else if (!task.deletedAt && task.createdAt <= localSyncedBefore && task.updatedAt > localSyncedBefore) {
          discardedStaleEditsCount += 1;
        }
      }

      let stalePrunedBefore = remoteData.tombstonesPrunedBefore ?? 0;
      const autoCutoff = now - TOMBSTONE_TTL_MS;
      if (
        autoCutoff > stalePrunedBefore &&
        (hasExpiredTombstones(localForMerge, autoCutoff) ||
          hasExpiredTombstones(remoteTasks, autoCutoff))
      ) {
        stalePrunedBefore = autoCutoff;
      }

      const nextTasks = mergeTasks(localForMerge, remoteTasks, {
        prunedBefore: stalePrunedBefore,
        localSyncedBefore: null,
        hasRemote: true,
      });
      const dropIds = collectPrunedIds(localTasks, nextTasks);

      recordDiagEvent(
        'drive_sync_stale_replace',
        `local=${localTasks.length} remote=${remoteTasks.length} drop=${dropIds.length} preservedNew=${preservedNewTasksCount} discardedEdits=${discardedStaleEditsCount}`
      );
      const stalePrefs = remoteData.prefs !== undefined ? remoteData.prefs : undefined;
      return {
        tasks: nextTasks,
        ...(stalePrefs !== undefined ? { prefs: stalePrefs } : {}),
        tombstonesPrunedBefore: stalePrunedBefore,
        prunedIds: { tasks: dropIds },
        replaceLocal: true,
        preservedNewTasksCount,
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
