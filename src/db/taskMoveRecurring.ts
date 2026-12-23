import type { RecurrenceRule, Task } from '../types/task';
import {
  addDays,
  completionTimestampForDate,
  formatDate,
  getDayBoundsMs,
  getDueDatePart,
  parseDate,
} from '../domain/dateUtils';
import { isCompletedOnDate, isFixedRecurring, isSkippedOnDate } from '../domain/taskPredicates';
import {
  findRescheduledOrigin,
  getRecurrenceAnchor,
  getRuleActiveOnDate,
  taskOccursOnDate,
} from '../domain/fixedRecurrence';
import {
  buildSeriesMoveRule,
  buildUpdatedScheduleHistory,
  recurrenceRulesEqual,
} from '../domain/moveRecurring';
import { computeTopSortOrder } from '../domain/sorting';
import { recordDiagEvent } from '../domain/diagnostics';
import type { NewTaskPosition } from '../prefs/prefs';
import { db } from './schema';
import {
  capDateTimestamps,
  capRescheduledDates,
  capSortOrderByDate,
  changedSkipDates,
  mergeRemovedSkipped,
  mergeRemovedTimestamps,
  normalizeRecurrenceForSave,
  recordSkippedDateUpdates,
  removeFromSkippedTombstones,
  resolveNonTombstonedTimestamp,
} from './dbHelpers';
import { assignBottomSortOrder } from './taskSave';

interface MoveRecurringResult {
  task: Task;
  previousTask: Task;
}

/**
 * Move only a single occurrence of a fixed-interval recurring task from `fromDate` to `toDate`
 * while preserving the rest of the series (Decision A2 + Decision D1).
 */
