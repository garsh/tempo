import type { Task } from '../types/task';
import { isFixedRecurring, isWindowPeriodic } from '../domain/taskPredicates';
import { MAX_HISTORY } from './syncConstants';

/** Default retention window for soft-delete tombstones before automatic pruning during Drive sync. */
export const TOMBSTONE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

interface MergePruneOptions {
  /** Drop tombstones (deletedAt != null) with deletedAt <= prunedBefore. */
  prunedBefore?: number;
  /**
   * Timestamp of this device's last successful sync against the same Drive file.
   * When `hasRemote` is true and `prunedBefore > 0`, a local-only active item with
   * `updatedAt <= localSyncedBefore && updatedAt <= prunedBefore`
   * was already synced before the prune and deleted+pruned remotely, so drop it.
   */
  localSyncedBefore?: number | null;
  /** True when remote data came from an actual Drive backup (not null/empty). */
  hasRemote?: boolean;
}

export function hasExpiredTombstones(
  items: ReadonlyArray<{ deletedAt?: number | null }>,
  cutoff: number
): boolean {
  if (!Number.isFinite(cutoff) || cutoff <= 0) return false;
  return items.some(
    (item) => typeof item.deletedAt === 'number' && item.deletedAt > 0 && item.deletedAt <= cutoff
  );
}

function capTail<T>(items: T[]): T[] {
  return items.length > MAX_HISTORY ? items.slice(-MAX_HISTORY) : items;
}

type Mergeable = {
  id: string;
  updatedAt: number;
  deletedAt?: number | null;
};

function mergeEntities<T extends Mergeable>(
  localItems: T[],
  remoteItems: T[],
  mergeExtras?: (local: T, remote: T, winner: T) => T,
  options?: MergePruneOptions
): T[] {
  const prunedBefore =
    options?.prunedBefore && Number.isFinite(options.prunedBefore) && options.prunedBefore > 0
      ? options.prunedBefore
      : 0;
  const canDropStaleActive = Boolean(
    options?.hasRemote &&
      prunedBefore > 0 &&
      options?.localSyncedBefore != null &&
      Number.isFinite(options.localSyncedBefore) &&
      options.localSyncedBefore > 0
  );
  const syncedBefore = canDropStaleActive ? options!.localSyncedBefore! : 0;
  const shouldPruneTombstone = (item: Mergeable): boolean =>
    Boolean(item.deletedAt && prunedBefore > 0 && item.deletedAt <= prunedBefore);

  const mergedMap = new Map<string, T>();
  const remoteMap = new Map<string, T>();
  for (const remote of remoteItems) {
    remoteMap.set(remote.id, remote);
  }

  const localIds = new Set<string>();

  for (const local of localItems) {
    localIds.add(local.id);
    const remote = remoteMap.get(local.id);

    if (!remote) {
      if (local.deletedAt) {
        if (shouldPruneTombstone(local)) continue;
      } else if (
        canDropStaleActive &&
        local.updatedAt <= syncedBefore &&
        local.updatedAt <= prunedBefore
      ) {
        continue;
      }
      mergedMap.set(local.id, { ...local });
      continue;
    }

    const merged = resolveConflict(local, remote, mergeExtras);
    if (shouldPruneTombstone(merged)) continue;
    mergedMap.set(local.id, merged);
  }

  for (const remote of remoteItems) {
    if (!localIds.has(remote.id)) {
      if (shouldPruneTombstone(remote)) continue;
      mergedMap.set(remote.id, { ...remote });
    }
  }

  return Array.from(mergedMap.values());
}

