import type { Task } from '../types/task';
import { formatDate } from '../domain/dateUtils';
import { recordDiagEvent } from '../domain/diagnostics';
import { db } from './schema';
import {
  capDateTimestamps,
  capSortOrderByDate,
  changedSkipDates,
  mergeRemovedSkipped,
  mergeRemovedTimestamps,
  recordSkippedDateUpdates,
  removeFromSkippedTombstones,
  resolveNonTombstonedTimestamp,
} from './dbHelpers';

async function restoreSnapshotInTx(
  previousTask: Task,
  currentTask: Task | undefined,
  now: number
): Promise<Task> {
  const live = await db.tasks.get(previousTask.id);
  const prevHistory = previousTask.completionHistory || [];
  const prevHistorySet = new Set(prevHistory);
  const currentSources = [live, currentTask].filter((t): t is Task => Boolean(t));

  const addedCompletions: number[] = [];
  let knownRemoved = previousTask.removedCompletions;
  for (const src of currentSources) {
    for (const ts of src.completionHistory || []) {
      if (!prevHistorySet.has(ts)) addedCompletions.push(ts);
    }
    if (src.removedCompletions?.length) {
      knownRemoved = mergeRemovedTimestamps(knownRemoved, src.removedCompletions);
    }
  }
  const allKnownRemoved = mergeRemovedTimestamps(knownRemoved, addedCompletions);

  const restoredHistory = prevHistory
    .map((ts) => {
      if (!allKnownRemoved || !allKnownRemoved.includes(ts)) return ts;
      return resolveNonTombstonedTimestamp(ts, allKnownRemoved, formatDate(new Date(ts)));
    })
    .sort((a, b) => a - b);
  const restoredSet = new Set(restoredHistory);
  const mergedRemovedCompletions = allKnownRemoved?.filter((ts) => !restoredSet.has(ts));

  const prevSkippedSet = new Set(previousTask.skippedDates || []);
  const addedSkipped: string[] = [];
  for (const src of currentSources) {
    for (const d of src.skippedDates || []) {
      if (!prevSkippedSet.has(d)) addedSkipped.push(d);
    }
  }
  const mergedRemovedSkipped = removeFromSkippedTombstones(
    mergeRemovedSkipped(previousTask.removedSkippedDates, addedSkipped),
    previousTask.skippedDates || []
  );

  const currentSkippedRef = live?.skippedDates ?? currentTask?.skippedDates;
  const flippedSkipped = changedSkipDates(currentSkippedRef, previousTask.skippedDates || []);
  let mergedSkippedUpdatedAt = previousTask.skippedDateUpdatedAt
    ? { ...previousTask.skippedDateUpdatedAt }
    : undefined;
  for (const src of [currentTask, live]) {
    if (src?.skippedDateUpdatedAt) {
      for (const [k, v] of Object.entries(src.skippedDateUpdatedAt)) {
        if (!mergedSkippedUpdatedAt) mergedSkippedUpdatedAt = {};
        if (!mergedSkippedUpdatedAt[k] || v > mergedSkippedUpdatedAt[k]) {
          mergedSkippedUpdatedAt[k] = v;
        }
      }
    }
  }
  mergedSkippedUpdatedAt = recordSkippedDateUpdates(mergedSkippedUpdatedAt, flippedSkipped, now);

  let mergedSortOrderUpdatedAt = previousTask.sortOrderByDateUpdatedAt
    ? { ...previousTask.sortOrderByDateUpdatedAt }
    : undefined;
  for (const src of [currentTask, live]) {
    if (src?.sortOrderByDateUpdatedAt) {
      for (const [k, v] of Object.entries(src.sortOrderByDateUpdatedAt)) {
        if (!mergedSortOrderUpdatedAt) mergedSortOrderUpdatedAt = {};
        if (!mergedSortOrderUpdatedAt[k] || v > mergedSortOrderUpdatedAt[k]) {
          mergedSortOrderUpdatedAt[k] = v;
        }
      }
    }
  }
  const sortOrderCompareRef = live?.sortOrderByDate ?? currentTask?.sortOrderByDate;
  const sortOrderChangedKeys = new Set<string>([
    ...Object.keys(previousTask.sortOrderByDate || {}),
    ...Object.keys(sortOrderCompareRef || {}),
  ]);
  for (const k of sortOrderChangedKeys) {
    if (previousTask.sortOrderByDate?.[k] !== sortOrderCompareRef?.[k]) {
      if (!mergedSortOrderUpdatedAt) mergedSortOrderUpdatedAt = {};
      mergedSortOrderUpdatedAt[k] = Math.max(now, (mergedSortOrderUpdatedAt[k] ?? 0) + 1);
    }
  }
  const restoredSortOrderByDate = previousTask.sortOrderByDate
    ? capSortOrderByDate(previousTask.sortOrderByDate)
    : undefined;
  const restoredSortOrderByDateUpdatedAt = mergedSortOrderUpdatedAt
    ? capDateTimestamps(mergedSortOrderUpdatedAt)
    : undefined;

  const hadSnoozedUntil =
    previousTask.snoozedUntil === undefined &&
    (live?.snoozedUntil != null || currentTask?.snoozedUntil != null);
  const hadSnoozedFrom =
    previousTask.snoozedFrom === undefined &&
    (live?.snoozedFrom != null || currentTask?.snoozedFrom != null);

  const restored: Task = {
    ...previousTask,
    deletedAt: previousTask.deletedAt ?? null,
    completionHistory: restoredHistory,
    ...(mergedRemovedCompletions && mergedRemovedCompletions.length > 0
      ? { removedCompletions: mergedRemovedCompletions }
      : { removedCompletions: undefined }),
    ...(mergedRemovedSkipped && mergedRemovedSkipped.length > 0
      ? { removedSkippedDates: mergedRemovedSkipped }
      : { removedSkippedDates: undefined }),
    ...(mergedSkippedUpdatedAt && Object.keys(mergedSkippedUpdatedAt).length > 0
      ? { skippedDateUpdatedAt: mergedSkippedUpdatedAt }
      : { skippedDateUpdatedAt: undefined }),
    ...(restoredSortOrderByDate
      ? { sortOrderByDate: restoredSortOrderByDate }
      : { sortOrderByDate: undefined }),
    ...(restoredSortOrderByDateUpdatedAt
      ? { sortOrderByDateUpdatedAt: restoredSortOrderByDateUpdatedAt }
      : { sortOrderByDateUpdatedAt: undefined }),
    ...(hadSnoozedUntil ? { snoozedUntil: null } : {}),
    ...(hadSnoozedFrom ? { snoozedFrom: null } : {}),
    updatedAt: Math.max(now, (live?.updatedAt ?? 0) + 1),
  };
  await db.tasks.put(restored);
  recordDiagEvent('restore_snapshot', `id=${restored.id}`);
  return restored;
}

/**
 * Restore a prior task snapshot (for Undo), updating CRDT tombstones and sync-safe snooze clears
 * so undone changes do not resurrect on Google Drive sync.
 */
export async function restoreTaskSnapshot(
  previousTask: Task,
  currentTask?: Task
): Promise<Task> {
  return db.transaction('rw', db.tasks, async () => {
    return restoreSnapshotInTx(previousTask, currentTask, Date.now());
  });
}

/**
 * Atomically restore multiple task snapshots (for Undo after bulk snooze/unsnooze).
 */
export async function restoreTaskSnapshots(
  pairs: ReadonlyArray<{ previousTask: Task; currentTask?: Task }>
): Promise<Task[]> {
  if (pairs.length === 0) return [];
  return db.transaction('rw', db.tasks, async () => {
    const now = Date.now();
    const results: Task[] = [];
    for (const pair of pairs) {
      results.push(await restoreSnapshotInTx(pair.previousTask, pair.currentTask, now));
    }
    return results;
  });
}
