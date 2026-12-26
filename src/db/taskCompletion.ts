import type { Task } from '../types/task';
import {
  completionTimestampForDate,
  formatDate,
  getDayBoundsMs,
  getDueDatePart,
} from '../domain/dateUtils';
import {
  isCompletedOnDate,
  isFixedRecurring,
  isWindowPeriodic,
} from '../domain/taskPredicates';
import { findRescheduledOrigin, getRecurrenceAnchor, getSkipOccurrenceDate } from '../domain/fixedRecurrence';
import { recordDiagEvent } from '../domain/diagnostics';
import { db } from './schema';
import {
  buildCompletionHistoryUpdate,
  capDateTimestamps,
  mergeRemovedSkipped,
  mergeRemovedTimestamps,
  recordSkippedDateUpdates,
  removeFromSkippedTombstones,
  resolveNonTombstonedTimestamp,
} from './dbHelpers';

/**
 * Complete a task.
 * - Window periodic: logs completion in completionHistory while keeping dueAt and completedAt null.
 * - Fixed recurring: marks the occurrence date completed in completionHistory and clears stored legacy subtask checks.
 * - One-off: sets completedAt; if undated, sets dueAt to the completion date so it converts into a completed calendar task.
 */
export async function completeTask(id: string, dateStr?: string): Promise<Task | null> {
  return db.transaction('rw', db.tasks, async () => {
    const task = await db.tasks.get(id);
    if (!task) {
      recordDiagEvent('complete_missing', `id=${id} date=${dateStr ?? ''}`);
      return null;
    }

    const now = Date.now();
    let updated: Task;

    if (isWindowPeriodic(task) && task.recurrence) {
      const todayStr = formatDate(new Date(now));
      const targetDateStr = dateStr || todayStr;
      const ts = completionTimestampForDate(targetDateStr, now);
      const alreadyDone = isCompletedOnDate(task, targetDateStr);
      const historyUpdate = buildCompletionHistoryUpdate(task, ts, targetDateStr, alreadyDone);

      updated = {
        ...task,
        startDate: null,
        dueAt: null,
        completedAt: null,
        ...(task.snoozedUntil != null && targetDateStr >= todayStr ? { snoozedUntil: null } : {}),
        ...historyUpdate,
        updatedAt: now,
      };
      recordDiagEvent(
        'complete_window',
        `id=${id} title=${task.title.slice(0, 30)} target=${targetDateStr} already=${alreadyDone} hist=${historyUpdate.completionHistory.length}`
      );
    } else if (isFixedRecurring(task) && task.recurrence) {
      const targetDateStr =
        dateStr || (task.dueAt ? getDueDatePart(task.dueAt) : formatDate(new Date(now)));
      const ts = completionTimestampForDate(targetDateStr, now);
      const alreadyDone = isCompletedOnDate(task, targetDateStr);
      const historyUpdate = buildCompletionHistoryUpdate(task, ts, targetDateStr, alreadyDone);

      const snoozeFrom = task.snoozedFrom ?? null;
      const snoozeUntil = task.snoozedUntil ?? null;
      const clearsSnooze = Boolean(
        snoozeUntil &&
          targetDateStr < snoozeUntil &&
          (!snoozeFrom || targetDateStr >= snoozeFrom)
      );

      // If this date was previously marked skipped, completing it removes it from skippedDates
      const hadSkipped = (task.skippedDates || []).includes(targetDateStr);
      const skipped = (task.skippedDates || []).filter((d) => d !== targetDateStr);
      const removedSkippedDates = hadSkipped
        ? mergeRemovedSkipped(task.removedSkippedDates, [targetDateStr])
        : task.removedSkippedDates;
      const skippedDateUpdatedAt = hadSkipped
        ? recordSkippedDateUpdates(task.skippedDateUpdatedAt, [targetDateStr], now)
        : task.skippedDateUpdatedAt;
      const startDate = task.startDate || getRecurrenceAnchor(task);

      updated = {
        ...task,
        startDate,
        dueAt: task.dueAt ? getDueDatePart(task.dueAt) : targetDateStr,
        completedAt: null,
        ...(clearsSnooze && task.snoozedUntil != null ? { snoozedUntil: null } : {}),
        ...(clearsSnooze && task.snoozedFrom != null ? { snoozedFrom: null } : {}),
        ...historyUpdate,
        skippedDates: skipped,
        ...(removedSkippedDates && removedSkippedDates.length > 0
          ? { removedSkippedDates }
          : { removedSkippedDates: undefined }),
        ...(skippedDateUpdatedAt && Object.keys(skippedDateUpdatedAt).length > 0
          ? { skippedDateUpdatedAt }
          : { skippedDateUpdatedAt: undefined }),
        updatedAt: now,
        // Clear stored legacy subtask checks so the next occurrence starts unchecked.
        ...(task.subtasks && task.subtasks.length > 0
          ? { subtasks: task.subtasks.map((s) => ({ ...s, completed: false })) }
          : {}),
      };
      recordDiagEvent(
        'complete_recurring',
        `id=${id} title=${task.title.slice(0, 30)} target=${targetDateStr} already=${alreadyDone} hist=${historyUpdate.completionHistory.length}`
      );
    } else {
      const targetDateStr =
        dateStr || (task.dueAt ? getDueDatePart(task.dueAt) : formatDate(new Date(now)));
      const todayStr = formatDate(new Date(now));
      const safeNow = resolveNonTombstonedTimestamp(now, task.removedCompletions, todayStr);
      const prevHistory = task.completionHistory || [];
      const additions: number[] = [];
      if (dateStr) {
        const compTs = completionTimestampForDate(dateStr, safeNow);
        if (compTs !== safeNow && !isCompletedOnDate(task, dateStr)) {
          additions.push(resolveNonTombstonedTimestamp(compTs, task.removedCompletions, dateStr));
        }
      }
      if (!prevHistory.includes(safeNow)) {
        additions.push(safeNow);
      }
      const history =
        additions.length > 0 ? [...prevHistory, ...additions].sort((a, b) => a - b) : prevHistory;
      const addedSet = new Set(additions);
      const remainingRemoved = (task.removedCompletions || []).filter((r) => !addedSet.has(r));

      updated = {
        ...task,
        dueAt: task.dueAt ? getDueDatePart(task.dueAt) : targetDateStr,
        completedAt: safeNow,
        completionHistory: history,
        ...(remainingRemoved.length > 0
          ? { removedCompletions: remainingRemoved }
          : { removedCompletions: undefined }),
        updatedAt: now,
      };
      delete updated.someday;
      recordDiagEvent(
        'complete_oneoff',
        `id=${id} title=${task.title.slice(0, 30)} due=${updated.dueAt ?? ''}`
      );
    }

    await db.tasks.put(updated);
    return updated;
  });
}