function resolveConflict<T extends Mergeable>(
  local: T,
  remote: T,
  mergeExtras?: (local: T, remote: T, winner: T) => T
): T {
  const localDeleted = !!local.deletedAt;
  const remoteDeleted = !!remote.deletedAt;

  let base: T;

  if (localDeleted || remoteDeleted) {
    if (localDeleted && remoteDeleted) {
      const winner = local.deletedAt! >= remote.deletedAt! ? local : remote;
      base = {
        ...winner,
        updatedAt: Math.max(local.updatedAt, remote.updatedAt),
      };
    } else {
      const deletedItem = localDeleted ? local : remote;
      const activeItem = localDeleted ? remote : local;

      if (activeItem.updatedAt > deletedItem.deletedAt!) {
        base = {
          ...activeItem,
          deletedAt: null,
        };
      } else {
        base = {
          ...deletedItem,
          updatedAt: Math.max(local.updatedAt, remote.updatedAt),
        };
      }
    }
  } else {
    const winner = local.updatedAt >= remote.updatedAt ? local : remote;
    base = {
      ...winner,
      updatedAt: Math.max(local.updatedAt, remote.updatedAt),
    };
  }

  return mergeExtras ? mergeExtras(local, remote, base) : base;
}

/**
 * Shared LWW resolver for optional YYYY-MM-DD fields:
 * `undefined` means that copy did not know about the field; `null` is an explicit clear.
 * Non-eligible tasks drop a stored value (preserving `undefined` if all copies omitted it).
 */
function pickOptionalDateField(
  eligible: boolean,
  left: string | null | undefined,
  right: string | null | undefined,
  winnerVal: string | null | undefined,
  localUpdatedAt: number,
  remoteUpdatedAt: number
): string | null | undefined {
  if (!eligible) {
    if (left == null && right == null && winnerVal == null) {
      return undefined;
    }
    return null;
  }
  const leftKnown = left !== undefined;
  const rightKnown = right !== undefined;
  if (!leftKnown && !rightKnown) return undefined;
  if (leftKnown && !rightKnown) return left;
  if (!leftKnown && rightKnown) return right;
  if (left === right) return left;
  return localUpdatedAt >= remoteUpdatedAt ? left : right;
}

/**
 * A missing `firstOpenDate` means that copy did not know about the field.
 * An explicit null is a clear. Two known values follow `updatedAt` (local wins a tie).
 * Non-approximate tasks drop a stored date.
 */
function pickFirstOpenDate(local: Task, remote: Task, winner: Task): string | null | undefined {
  return pickOptionalDateField(
    winner.recurrence?.type === 'after_completion',
    local.firstOpenDate,
    remote.firstOpenDate,
    winner.firstOpenDate,
    local.updatedAt,
    remote.updatedAt
  );
}

/**
 * A missing `someday` means that copy did not know about the field (e.g. an older client stripped it).
 * An explicit `false` is a clear (e.g. promoted from Someday to Soon).
 * Two known values follow `updatedAt` (local wins a tie).
 * Dated, recurring, or deleted tasks drop `someday`.
 */
function pickSomeday(local: Task, remote: Task, winner: Task): boolean | undefined {
  if (winner.deletedAt || winner.dueAt || winner.recurrence) {
    return undefined;
  }
  const left = local.someday;
  const right = remote.someday;
  const leftKnown = left !== undefined;
  const rightKnown = right !== undefined;
  if (!leftKnown && !rightKnown) return undefined;
  if (leftKnown && !rightKnown) return left;
  if (!leftKnown && rightKnown) return right;
  if (left === right) return left;
  return local.updatedAt >= remote.updatedAt ? left : right;
}