export async function moveRecurringOccurrenceOnly(params: {
  id: string;
  fromDate: string;
  toDate: string;
  title?: string;
  notes?: string;
  endOnDate?: string | null;
  endAfterCount?: number | null;
  today?: Date;
}): Promise<MoveRecurringResult | null> {
  return db.transaction('rw', db.tasks, async () => {
    const task = await db.tasks.get(params.id);
    if (!task || !isFixedRecurring(task) || !task.recurrence) {
      return null;
    }

    const previousTask: Task = structuredClone(task);
    const now = Date.now();
    const nextTitle = params.title !== undefined ? params.title : task.title;
    const nextNotes = params.notes !== undefined ? params.notes : task.notes;
    const origDate = findRescheduledOrigin(task, params.fromDate) ?? params.fromDate;
    const startDate = task.startDate || getRecurrenceAnchor(task);

    const hasEndPatch = params.endOnDate !== undefined || params.endAfterCount !== undefined;
    const nextRecurrence = hasEndPatch
      ? normalizeRecurrenceForSave({
          ...task.recurrence,
          ...(params.endOnDate !== undefined ? { endOnDate: params.endOnDate } : {}),
          ...(params.endAfterCount !== undefined ? { endAfterCount: params.endAfterCount } : {}),
        })!
      : task.recurrence;
    const endBoundsChanged = hasEndPatch && !recurrenceRulesEqual(task.recurrence, nextRecurrence);
    const nextScheduleUpdatedAt = endBoundsChanged
      ? Math.max(now, (task.scheduleUpdatedAt ?? 0) + 1)
      : task.scheduleUpdatedAt;

    const nextRescheduled: Record<string, string> = { ...(task.rescheduledDates || {}) };
    let nextSkipped = [...(task.skippedDates || [])];
    const addedTombstones: string[] = [];

    const unskip = (dateStr: string) => {
      if (nextSkipped.includes(dateStr)) {
        nextSkipped = nextSkipped.filter((d) => d !== dateStr);
        addedTombstones.push(dateStr);
      }
    };

    const buildRescheduledUpdatedAt = (
      cappedRescheduled: Record<string, string> | undefined
    ): Record<string, number> | undefined =>
      task.rescheduledDates?.[origDate] !== cappedRescheduled?.[origDate]
        ? capDateTimestamps({
            ...(task.rescheduledDatesUpdatedAt || {}),
            [origDate]: Math.max(now, (task.rescheduledDatesUpdatedAt?.[origDate] ?? 0) + 1),
          })
        : task.rescheduledDatesUpdatedAt
          ? capDateTimestamps(task.rescheduledDatesUpdatedAt)
          : undefined;

    const hasFromSortOverride = task.sortOrderByDate?.[params.fromDate] !== undefined;
    let nextSortOrderByDate = task.sortOrderByDate;
    let nextSortOrderByDateUpdatedAt = task.sortOrderByDateUpdatedAt;
    if (hasFromSortOverride) {
      const clonedByDate = { ...(task.sortOrderByDate || {}) };
      delete clonedByDate[params.fromDate];
      nextSortOrderByDate = capSortOrderByDate(clonedByDate);
      nextSortOrderByDateUpdatedAt = capDateTimestamps({
        ...(task.sortOrderByDateUpdatedAt || {}),
        [params.fromDate]: now,
      });
    }

    if (isCompletedOnDate(task, params.fromDate)) {
      const todayStr = formatDate(params.today ?? new Date(now));
      if (params.toDate > todayStr) {
        return null;
      }

      const [dayStartMs, dayEndMs] = getDayBoundsMs(params.fromDate);
      const removedFromDay: number[] = [];
      const filteredHistory = (task.completionHistory || []).filter((ts) => {
        if (ts >= dayStartMs && ts < dayEndMs) {
          removedFromDay.push(ts);
          return false;
        }
        return true;
      });

      const alreadyCompletedTarget = isCompletedOnDate(
        { ...task, completionHistory: filteredHistory },
        params.toDate
      );
      const combinedRemoved = mergeRemovedTimestamps(task.removedCompletions, removedFromDay);
      const baseToTs = completionTimestampForDate(params.toDate, now);
      const toTs = alreadyCompletedTarget
        ? baseToTs
        : resolveNonTombstonedTimestamp(baseToTs, combinedRemoved, params.toDate);
      const nextHistory = alreadyCompletedTarget
        ? filteredHistory
        : [...filteredHistory, toTs].sort((a, b) => a - b);

      const nextRemovedCompletions = combinedRemoved?.filter((ts) => ts !== toTs);

      const hasCollisionOnTarget =
        taskOccursOnDate(task, params.toDate) &&
        !isSkippedOnDate(task, params.toDate) &&
        !isCompletedOnDate(task, params.toDate);

      if (params.toDate === origDate) {
        delete nextRescheduled[origDate];
        unskip(origDate);
      } else if (hasCollisionOnTarget) {
        delete nextRescheduled[origDate];
        if (!nextSkipped.includes(origDate)) {
          nextSkipped.push(origDate);
        }
      } else {
        nextRescheduled[origDate] = params.toDate;
        unskip(origDate);
        unskip(params.toDate);
      }

      const cappedRescheduled = capRescheduledDates(nextRescheduled);
      const nextRescheduledDatesUpdatedAt = buildRescheduledUpdatedAt(cappedRescheduled);
      const nextRemovedSkipped = removeFromSkippedTombstones(
        mergeRemovedSkipped(task.removedSkippedDates, addedTombstones),
        nextSkipped
      );
      const skippedDateUpdatedAt = recordSkippedDateUpdates(
        task.skippedDateUpdatedAt,
        changedSkipDates(task.skippedDates, nextSkipped),
        now
      );

      const updated: Task = {
        ...task,
        title: nextTitle,
        notes: nextNotes,
        startDate,
        recurrence: nextRecurrence,
        ...(nextScheduleUpdatedAt != null
          ? { scheduleUpdatedAt: nextScheduleUpdatedAt }
          : { scheduleUpdatedAt: undefined }),
        completionHistory: nextHistory,
        ...(nextRemovedCompletions && nextRemovedCompletions.length > 0
          ? { removedCompletions: nextRemovedCompletions }
          : { removedCompletions: undefined }),
        skippedDates: nextSkipped,
        ...(nextRemovedSkipped && nextRemovedSkipped.length > 0
          ? { removedSkippedDates: nextRemovedSkipped }
          : { removedSkippedDates: undefined }),
        ...(skippedDateUpdatedAt && Object.keys(skippedDateUpdatedAt).length > 0
          ? { skippedDateUpdatedAt }
          : { skippedDateUpdatedAt: undefined }),
        ...(cappedRescheduled ? { rescheduledDates: cappedRescheduled } : { rescheduledDates: undefined }),
        ...(nextRescheduledDatesUpdatedAt
          ? { rescheduledDatesUpdatedAt: nextRescheduledDatesUpdatedAt }
          : { rescheduledDatesUpdatedAt: undefined }),
        ...(nextSortOrderByDate && Object.keys(nextSortOrderByDate).length > 0
          ? { sortOrderByDate: nextSortOrderByDate }
          : { sortOrderByDate: undefined }),
        ...(nextSortOrderByDateUpdatedAt && Object.keys(nextSortOrderByDateUpdatedAt).length > 0
          ? { sortOrderByDateUpdatedAt: nextSortOrderByDateUpdatedAt }
          : { sortOrderByDateUpdatedAt: undefined }),
        updatedAt: now,
      };

      await db.tasks.put(updated);
      recordDiagEvent(
        'move_completion',
        `id=${task.id} from=${params.fromDate} to=${params.toDate}`
      );
      return { task: updated, previousTask };
    }

    const hasCollision =
      taskOccursOnDate(task, params.toDate) &&
      !isSkippedOnDate(task, params.toDate) &&
      !isCompletedOnDate(task, params.toDate);

    if (params.toDate === origDate) {
      delete nextRescheduled[origDate];
      unskip(origDate);
    } else if (hasCollision) {
      delete nextRescheduled[origDate];
      if (!nextSkipped.includes(origDate)) {
        nextSkipped.push(origDate);
      }
    } else {
      nextRescheduled[origDate] = params.toDate;
      unskip(origDate);
      unskip(params.toDate);
    }

    const cappedRescheduled = capRescheduledDates(nextRescheduled);
    const nextRescheduledDatesUpdatedAt = buildRescheduledUpdatedAt(cappedRescheduled);
    const nextRemovedSkipped = removeFromSkippedTombstones(
      mergeRemovedSkipped(task.removedSkippedDates, addedTombstones),
      nextSkipped
    );
    const skippedDateUpdatedAt = recordSkippedDateUpdates(
      task.skippedDateUpdatedAt,
      changedSkipDates(task.skippedDates, nextSkipped),
      now
    );

    const updated: Task = {
      ...task,
      title: nextTitle,
      notes: nextNotes,
      startDate,
      recurrence: nextRecurrence,
      ...(nextScheduleUpdatedAt != null
        ? { scheduleUpdatedAt: nextScheduleUpdatedAt }
        : { scheduleUpdatedAt: undefined }),
      skippedDates: nextSkipped,
      ...(nextRemovedSkipped && nextRemovedSkipped.length > 0
        ? { removedSkippedDates: nextRemovedSkipped }
        : { removedSkippedDates: undefined }),
      ...(skippedDateUpdatedAt && Object.keys(skippedDateUpdatedAt).length > 0
        ? { skippedDateUpdatedAt }
        : { skippedDateUpdatedAt: undefined }),
      ...(cappedRescheduled ? { rescheduledDates: cappedRescheduled } : { rescheduledDates: undefined }),
      ...(nextRescheduledDatesUpdatedAt
        ? { rescheduledDatesUpdatedAt: nextRescheduledDatesUpdatedAt }
        : { rescheduledDatesUpdatedAt: undefined }),
      ...(nextSortOrderByDate && Object.keys(nextSortOrderByDate).length > 0
        ? { sortOrderByDate: nextSortOrderByDate }
        : { sortOrderByDate: undefined }),
      ...(nextSortOrderByDateUpdatedAt && Object.keys(nextSortOrderByDateUpdatedAt).length > 0
        ? { sortOrderByDateUpdatedAt: nextSortOrderByDateUpdatedAt }
        : { sortOrderByDateUpdatedAt: undefined }),
      updatedAt: now,
    };

    await db.tasks.put(updated);
    recordDiagEvent(
      'move_occurrence',
      `id=${task.id} from=${params.fromDate} to=${params.toDate} orig=${origDate}`
    );
    return { task: updated, previousTask };
  });
}