/**
 * Skip a specific scheduled occurrence of a recurring task on `dateStr` (YYYY-MM-DD).
 * Records `dateStr` in `skippedDates` so that date is suppressed without removing earlier or
 * later occurrences. Does not advance the series due date when a future occurrence is skipped.
 */
export async function skipTaskOccurrence(id: string, dateStr: string): Promise<Task | null> {
  return db.transaction('rw', db.tasks, async () => {
    const task = await db.tasks.get(id);
    if (!task) {
      recordDiagEvent('skip_missing', `id=${id} date=${dateStr}`);
      return null;
    }
    if (!isFixedRecurring(task)) {
      return null;
    }

    const now = Date.now();
    const origDate = findRescheduledOrigin(task, dateStr);
    const skipKey = origDate ?? dateStr;

    let nextRescheduled = task.rescheduledDates ? { ...task.rescheduledDates } : undefined;
    let nextRescheduledDatesUpdatedAt = task.rescheduledDatesUpdatedAt;
    if (origDate && nextRescheduled) {
      delete nextRescheduled[origDate];
      if (Object.keys(nextRescheduled).length === 0) {
        nextRescheduled = undefined;
      }
      nextRescheduledDatesUpdatedAt = capDateTimestamps({
        ...(task.rescheduledDatesUpdatedAt || {}),
        [origDate]: Math.max(now, (task.rescheduledDatesUpdatedAt?.[origDate] ?? 0) + 1),
      });
    }

    const existingSkipped = task.skippedDates || [];
    const updatedSkipped = existingSkipped.includes(skipKey)
      ? existingSkipped
      : [...existingSkipped, skipKey];
    const updatedRemovedSkipped = removeFromSkippedTombstones(task.removedSkippedDates, [skipKey]);
    const skippedDateUpdatedAt = recordSkippedDateUpdates(
      task.skippedDateUpdatedAt,
      [skipKey],
      now
    );

    let updatedDueAt = task.dueAt ? getDueDatePart(task.dueAt) : task.dueAt;
    const masterDueDate = task.dueAt ? getDueDatePart(task.dueAt) : null;

    // Only advance task.dueAt if the date being skipped was the master task's current dueAt (or earlier)
    if (masterDueDate && dateStr <= masterDueDate) {
      const nextOccurrence = getSkipOccurrenceDate(
        { ...task, skippedDates: updatedSkipped, rescheduledDates: nextRescheduled },
        dateStr
      );
      if (nextOccurrence) {
        updatedDueAt = nextOccurrence;
      }
    }

    const startDate = task.startDate || getRecurrenceAnchor(task);

    const updated: Task = {
      ...task,
      startDate,
      dueAt: updatedDueAt,
      skippedDates: updatedSkipped,
      ...(updatedRemovedSkipped && updatedRemovedSkipped.length > 0
        ? { removedSkippedDates: updatedRemovedSkipped }
        : { removedSkippedDates: undefined }),
      ...(skippedDateUpdatedAt && Object.keys(skippedDateUpdatedAt).length > 0
        ? { skippedDateUpdatedAt }
        : { skippedDateUpdatedAt: undefined }),
      ...(nextRescheduled ? { rescheduledDates: nextRescheduled } : { rescheduledDates: undefined }),
      ...(nextRescheduledDatesUpdatedAt && Object.keys(nextRescheduledDatesUpdatedAt).length > 0
        ? { rescheduledDatesUpdatedAt: nextRescheduledDatesUpdatedAt }
        : { rescheduledDatesUpdatedAt: undefined }),
      updatedAt: now,
    };

    recordDiagEvent(
      'skip_occurrence',
      `id=${id} title=${task.title.slice(0, 30)} skipped=${skipKey} dueAt=${updated.dueAt ?? ''}`
    );

    await db.tasks.put(updated);
    return updated;
  });
}