export function mergeTasks(
  localTasks: Task[],
  remoteTasks: Task[],
  options?: MergePruneOptions
): Task[] {
  return mergeEntities(
    localTasks,
    remoteTasks,
    (local, remote, winner) => {
      if (winner.deletedAt) {
        return {
          id: winner.id,
          title: '',
          completionHistory: [],
          createdAt: winner.createdAt,
          updatedAt: winner.updatedAt,
          deletedAt: winner.deletedAt,
        };
      }

      const allRemoved = capTail(
        Array.from(
          new Set([...(local.removedCompletions || []), ...(remote.removedCompletions || [])])
        ).sort((a, b) => a - b)
      );
      const removedSet = new Set(allRemoved);

      const allCompletions = capTail(
        Array.from(new Set([...(local.completionHistory || []), ...(remote.completionHistory || [])]))
          .filter((ts) => !removedSet.has(ts))
          .sort((a, b) => a - b)
      );

      const localSkippedSet = new Set(local.skippedDates || []);
      const remoteSkippedSet = new Set(remote.skippedDates || []);
      const localRemovedSkippedSet = new Set(local.removedSkippedDates || []);
      const remoteRemovedSkippedSet = new Set(remote.removedSkippedDates || []);
      const allSkipDateKeys = Array.from(
        new Set([
          ...localSkippedSet,
          ...remoteSkippedSet,
          ...localRemovedSkippedSet,
          ...remoteRemovedSkippedSet,
        ])
      ).sort();

      const skippedList: string[] = [];
      const removedSkippedList: string[] = [];
      const mergedSkippedUpdatedAtEntries: [string, number][] = [];

      for (const d of allSkipDateKeys) {
        const lTs = local.skippedDateUpdatedAt?.[d] ?? 0;
        const rTs = remote.skippedDateUpdatedAt?.[d] ?? 0;
        const maxTs = Math.max(lTs, rTs);
        let isSkipped: boolean;

        if (lTs > rTs) {
          isSkipped = localSkippedSet.has(d);
        } else if (rTs > lTs) {
          isSkipped = remoteSkippedSet.has(d);
        } else {
          // Equal or absent per-date timestamps (legacy data): tombstones win.
          const isRemoved = localRemovedSkippedSet.has(d) || remoteRemovedSkippedSet.has(d);
          isSkipped = !isRemoved && (localSkippedSet.has(d) || remoteSkippedSet.has(d));
        }

        if (isSkipped) {
          skippedList.push(d);
        } else if (localRemovedSkippedSet.has(d) || remoteRemovedSkippedSet.has(d)) {
          removedSkippedList.push(d);
        }
        if (maxTs > 0) {
          mergedSkippedUpdatedAtEntries.push([d, maxTs]);
        }
      }

      const allSkipped = capTail(skippedList);
      const allRemovedSkipped = capTail(removedSkippedList);
      const cappedSkippedUpdatedAt = capTail(mergedSkippedUpdatedAtEntries);

      const lSchedTs = local.scheduleUpdatedAt ?? 0;
      const rSchedTs = remote.scheduleUpdatedAt ?? 0;
      const scheduleWinner =
        lSchedTs > rSchedTs ? local : rSchedTs > lSchedTs ? remote : winner;
      const mergedScheduleUpdatedAt = Math.max(lSchedTs, rSchedTs);

      const isWindow = isWindowPeriodic(scheduleWinner);
      const isFixed = !isWindow && !!scheduleWinner.recurrence;
      const firstOpenDate = pickFirstOpenDate(local, remote, scheduleWinner);
      const snoozedUntil = pickOptionalDateField(
        !winner.deletedAt && Boolean(scheduleWinner.recurrence),
        local.snoozedUntil,
        remote.snoozedUntil,
        winner.snoozedUntil,
        local.updatedAt,
        remote.updatedAt
      );
      const snoozedFrom = pickOptionalDateField(
        !winner.deletedAt && isFixedRecurring(scheduleWinner),
        local.snoozedFrom,
        remote.snoozedFrom,
        winner.snoozedFrom,
        local.updatedAt,
        remote.updatedAt
      );
      const someday = pickSomeday(local, remote, scheduleWinner);

      const mergedSkippedSet = new Set(allSkipped);
      const mergedSkippedUpdatedAtMap = new Map(cappedSkippedUpdatedAt);

      const mergedRescheduledEntries: [string, string][] = [];
      const mergedRescheduledUpdatedAtEntries: [string, number][] = [];
      if (isFixed) {
        const allRescheduledKeys = Array.from(
          new Set([
            ...Object.keys(local.rescheduledDates || {}),
            ...Object.keys(remote.rescheduledDates || {}),
            ...Object.keys(local.rescheduledDatesUpdatedAt || {}),
            ...Object.keys(remote.rescheduledDatesUpdatedAt || {}),
          ])
        ).sort();

        const candidatesByTarget = new Map<
          string,
          { orig: string; target: string; ts: number; fromWinner: boolean }
        >();

        for (const orig of allRescheduledKeys) {
          const rawL = local.rescheduledDates?.[orig];
          const rawR = remote.rescheduledDates?.[orig];
          const lVal = typeof rawL === 'string' && rawL !== orig ? rawL : undefined;
          const rVal = typeof rawR === 'string' && rawR !== orig ? rawR : undefined;
          const lHasTs = local.rescheduledDatesUpdatedAt?.[orig] !== undefined;
          const rHasTs = remote.rescheduledDatesUpdatedAt?.[orig] !== undefined;
          const lTs = local.rescheduledDatesUpdatedAt?.[orig] ?? 0;
          const rTs = remote.rescheduledDatesUpdatedAt?.[orig] ?? 0;
          const maxTs = Math.max(lTs, rTs);

          let chosenTarget: string | undefined;
          if (!lHasTs && !rHasTs) {
            const rawW = winner.rescheduledDates?.[orig];
            chosenTarget = typeof rawW === 'string' && rawW !== orig ? rawW : undefined;
          } else if (lTs > rTs) {
            chosenTarget = lVal;
          } else if (rTs > lTs) {
            chosenTarget = rVal;
          } else if (lVal !== undefined && rVal !== undefined) {
            chosenTarget = local.updatedAt >= remote.updatedAt ? lVal : rVal;
          } else {
            chosenTarget = lVal ?? rVal;
          }

          if (chosenTarget !== undefined && mergedSkippedSet.has(orig)) {
            const skipTs = mergedSkippedUpdatedAtMap.get(orig) ?? 0;
            if (maxTs === 0 || skipTs >= maxTs) {
              chosenTarget = undefined;
            }
          }

          if (maxTs > 0 && (chosenTarget !== undefined || lHasTs || rHasTs)) {
            mergedRescheduledUpdatedAtEntries.push([orig, maxTs]);
          }

          if (chosenTarget !== undefined) {
            const fromWinner = chosenTarget === winner.rescheduledDates?.[orig];
            const prev = candidatesByTarget.get(chosenTarget);
            if (
              !prev ||
              maxTs > prev.ts ||
              (maxTs === prev.ts && fromWinner && !prev.fromWinner) ||
              (maxTs === prev.ts && fromWinner === prev.fromWinner && orig > prev.orig)
            ) {
              candidatesByTarget.set(chosenTarget, {
                orig,
                target: chosenTarget,
                ts: maxTs,
                fromWinner,
              });
            }
          }
        }

        for (const c of candidatesByTarget.values()) {
          mergedRescheduledEntries.push([c.orig, c.target]);
        }
        mergedRescheduledEntries.sort(([a], [b]) => a.localeCompare(b));
      }
      const cappedRescheduledDates = capTail(mergedRescheduledEntries);
      const cappedRescheduledUpdatedAt = capTail(mergedRescheduledUpdatedAtEntries);

      const mergedSortOrderEntries: [string, number][] = [];
      const mergedSortOrderUpdatedAtEntries: [string, number][] = [];
      if (isFixed) {
        const allSortOrderKeys = Array.from(
          new Set([
            ...Object.keys(local.sortOrderByDate || {}),
            ...Object.keys(remote.sortOrderByDate || {}),
            ...Object.keys(local.sortOrderByDateUpdatedAt || {}),
            ...Object.keys(remote.sortOrderByDateUpdatedAt || {}),
          ])
        ).sort();

        for (const d of allSortOrderKeys) {
          const rawL = local.sortOrderByDate?.[d];
          const rawR = remote.sortOrderByDate?.[d];
          const lVal = typeof rawL === 'number' && Number.isFinite(rawL) ? rawL : undefined;
          const rVal = typeof rawR === 'number' && Number.isFinite(rawR) ? rawR : undefined;
          const lHasTombstone = local.sortOrderByDateUpdatedAt?.[d] !== undefined;
          const rHasTombstone = remote.sortOrderByDateUpdatedAt?.[d] !== undefined;
          const lTs = local.sortOrderByDateUpdatedAt?.[d] ?? (lVal !== undefined ? local.updatedAt : 0);
          const rTs = remote.sortOrderByDateUpdatedAt?.[d] ?? (rVal !== undefined ? remote.updatedAt : 0);
          const maxTs = Math.max(lTs, rTs);

          let chosenVal: number | undefined;
          if (lTs > rTs) {
            chosenVal = lVal;
          } else if (rTs > lTs) {
            chosenVal = rVal;
          } else if (lVal !== undefined && rVal !== undefined) {
            chosenVal = local.updatedAt >= remote.updatedAt ? lVal : rVal;
          } else {
            chosenVal = lVal ?? rVal;
          }

          if (chosenVal !== undefined) {
            mergedSortOrderEntries.push([d, chosenVal]);
          }
          if (maxTs > 0 && (chosenVal !== undefined || lHasTombstone || rHasTombstone)) {
            mergedSortOrderUpdatedAtEntries.push([d, maxTs]);
          }
        }
      }
      const cappedSortOrderByDate = capTail(mergedSortOrderEntries);
      const cappedSortOrderUpdatedAt = capTail(mergedSortOrderUpdatedAtEntries);

      const mergedDueAt = isWindow
        ? null
        : scheduleWinner !== winner
          ? scheduleWinner.dueAt
          : winner.dueAt;

      const merged: Task = {
        ...winner,
        recurrence: scheduleWinner.recurrence,
        dueAt: mergedDueAt,
        startDate: isFixed
          ? scheduleWinner.startDate || local.startDate || remote.startDate || null
          : null,
        ...(firstOpenDate !== undefined ? { firstOpenDate } : {}),
        ...(snoozedUntil !== undefined ? { snoozedUntil } : {}),
        ...(snoozedFrom !== undefined ? { snoozedFrom } : {}),
        ...(someday !== undefined ? { someday } : {}),
        completionHistory: allCompletions,
        ...(allRemoved.length > 0 ? { removedCompletions: allRemoved } : { removedCompletions: undefined }),
        skippedDates: allSkipped,
        ...(isWindow || allRemovedSkipped.length === 0
          ? { removedSkippedDates: undefined }
          : { removedSkippedDates: allRemovedSkipped }),
        ...(isWindow || cappedSkippedUpdatedAt.length === 0
          ? { skippedDateUpdatedAt: undefined }
          : { skippedDateUpdatedAt: Object.fromEntries(cappedSkippedUpdatedAt) }),
        ...(isFixed && cappedRescheduledDates.length > 0
          ? { rescheduledDates: Object.fromEntries(cappedRescheduledDates) }
          : { rescheduledDates: undefined }),
        ...(isFixed && cappedRescheduledUpdatedAt.length > 0
          ? { rescheduledDatesUpdatedAt: Object.fromEntries(cappedRescheduledUpdatedAt) }
          : { rescheduledDatesUpdatedAt: undefined }),
        ...(isFixed && scheduleWinner.scheduleHistory && scheduleWinner.scheduleHistory.length > 0
          ? { scheduleHistory: scheduleWinner.scheduleHistory }
          : { scheduleHistory: undefined }),
        ...(mergedScheduleUpdatedAt > 0
          ? { scheduleUpdatedAt: mergedScheduleUpdatedAt }
          : { scheduleUpdatedAt: undefined }),
        ...(isFixed && cappedSortOrderByDate.length > 0
          ? { sortOrderByDate: Object.fromEntries(cappedSortOrderByDate) }
          : { sortOrderByDate: undefined }),
        ...(isFixed && cappedSortOrderUpdatedAt.length > 0
          ? { sortOrderByDateUpdatedAt: Object.fromEntries(cappedSortOrderUpdatedAt) }
          : { sortOrderByDateUpdatedAt: undefined }),
      };
      if (firstOpenDate === undefined) delete merged.firstOpenDate;
      if (snoozedUntil === undefined) delete merged.snoozedUntil;
      if (snoozedFrom === undefined) delete merged.snoozedFrom;
      if (someday === undefined) delete merged.someday;
      if (mergedScheduleUpdatedAt === 0) delete merged.scheduleUpdatedAt;
      return merged;
    },
    options
  );
}
