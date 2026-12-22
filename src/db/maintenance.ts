import { isCompleted } from '../domain/taskPredicates';
import { recordDiagEvent } from '../domain/diagnostics';
import { clearSyncWatermarkState } from '../sync/syncWatermark';
import { SHARE_CACHE } from '../pwa/shareText';
import { buildSampleData, isSampleId } from './sampleData';
import { db } from './schema';
import { toTombstone } from './dbHelpers';

export interface ClearAllDataPreview {
  openTasks: number;
  completedTasks: number;
  activeTasks: number;
}

/** Settings → "Load sample tasks": (re)insert the demo data with fresh dates. */
export async function loadSampleTasks(nowDate: Date = new Date()): Promise<number> {
  const tasks = buildSampleData(nowDate);
  await db.tasks.bulkPut(tasks.map((t) => ({ ...t, deletedAt: null })));
  recordDiagEvent('load_sample', `tasks=${tasks.length}`);
  return tasks.length;
}

/**
 * Settings → "Clear sample tasks": soft-delete (tombstone) every demo task so the
 * removal also propagates through Drive sync.
 */
export async function clearSampleTasks(): Promise<number> {
  const now = Date.now();
  let removed = 0;
  await db.transaction('rw', db.tasks, async () => {
    const tasks = (await db.tasks.toArray()).filter((t) => isSampleId(t.id) && !t.deletedAt);
    removed = tasks.length;
    await db.tasks.bulkPut(tasks.map((t) => toTombstone(t, now)));
  });
  recordDiagEvent('clear_sample', `removed=${removed}`);
  return removed;
}

export async function getClearAllDataPreview(): Promise<ClearAllDataPreview> {
  const allTasks = await db.tasks.toArray();
  let openTasks = 0;
  let completedTasks = 0;
  for (const t of allTasks) {
    if (t.deletedAt) continue;
    if (isCompleted(t)) completedTasks += 1;
    else openTasks += 1;
  }
  return {
    openTasks,
    completedTasks,
    activeTasks: openTasks + completedTasks,
  };
}

/**
 * Settings › Advanced → "Clear all current data":
 * permanently delete all tasks and tombstones from local IndexedDB (without creating new
 * tombstones), clear sync watermarks, and remove the share cache. Does not modify Google
 * Drive; if signed in, the next sync will restore backed-up tasks onto this device.
 */
export async function clearAllData(): Promise<number> {
  let removedTasks = 0;
  await db.transaction('rw', db.tasks, async () => {
    const allTasks = await db.tasks.toArray();
    removedTasks = allTasks.filter((x) => !x.deletedAt).length;
    await db.tasks.clear();
  });
  clearSyncWatermarkState();
  if (typeof caches !== 'undefined') {
    await caches.delete(SHARE_CACHE).catch(() => undefined);
  }
  recordDiagEvent('clear_all_data', `removedTasks=${removedTasks}`);
  return removedTasks;
}