/**
 * Unskip a previously skipped occurrence of a fixed-interval recurring task,
 * recording a removal tombstone and pulling `dueAt` back if earlier than current `dueAt`.
 */
export async function unskipTaskOccurrence(id: string, dateStr: string): Promise<Task | null> {
  return db.transaction('rw', db.tasks, async () => {
    const task = await db.tasks.get(id);
    if (!task || !isFixedRecurring(task)) {
      return null;
    }
    const existingSkipped = task.skippedDates || [];
    if (!existingSkipped.includes(dateStr)) {
      return task;
    }

    const now = Date.now();
    const updatedSkipped = existingSkipped.filter((d) => d !== dateStr);
    const updatedRemovedSkipped = mergeRemovedSkipped(task.removedSkippedDates, [dateStr]);
    const skippedDateUpdatedAt = recordSkippedDateUpdates(
      task.skippedDateUpdatedAt,
      [dateStr],
      now
    );

    let updatedDueAt = task.dueAt ? getDueDatePart(task.dueAt) : task.dueAt;
    if (task.dueAt) {
      const masterDate = getDueDatePart(task.dueAt);
      if (dateStr < masterDate && !isCompletedOnDate(task, dateStr)) {
        updatedDueAt = dateStr;
      }
    }

    const updated: Task = {
      ...task,
      dueAt: updatedDueAt,
      ...(updatedSkipped.length > 0
        ? { skippedDates: updatedSkipped }
        : { skippedDates: undefined }),
      ...(updatedRemovedSkipped && updatedRemovedSkipped.length > 0
        ? { removedSkippedDates: updatedRemovedSkipped }
        : { removedSkippedDates: undefined }),
      ...(skippedDateUpdatedAt && Object.keys(skippedDateUpdatedAt).length > 0
        ? { skippedDateUpdatedAt }
        : { skippedDateUpdatedAt: undefined }),
      updatedAt: now,
    };

    recordDiagEvent(
      'unskip_occurrence',
      `id=${id} title=${task.title.slice(0, 30)} unskipped=${dateStr} dueAt=${updated.dueAt ?? ''}`
    );

    await db.tasks.put(updated);
    return updated;
  });
}

