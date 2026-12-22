import type { Task } from '../types/task';
import { isFixedRecurring } from '../domain/taskPredicates';
import { getEffectiveSortOrderForDate } from '../domain/fixedRecurrence';
import { recordDiagEvent } from '../domain/diagnostics';
import { db } from './schema';
import { capDateTimestamps, capSortOrderByDate } from './dbHelpers';

function latestDateKey(map: Record<string, number> | undefined): string | null {
  if (!map) return null;
  let latest: string | null = null;
  for (const key of Object.keys(map)) {
    if (latest === null || key > latest) {
      latest = key;
    }
  }
  return latest;
}

export function applyTaskSortOrder(
  task: Task,
  nextOrder: number,
  dateStr: string | undefined,
  now: number,
  pinOnly = false
): Task {
  if (!dateStr || !isFixedRecurring(task)) {
    return {
      ...task,
      sortOrder: nextOrder,
      updatedAt: now,
    };
  }
  const prevLatest = latestDateKey(task.sortOrderByDate);
  const nextByDate = capSortOrderByDate({
    ...(task.sortOrderByDate ?? {}),
    [dateStr]: nextOrder,
  });
  const nextByDateUpdatedAt = capDateTimestamps({
    ...(task.sortOrderByDateUpdatedAt ?? {}),
    [dateStr]: now,
  });
  const updateSeriesDefault = !pinOnly && (!prevLatest || dateStr >= prevLatest);

  return {
    ...task,
    sortOrder: updateSeriesDefault ? nextOrder : task.sortOrder,
    ...(nextByDate ? { sortOrderByDate: nextByDate } : { sortOrderByDate: undefined }),
    ...(nextByDateUpdatedAt
      ? { sortOrderByDateUpdatedAt: nextByDateUpdatedAt }
      : { sortOrderByDateUpdatedAt: undefined }),
    updatedAt: now,
  };
}

/**
 * Find a single moved task in `orderedIds` when all other ordered tasks remain strictly increasing,
 * at most one unordered (`null`) task remains at the tail, and the moved task does not already
 * satisfy strict neighbor bounds. Returns `null` if a full rebalance is needed.
 */
export function findMidpointReorderUpdate(
  existing: (Task | undefined)[],
  orderedIds: string[],
  dateStr?: string,
): { task: Task; nextOrder: number } | null {
  if (orderedIds.length < 2 || existing.some((t) => !t)) return null;
  const tasks = existing as Task[];
  const orderOf = (t: Task) => getEffectiveSortOrderForDate(t, dateStr);

  for (let candidateIdx = 0; candidateIdx < tasks.length; candidateIdx++) {
    let prevOrder = -Infinity;
    let seenNull = false;
    let nullCount = 0;
    let validRest = true;
    for (let j = 0; j < tasks.length; j++) {
      if (j === candidateIdx) continue;
      const ord = orderOf(tasks[j]);
      if (ord == null) {
        seenNull = true;
        nullCount += 1;
        if (nullCount > 1) {
          validRest = false;
          break;
        }
        continue;
      }
      if (seenNull || ord <= prevOrder) {
        validRest = false;
        break;
      }
      prevOrder = ord;
    }
    if (!validRest) continue;

    // Candidate must be placed into an ordered position (not after an unordered tail)
    let hasNullBefore = false;
    for (let j = 0; j < candidateIdx; j++) {
      if (orderOf(tasks[j]) == null) {
        hasNullBefore = true;
        break;
      }
    }
    if (hasNullBefore) continue;

    const leftOrder = candidateIdx > 0 ? orderOf(tasks[candidateIdx - 1]) ?? null : null;
    let rightOrder: number | null = null;
    for (let j = candidateIdx + 1; j < tasks.length; j++) {
      const ord = orderOf(tasks[j]);
      if (ord != null) {
        rightOrder = ord;
        break;
      }
    }

    const moved = tasks[candidateIdx];
    const movedOrder = orderOf(moved);
    if (
      movedOrder != null &&
      (leftOrder == null || movedOrder > leftOrder) &&
      (rightOrder == null || movedOrder < rightOrder)
    ) {
      continue;
    }

    let nextOrder: number | null = null;
    if (leftOrder != null && rightOrder != null) {
      if (rightOrder - leftOrder >= 2) {
        nextOrder = Math.floor((leftOrder + rightOrder) / 2);
      }
    } else if (leftOrder == null && rightOrder != null) {
      nextOrder = rightOrder - 1000;
    } else if (leftOrder != null && rightOrder == null) {
      nextOrder = leftOrder + 1000;
    }

    if (nextOrder != null) {
      if (movedOrder === nextOrder) return null;
      return { task: moved, nextOrder };
    }
  }
  return null;
}

/**
 * Persist a manual task ordering (e.g. after long-press drag-and-drop).
 * Uses midpoint single-task updates when possible and falls back to spaced rebalancing when gaps narrow.
 * When `dateStr` is provided, fixed-interval recurring tasks record per-date overrides in `sortOrderByDate`
 * and carry forward to series-wide `sortOrder` unless a later date override already exists.
 */
export async function reorderTasks(orderedIds: string[], dateStr?: string): Promise<void> {
  if (orderedIds.length === 0) return;
  const now = Date.now();
  const orderOf = (t: Task) => getEffectiveSortOrderForDate(t, dateStr);
  const needsDatePin = (t: Task, ord: number) =>
    Boolean(dateStr && isFixedRecurring(t) && t.sortOrderByDate?.[dateStr] !== ord);

  const updatedCount = await db.transaction('rw', db.tasks, async () => {
    const existing = await db.tasks.bulkGet(orderedIds);
    const alreadyStrictlyIncreasing =
      existing.length > 0 &&
      existing.every((t, idx) => {
        if (!t) return false;
        const ord = orderOf(t);
        if (ord == null || needsDatePin(t, ord)) return false;
        return idx === 0 || ord > orderOf(existing[idx - 1]!)!;
      });
    if (alreadyStrictlyIncreasing) {
      return 0;
    }

    const single = findMidpointReorderUpdate(existing, orderedIds, dateStr);
    if (single) {
      const updates: Task[] = [applyTaskSortOrder(single.task, single.nextOrder, dateStr, now, false)];
      if (dateStr) {
        for (const t of existing) {
          if (!t || t.id === single.task.id) continue;
          const eff = orderOf(t);
          if (eff != null && needsDatePin(t, eff)) {
            updates.push(applyTaskSortOrder(t, eff, dateStr, now, true));
          }
        }
      }
      if (updates.length === 1) {
        await db.tasks.put(updates[0]);
      } else {
        await db.tasks.bulkPut(updates);
      }
      return updates.length;
    }

    const updates: Task[] = [];
    for (let i = 0; i < orderedIds.length; i++) {
      const task = existing[i];
      if (!task) continue;
      const nextOrder = (i + 1) * 1000;
      const eff = orderOf(task);
      if (eff !== nextOrder || needsDatePin(task, nextOrder)) {
        updates.push(applyTaskSortOrder(task, nextOrder, dateStr, now, false));
      }
    }
    if (updates.length > 0) {
      await db.tasks.bulkPut(updates);
    }
    return updates.length;
  });
  recordDiagEvent(
    'reorder',
    `ids=${orderedIds.join(',')}${dateStr ? ` date=${dateStr}` : ''} updated=${updatedCount}`
  );
}