/**
 * Move the recurring task's schedule forward/backward to `toDate` while preserving all historical
 * occurrences on their original dates via `scheduleHistory` (Decision B3-Single-Task + Decision C1).
 */
export async function moveRecurringSeries(params: {
  id: string;
  fromDate: string;
  toDate: string;
  title?: string;
  notes?: string;
  explicitRecurrence?: RecurrenceRule;
  endOnDate?: string | null;
  endAfterCount?: number | null;
  newTaskPosition?: NewTaskPosition;
}): Promise<MoveRecurringResult | null> {
  return db.transaction('rw', db.tasks, async () => {
    const task = await db.tasks.get(params.id);
    if (!task || !isFixedRecurring(task) || !task.recurrence) {
      return null;
    }

    const previousTask: Task = structuredClone(task);
    const now = Date.now();
    const nextTitle = params.title !== undefined ? params.title : task.title;
    const nextNotes = params.notes !== undefined ? params.notes : task.notes;

    const origFromDate = findRescheduledOrigin(task, params.fromDate) ?? params.fromDate;
    const cutoffDate = params.toDate < origFromDate ? params.toDate : origFromDate;
    const segmentEnd = formatDate(addDays(parseDate(cutoffDate), -1));

    const baseRuleForMove = getRuleActiveOnDate(task, origFromDate) ?? task.recurrence;
    const rawNextRule = params.explicitRecurrence
      ? normalizeRecurrenceForSave(params.explicitRecurrence)!
      : buildSeriesMoveRule(
          baseRuleForMove,
          origFromDate,
          params.toDate,
          params.endOnDate !== undefined ? params.endOnDate : task.recurrence.endOnDate,
          params.endAfterCount !== undefined ? params.endAfterCount : task.recurrence.endAfterCount
        ).nextRule;

    const nextScheduleHistory = buildUpdatedScheduleHistory(task, segmentEnd);

    const keptRescheduledMap: Record<string, string> = {};
    const prunedRescheduledKeys: string[] = [];
    for (const [orig, target] of Object.entries(task.rescheduledDates || {})) {
      if (orig <= segmentEnd) {
        keptRescheduledMap[orig] = target;
      } else {
        prunedRescheduledKeys.push(orig);
      }
    }
    const keptRescheduled = capRescheduledDates(keptRescheduledMap);
    const nextRescheduledDatesUpdatedAt =
      prunedRescheduledKeys.length > 0
        ? capDateTimestamps({
            ...(task.rescheduledDatesUpdatedAt || {}),
            ...Object.fromEntries(
              prunedRescheduledKeys.map((k) => [
                k,
                Math.max(now, (task.rescheduledDatesUpdatedAt?.[k] ?? 0) + 1),
              ])
            ),
          })
        : task.rescheduledDatesUpdatedAt
          ? capDateTimestamps(task.rescheduledDatesUpdatedAt)
          : undefined;

    const nextSkipped: string[] = [];
    const prunedSkipped: string[] = [];
    for (const d of task.skippedDates || []) {
      if (d <= segmentEnd) {
        nextSkipped.push(d);
      } else {
        prunedSkipped.push(d);
      }
    }
    const nextRemovedSkipped = removeFromSkippedTombstones(
      mergeRemovedSkipped(task.removedSkippedDates, prunedSkipped),
      nextSkipped
    );
    const skippedDateUpdatedAt = recordSkippedDateUpdates(
      task.skippedDateUpdatedAt,
      changedSkipDates(task.skippedDates, nextSkipped),
      now
    );

    const keptSortOrderMap: Record<string, number> = {};
    const prunedSortOrderDates: string[] = [];
    for (const [d, ord] of Object.entries(task.sortOrderByDate || {})) {
      if (d <= segmentEnd) {
        keptSortOrderMap[d] = ord;
      } else {
        prunedSortOrderDates.push(d);
      }
    }
    const keptSortOrderByDate = capSortOrderByDate(keptSortOrderMap);
    const nextSortOrderByDateUpdatedAt =
      prunedSortOrderDates.length > 0
        ? capDateTimestamps({
            ...(task.sortOrderByDateUpdatedAt || {}),
            ...Object.fromEntries(prunedSortOrderDates.map((d) => [d, now])),
          })
        : task.sortOrderByDateUpdatedAt
          ? capDateTimestamps(task.sortOrderByDateUpdatedAt)
          : undefined;

    const nextDueAt = getDueDatePart(params.toDate);
    const otherTasks = (await db.tasks.toArray()).filter((t) => t.id !== task.id);
    const nextSortOrder =
      params.newTaskPosition === 'top'
        ? computeTopSortOrder(otherTasks)
        : await assignBottomSortOrder(otherTasks, { kind: 'dated', dateStr: nextDueAt }, now);

    const updated: Task = {
      ...task,
      title: nextTitle,
      notes: nextNotes,
      startDate: params.toDate,
      dueAt: nextDueAt,
      recurrence: rawNextRule,
      ...(nextScheduleHistory.length > 0
        ? { scheduleHistory: nextScheduleHistory }
        : { scheduleHistory: undefined }),
      scheduleUpdatedAt: Math.max(now, (task.scheduleUpdatedAt ?? 0) + 1),
      ...(keptRescheduled ? { rescheduledDates: keptRescheduled } : { rescheduledDates: undefined }),
      ...(nextRescheduledDatesUpdatedAt
        ? { rescheduledDatesUpdatedAt: nextRescheduledDatesUpdatedAt }
        : { rescheduledDatesUpdatedAt: undefined }),
      skippedDates: nextSkipped,
      ...(nextRemovedSkipped && nextRemovedSkipped.length > 0
        ? { removedSkippedDates: nextRemovedSkipped }
        : { removedSkippedDates: undefined }),
      ...(skippedDateUpdatedAt && Object.keys(skippedDateUpdatedAt).length > 0
        ? { skippedDateUpdatedAt }
        : { skippedDateUpdatedAt: undefined }),
      sortOrder: nextSortOrder,
      ...(keptSortOrderByDate ? { sortOrderByDate: keptSortOrderByDate } : { sortOrderByDate: undefined }),
      ...(nextSortOrderByDateUpdatedAt
        ? { sortOrderByDateUpdatedAt: nextSortOrderByDateUpdatedAt }
        : { sortOrderByDateUpdatedAt: undefined }),
      updatedAt: now,
    };

    await db.tasks.put(updated);
    recordDiagEvent(
      'move_series',
      `id=${task.id} from=${params.fromDate} to=${params.toDate} segments=${nextScheduleHistory.length}`
    );
    return { task: updated, previousTask };
  });
}