export async function undoCompleteSoonTask(
  id: string,
  options?: { restoreSomeday?: boolean }
): Promise<Task | null> {
  return db.transaction('rw', db.tasks, async () => {
    const task = await db.tasks.get(id);
    if (!task) return null;

    const now = Date.now();
    const compDate = task.completedAt ? formatDate(new Date(task.completedAt)) : null;
    const prevHistory = task.completionHistory || [];
    const removed: number[] = [];
    const history = prevHistory.filter((ts) => {
      const match =
        ts === task.completedAt || (compDate != null && formatDate(new Date(ts)) === compDate);
      if (match) removed.push(ts);
      return !match;
    });
    const removedCompletions = mergeRemovedTimestamps(task.removedCompletions, removed);

    const updated: Task = {
      ...task,
      dueAt: null,
      ...(options?.restoreSomeday ? { someday: true } : {}),
      completedAt: null,
      completionHistory: history,
      ...(removedCompletions ? { removedCompletions } : { removedCompletions: undefined }),
      updatedAt: now,
    };
    if (!options?.restoreSomeday) {
      delete updated.someday;
    }
    await db.tasks.put(updated);
    return updated;
  });
}

export async function uncompleteTask(id: string, dateStr?: string): Promise<Task | null> {
  return db.transaction('rw', db.tasks, async () => {
    const task = await db.tasks.get(id);
    if (!task) return null;

    const now = Date.now();
    let history = task.completionHistory || [];
    const removed: number[] = [];
    let targetDateStr: string | undefined = dateStr;

    if (!isWindowPeriodic(task) && !isFixedRecurring(task)) {
      removed.push(...history);
      history = [];
    } else {
      if (isWindowPeriodic(task)) {
        targetDateStr = dateStr || formatDate(new Date(now));
      } else if (isFixedRecurring(task) && task.recurrence) {
        targetDateStr =
          dateStr || (task.dueAt ? getDueDatePart(task.dueAt) : formatDate(new Date(now)));
      }

      if (targetDateStr) {
        const [dayStartMs, dayEndMs] = getDayBoundsMs(targetDateStr);
        history = history.filter((ts) => {
          if (ts >= dayStartMs && ts < dayEndMs) {
            removed.push(ts);
            return false;
          }
          return true;
        });
      }
    }

    const removedCompletions = mergeRemovedTimestamps(task.removedCompletions, removed);

    const updated: Task = {
      ...task,
      completedAt: null,
      completionHistory: history,
      ...(removedCompletions ? { removedCompletions } : { removedCompletions: undefined }),
      updatedAt: now,
    };
    recordDiagEvent(
      'uncomplete',
      `id=${id} title=${task.title.slice(0, 30)} date=${dateStr ?? ''}`
    );
    await db.tasks.put(updated);
    return updated;
  });
}

export async function logTaskCompletion(id: string, dateStr: string): Promise<Task | null> {
  return db.transaction('rw', db.tasks, async () => {
    const task = await db.tasks.get(id);
    if (!task) return null;

    const now = Date.now();
    const ts = completionTimestampForDate(dateStr, now);
    const alreadyDone = isCompletedOnDate(task, dateStr);
    const historyUpdate = buildCompletionHistoryUpdate(task, ts, dateStr, alreadyDone);

    const todayStr = formatDate(new Date(now));
    const updated: Task = {
      ...task,
      ...(isWindowPeriodic(task) ? { dueAt: null, startDate: null } : {}),
      ...(isWindowPeriodic(task) && task.snoozedUntil != null && dateStr >= todayStr
        ? { snoozedUntil: null }
        : {}),
      ...historyUpdate,
      updatedAt: now,
    };
    await db.tasks.put(updated);
    return updated;
  });
}

export async function removeTaskCompletion(id: string, timestamp: number): Promise<Task | null> {
  return db.transaction('rw', db.tasks, async () => {
    const task = await db.tasks.get(id);
    if (!task) return null;

    const now = Date.now();
    const history = (task.completionHistory || []).filter((ts) => ts !== timestamp);
    const removedCompletions = mergeRemovedTimestamps(task.removedCompletions, [timestamp]);

    const updated: Task = {
      ...task,
      completionHistory: history,
      ...(removedCompletions ? { removedCompletions } : {}),
      updatedAt: now,
    };
    await db.tasks.put(updated);
    return updated;
  });
}

/**
 * Move a completed item's completion date without modifying its due date (`dueAt`).
 * Preserves CRDT `removedCompletions` tombstones for any replaced completion timestamps.
 */
export async function updateTaskCompletionDate(
  id: string,
  fromDateStr: string | null,
  toDateStr: string
): Promise<Task | null> {
  return db.transaction('rw', db.tasks, async () => {
    const task = await db.tasks.get(id);
    if (!task || !toDateStr) return null;

    const now = Date.now();
    let updated: Task;

    if (!isWindowPeriodic(task) && !isFixedRecurring(task)) {
      if (!task.completedAt) return null;
      const currentCompDate = formatDate(new Date(task.completedAt));
      if (currentCompDate === toDateStr) return task;

      const [targetStartMs, targetEndMs] = getDayBoundsMs(toDateStr);
      const prevHistory = task.completionHistory || [];
      const existingOnTarget = prevHistory.find((ts) => ts >= targetStartMs && ts < targetEndMs);
      const nextTs =
        existingOnTarget ??
        resolveNonTombstonedTimestamp(
          completionTimestampForDate(toDateStr, now),
          task.removedCompletions,
          toDateStr
        );

      const removed = prevHistory.filter((ts) => ts !== nextTs);
      if (task.completedAt !== nextTs && !removed.includes(task.completedAt)) {
        removed.push(task.completedAt);
      }
      const baseRemoved = (task.removedCompletions || []).filter((r) => r !== nextTs);
      const removedCompletions = mergeRemovedTimestamps(baseRemoved, removed);

      updated = {
        ...task,
        completedAt: nextTs,
        completionHistory: [nextTs],
        ...(removedCompletions && removedCompletions.length > 0
          ? { removedCompletions }
          : { removedCompletions: undefined }),
        updatedAt: now,
      };
    } else {
      if (!fromDateStr || fromDateStr === toDateStr) return task;
      const [fromStartMs, fromEndMs] = getDayBoundsMs(fromDateStr);
      const removed: number[] = [];
      const remaining = (task.completionHistory || []).filter((ts) => {
        if (ts >= fromStartMs && ts < fromEndMs) {
          removed.push(ts);
          return false;
        }
        return true;
      });
      if (removed.length === 0) return task;

      const [toStartMs, toEndMs] = getDayBoundsMs(toDateStr);
      const hasTarget = remaining.some((ts) => ts >= toStartMs && ts < toEndMs);
      let addedTs: number | null = null;
      let nextHistory: number[];
      if (hasTarget) {
        nextHistory = remaining;
      } else {
        addedTs = resolveNonTombstonedTimestamp(
          completionTimestampForDate(toDateStr, now),
          task.removedCompletions,
          toDateStr
        );
        nextHistory = [...remaining, addedTs].sort((a, b) => a - b);
      }

      const baseRemoved =
        addedTs != null
          ? (task.removedCompletions || []).filter((r) => r !== addedTs)
          : task.removedCompletions;
      const removedCompletions = mergeRemovedTimestamps(baseRemoved, removed);

      let skipPatch: Partial<Task> = {};
      if (isFixedRecurring(task) && (task.skippedDates || []).includes(toDateStr)) {
        const nextSkipped = (task.skippedDates || []).filter((d) => d !== toDateStr);
        const nextRemovedSkipped = mergeRemovedSkipped(task.removedSkippedDates, [toDateStr]);
        const nextSkippedDateUpdatedAt = recordSkippedDateUpdates(
          task.skippedDateUpdatedAt,
          [toDateStr],
          now
        );
        skipPatch = {
          skippedDates: nextSkipped,
          ...(nextRemovedSkipped && nextRemovedSkipped.length > 0
            ? { removedSkippedDates: nextRemovedSkipped }
            : { removedSkippedDates: undefined }),
          ...(nextSkippedDateUpdatedAt && Object.keys(nextSkippedDateUpdatedAt).length > 0
            ? { skippedDateUpdatedAt: nextSkippedDateUpdatedAt }
            : { skippedDateUpdatedAt: undefined }),
        };
      }

      updated = {
        ...task,
        completedAt: null,
        completionHistory: nextHistory,
        ...(removedCompletions && removedCompletions.length > 0
          ? { removedCompletions }
          : { removedCompletions: undefined }),
        ...skipPatch,
        updatedAt: now,
      };
    }

    recordDiagEvent(
      'update_completion_date',
      `id=${id} from=${fromDateStr ?? ''} to=${toDateStr}`
    );
    await db.tasks.put(updated);
    return updated;
  });
}
