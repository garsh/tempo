import type { Task, TaskInput } from '../types/task';
import {
  addDays,
  formatDate,
  getDueDatePart,
  normalizeFirstOpenDate,
  normalizeSnoozedDate,
} from '../domain/dateUtils';
import {
  getLatestCompletionMs,
  isCompleted,
  isFixedRecurring,
  isSomedayTask,
  isSoonTask,
  isWindowPeriodic,
} from '../domain/taskPredicates';
import { getRecurrenceAnchor, taskOccursOnDate } from '../domain/fixedRecurrence';
import { recurrenceRulesEqual } from '../domain/moveRecurring';
import { newId } from '../domain/id';
import {
  computeBottomSortOrder,
  computeTopSortOrder,
  sortManuallyOrderedTasks,
  sortTasksForDailyView,
} from '../domain/sorting';
import { recordDiagEvent } from '../domain/diagnostics';
import type { NewTaskPosition } from '../prefs/prefs';
import { db } from './schema';
import { normalizeRecurrenceForSave, toTombstone } from './dbHelpers';

/**
 * Shared resolver for optional YYYY-MM-DD fields: eligible tasks preserve/update the date
 * (or explicit `null` clear); ineligible tasks drop any stored value (`null`) while leaving
 * previously absent rows `undefined`.
 */
function resolveOptionalDateField(
  eligible: boolean,
  incoming: string | null | undefined,
  existing: string | null | undefined,
  normalize: (v: unknown) => string | null | undefined
): string | null | undefined {
  if (!eligible) {
    if (incoming === undefined && (existing === undefined || existing === null)) return undefined;
    return null;
  }
  if (incoming !== undefined) return normalize(incoming) ?? null;
  return existing;
}

/**
 * Approximate tasks keep `firstOpenDate`. Every other kind clears a stored value
 * and otherwise leaves the field absent so older rows stay unchanged.
 */
function resolveFirstOpenDate(
  rule: Task['recurrence'],
  incoming: string | null | undefined,
  existing: string | null | undefined
): string | null | undefined {
  return resolveOptionalDateField(
    rule?.type === 'after_completion',
    incoming,
    existing,
    normalizeFirstOpenDate
  );
}

interface SaveTaskOptions {
  /** Where to place a newly created task, or one moved to a different Soon, Someday, or calendar day, when `task.sortOrder` is not set. Defaults to `'bottom'`. */
  newTaskPosition?: NewTaskPosition;
}

type DestinationList =
  | { kind: 'someday' }
  | { kind: 'soon' }
  | { kind: 'dated'; dateStr?: string | null };

/**
 * Compute an explicit bottom `sortOrder` for a destination list, lazily stamping
 * any legacy unordered (`sortOrder == null`) active peers in their existing visual order
 * so they remain ahead of the newly added or moved task.
 */
export async function assignBottomSortOrder(
  existingTasks: readonly Task[],
  dest: DestinationList,
  now: number
): Promise<number> {
  let cursor = computeBottomSortOrder(existingTasks);
  let peers: Task[] = [];
  if (dest.kind === 'someday') {
    peers = existingTasks.filter(
      (t) => !t.deletedAt && !isCompleted(t) && isSomedayTask(t)
    );
  } else if (dest.kind === 'soon') {
    peers = existingTasks.filter(
      (t) => !t.deletedAt && !isCompleted(t) && isSoonTask(t)
    );
  } else if (dest.kind === 'dated' && dest.dateStr) {
    const targetDate = dest.dateStr;
    peers = existingTasks.filter(
      (t) =>
        !t.deletedAt &&
        !isWindowPeriodic(t) &&
        !isCompleted(t) &&
        ((t.dueAt != null && getDueDatePart(t.dueAt) === targetDate) ||
          (isFixedRecurring(t) && taskOccursOnDate(t, targetDate)))
    );
  }

  if (peers.some((t) => t.sortOrder == null)) {
    const orderedPeers =
      dest.kind === 'dated'
        ? sortTasksForDailyView(peers)
        : sortManuallyOrderedTasks(peers);
    const legacyUpdates: Task[] = [];
    for (const peer of orderedPeers) {
      if (peer.sortOrder == null) {
        legacyUpdates.push({ ...peer, sortOrder: cursor, updatedAt: now });
        cursor += 1000;
      }
    }
    if (legacyUpdates.length > 0) {
      await db.tasks.bulkPut(legacyUpdates);
    }
  }

  return cursor;
}

function destinationListForTask(
  isSomeday: boolean,
  dueDate: string | null
): DestinationList {
  if (isSomeday) return { kind: 'someday' };
  if (dueDate) return { kind: 'dated', dateStr: dueDate };
  return { kind: 'soon' };
}

export async function saveTask(task: TaskInput, options?: SaveTaskOptions): Promise<Task> {
  const now = Date.now();

  if (task.id) {
    const taskId = task.id;
    return db.transaction('rw', db.tasks, async () => {
      const existing = await db.tasks.get(taskId);
      const prevDate = existing?.dueAt ? getDueDatePart(existing.dueAt) : null;
      const prevIsSomeday = !!existing && isSomedayTask(existing);
      const requestedSomeday = task.someday === true;
      const rawRecurrence = requestedSomeday
        ? null
        : task.recurrence === undefined
          ? existing?.recurrence ?? null
          : task.recurrence;
      const recurrenceRule = normalizeRecurrenceForSave(rawRecurrence);
      const isWindow = isWindowPeriodic({ recurrence: recurrenceRule });

      const rawNextDue =
        requestedSomeday || isWindow
          ? null
          : task.dueAt !== undefined
            ? task.dueAt
            : existing?.dueAt ?? null;
      const nextDue = rawNextDue ? getDueDatePart(rawNextDue) : rawNextDue;
      const nextDate = nextDue ? getDueDatePart(nextDue) : null;
      const dateChanged = task.dueAt !== undefined && prevDate !== nextDate;
      const existingStartDate = existing?.startDate ?? null;

      const prevIsFixed = !!existing && isFixedRecurring(existing);
      const nextIsFixed = !isWindow && !!recurrenceRule;
      let nextStartDate = nextIsFixed
        ? task.startDate !== undefined
          ? task.startDate
          : existingStartDate
        : null;
      if (nextIsFixed && !nextStartDate) {
        nextStartDate = getRecurrenceAnchor({
          startDate: undefined,
          dueAt: nextDue,
          createdAt: existing?.createdAt || now,
          completionHistory: existing?.completionHistory || [],
        });
      }
      const nextFirstOpenDate = resolveFirstOpenDate(
        recurrenceRule,
        requestedSomeday ? null : task.firstOpenDate,
        existing?.firstOpenDate
      );
      const nextSnoozedUntil = resolveOptionalDateField(
        !requestedSomeday && Boolean(recurrenceRule),
        requestedSomeday ? null : task.snoozedUntil,
        existing?.snoozedUntil,
        normalizeSnoozedDate
      );
      const todayForSnooze = formatDate(new Date(now));
      let incomingSnoozedFrom = requestedSomeday ? null : task.snoozedFrom;
      if (incomingSnoozedFrom === undefined && !requestedSomeday && nextIsFixed) {
        if (typeof task.snoozedUntil === 'string' && nextSnoozedUntil) {
          const keepEarlier =
            existing?.snoozedFrom &&
            existing?.snoozedUntil &&
            todayForSnooze <= existing.snoozedUntil &&
            existing.snoozedFrom < todayForSnooze;
          incomingSnoozedFrom = keepEarlier ? existing.snoozedFrom : todayForSnooze;
        } else if (task.snoozedUntil === null && existing?.snoozedFrom != null) {
          incomingSnoozedFrom = null;
        }
      }
      const nextSnoozedFrom = resolveOptionalDateField(
        !requestedSomeday && nextIsFixed,
        incomingSnoozedFrom,
        existing?.snoozedFrom,
        normalizeSnoozedDate
      );
      const nextIsSomeday =
        !isWindow &&
        !recurrenceRule &&
        !nextDate &&
        (requestedSomeday || (task.someday !== false && prevIsSomeday));

      const effectiveDateChanged =
        prevIsFixed && nextIsFixed
          ? task.startDate !== undefined && task.startDate !== existing.startDate
          : dateChanged;
      const prevIsWindow = !!existing && isWindowPeriodic(existing);
      const listChanged =
        !existing ||
        effectiveDateChanged ||
        (prevIsWindow && !isWindow) ||
        prevIsSomeday !== nextIsSomeday;

      let nextSortOrder: number | undefined;
      if (task.sortOrder !== undefined) {
        nextSortOrder = task.sortOrder;
      } else if (isWindow) {
        nextSortOrder = undefined;
      } else if (listChanged) {
        const otherTasks = (await db.tasks.toArray()).filter((t) => t.id !== taskId);
        if (options?.newTaskPosition === 'top') {
          nextSortOrder = computeTopSortOrder(otherTasks);
        } else {
          nextSortOrder = await assignBottomSortOrder(
            otherTasks,
            destinationListForTask(nextIsSomeday, nextDate),
            now
          );
        }
      } else {
        nextSortOrder = existing?.sortOrder;
      }

      const nextRescheduled = nextIsFixed
        ? task.rescheduledDates !== undefined
          ? task.rescheduledDates
          : existing?.rescheduledDates
        : undefined;
      const nextRescheduledDatesUpdatedAt = nextIsFixed
        ? task.rescheduledDatesUpdatedAt !== undefined
          ? task.rescheduledDatesUpdatedAt
          : existing?.rescheduledDatesUpdatedAt
        : undefined;
      const nextScheduleHistory = nextIsFixed
        ? task.scheduleHistory !== undefined
          ? task.scheduleHistory
          : existing?.scheduleHistory
        : undefined;
      const scheduleChanged = Boolean(
        existing &&
          (!recurrenceRulesEqual(existing.recurrence, recurrenceRule) ||
            (existing.startDate ?? null) !== (nextStartDate ?? null) ||
            ((!prevIsFixed || !nextIsFixed) && prevDate !== nextDate) ||
            (task.scheduleHistory !== undefined &&
              JSON.stringify(existing.scheduleHistory ?? []) !==
                JSON.stringify(nextScheduleHistory ?? [])))
      );
      const nextScheduleUpdatedAt = scheduleChanged
        ? Math.max(now, (existing?.scheduleUpdatedAt ?? 0) + 1)
        : existing?.scheduleUpdatedAt;
      const nextSortOrderByDate = nextIsFixed
        ? task.sortOrderByDate !== undefined
          ? task.sortOrderByDate
          : existing?.sortOrderByDate
        : undefined;
      const nextSortOrderByDateUpdatedAt = nextIsFixed
        ? task.sortOrderByDateUpdatedAt !== undefined
          ? task.sortOrderByDateUpdatedAt
          : existing?.sortOrderByDateUpdatedAt
        : undefined;
      const nextRemovedSkipped = !isWindow
        ? task.removedSkippedDates !== undefined
          ? task.removedSkippedDates
          : existing?.removedSkippedDates
        : undefined;
      const nextSkippedDateUpdatedAt = !isWindow
        ? task.skippedDateUpdatedAt !== undefined
          ? task.skippedDateUpdatedAt
          : existing?.skippedDateUpdatedAt
        : undefined;

      const fullTask: Task = {
        ...(existing || {}),
        ...task,
        id: taskId,
        dueAt: nextDue,
        startDate: nextStartDate,
        ...(nextFirstOpenDate !== undefined ? { firstOpenDate: nextFirstOpenDate } : {}),
        ...(nextSnoozedUntil !== undefined ? { snoozedUntil: nextSnoozedUntil } : {}),
        ...(nextSnoozedFrom !== undefined ? { snoozedFrom: nextSnoozedFrom } : {}),
        sortOrder: nextSortOrder,
        createdAt: existing?.createdAt || now,
        updatedAt: now,
        deletedAt: task.deletedAt !== undefined ? task.deletedAt : null,
        completionHistory:
          task.completionHistory !== undefined
            ? [...task.completionHistory].sort((a, b) => a - b)
            : existing?.completionHistory || [],
        ...(existing?.removedCompletions ? { removedCompletions: existing.removedCompletions } : {}),
        skippedDates: task.skippedDates !== undefined ? task.skippedDates : existing?.skippedDates || [],
        ...(nextRemovedSkipped && nextRemovedSkipped.length > 0
          ? { removedSkippedDates: nextRemovedSkipped }
          : { removedSkippedDates: undefined }),
        ...(nextSkippedDateUpdatedAt && Object.keys(nextSkippedDateUpdatedAt).length > 0
          ? { skippedDateUpdatedAt: nextSkippedDateUpdatedAt }
          : { skippedDateUpdatedAt: undefined }),
        ...(nextRescheduled && Object.keys(nextRescheduled).length > 0
          ? { rescheduledDates: nextRescheduled }
          : { rescheduledDates: undefined }),
        ...(nextRescheduledDatesUpdatedAt && Object.keys(nextRescheduledDatesUpdatedAt).length > 0
          ? { rescheduledDatesUpdatedAt: nextRescheduledDatesUpdatedAt }
          : { rescheduledDatesUpdatedAt: undefined }),
        ...(nextScheduleHistory && nextScheduleHistory.length > 0
          ? { scheduleHistory: nextScheduleHistory }
          : { scheduleHistory: undefined }),
        ...(nextScheduleUpdatedAt != null
          ? { scheduleUpdatedAt: nextScheduleUpdatedAt }
          : { scheduleUpdatedAt: undefined }),
        ...(nextSortOrderByDate && Object.keys(nextSortOrderByDate).length > 0
          ? { sortOrderByDate: nextSortOrderByDate }
          : { sortOrderByDate: undefined }),
        ...(nextSortOrderByDateUpdatedAt && Object.keys(nextSortOrderByDateUpdatedAt).length > 0
          ? { sortOrderByDateUpdatedAt: nextSortOrderByDateUpdatedAt }
          : { sortOrderByDateUpdatedAt: undefined }),
        completedAt: task.completedAt !== undefined ? task.completedAt : existing?.completedAt ?? null,
        recurrence: recurrenceRule,
        subtasks: task.subtasks !== undefined ? task.subtasks : existing?.subtasks,
      };
      if (nextIsSomeday) {
        fullTask.someday = true;
      } else if (
        !nextDate &&
        !recurrenceRule &&
        (prevIsSomeday || existing?.someday === false || task.someday === false)
      ) {
        fullTask.someday = false;
      } else {
        delete fullTask.someday;
      }
      if (nextSnoozedUntil === undefined) delete fullTask.snoozedUntil;
      if (nextSnoozedFrom === undefined) delete fullTask.snoozedFrom;
      await db.tasks.put(fullTask);
      return fullTask;
    });
  }

  const createSomeday = task.someday === true;
  const recurrenceRule = createSomeday
    ? null
    : normalizeRecurrenceForSave(task.recurrence ?? null);
  const isWindow = isWindowPeriodic({ recurrence: recurrenceRule });
  const initialDueAt =
    createSomeday || isWindow ? null : task.dueAt ? getDueDatePart(task.dueAt) : null;
  let initialStartDate = createSomeday || isWindow ? null : task.startDate ?? null;
  if (!createSomeday && !isWindow && recurrenceRule && !initialStartDate) {
    initialStartDate = initialDueAt ?? formatDate(new Date(now));
  }
  const initialFirstOpenDate = resolveFirstOpenDate(
    recurrenceRule,
    createSomeday ? null : task.firstOpenDate,
    undefined
  );
  const initialSnoozedUntil = resolveOptionalDateField(
    !createSomeday && Boolean(recurrenceRule),
    createSomeday ? null : task.snoozedUntil,
    undefined,
    normalizeSnoozedDate
  );
  const initialSnoozedFrom = resolveOptionalDateField(
    !createSomeday && Boolean(recurrenceRule) && !isWindow,
    createSomeday
      ? null
      : task.snoozedFrom !== undefined
        ? task.snoozedFrom
        : initialSnoozedUntil
          ? formatDate(new Date(now))
          : undefined,
    undefined,
    normalizeSnoozedDate
  );
  const fullTask: Task = {
    title: task.title,
    notes: task.notes,
    dueAt: initialDueAt,
    ...(createSomeday ? { someday: true } : {}),
    startDate: initialStartDate,
    ...(initialFirstOpenDate !== undefined ? { firstOpenDate: initialFirstOpenDate } : {}),
    ...(initialSnoozedUntil !== undefined ? { snoozedUntil: initialSnoozedUntil } : {}),
    ...(initialSnoozedFrom !== undefined ? { snoozedFrom: initialSnoozedFrom } : {}),
    priority: task.priority,
    pinned: task.pinned,
    tags: task.tags,
    subtasks: task.subtasks,
    recurrence: recurrenceRule,
    ...(task.sortOrder !== undefined ? { sortOrder: task.sortOrder } : {}),
    id: newId(),
    createdAt: now,
    updatedAt: now,
    completionHistory: task.completionHistory
      ? [...task.completionHistory].sort((a, b) => a - b)
      : [],
    skippedDates: isWindow ? [] : task.skippedDates || [],
    completedAt: null,
    deletedAt: null,
  };

  if (task.sortOrder === undefined && !isWindow) {
    await db.transaction('rw', db.tasks, async () => {
      const existingTasks = await db.tasks.toArray();
      if (options?.newTaskPosition === 'top') {
        fullTask.sortOrder = computeTopSortOrder(existingTasks);
      } else {
        fullTask.sortOrder = await assignBottomSortOrder(
          existingTasks,
          destinationListForTask(createSomeday, initialDueAt),
          now
        );
      }
      await db.tasks.put(fullTask);
    });
    return fullTask;
  }

  await db.tasks.put(fullTask);
  return fullTask;
}

export async function stopRecurringTask(
  id: string
): Promise<{ task: Task; previousEndOnDate: string | null } | null> {
  return db.transaction('rw', db.tasks, async () => {
    const task = await db.tasks.get(id);
    if (!task || !task.recurrence) return null;

    const now = Date.now();
    const previousEndOnDate = task.recurrence.endOnDate ?? null;
    const latestMs = getLatestCompletionMs(task);
    const stopDate =
      latestMs != null ? formatDate(new Date(latestMs)) : formatDate(addDays(new Date(now), -1));

    const updated: Task = {
      ...task,
      recurrence: {
        ...task.recurrence,
        endOnDate: stopDate,
      },
      scheduleUpdatedAt: Math.max(now, (task.scheduleUpdatedAt ?? 0) + 1),
      updatedAt: now,
    };
    await db.tasks.put(updated);
    recordDiagEvent('stop_recurring', `id=${id} endOnDate=${stopDate}`);
    return { task: updated, previousEndOnDate };
  });
}

export async function setTaskEndOnDate(
  id: string,
  endOnDate: string | null
): Promise<Task | null> {
  return db.transaction('rw', db.tasks, async () => {
    const task = await db.tasks.get(id);
    if (!task || !task.recurrence) return null;

    const now = Date.now();
    const updated: Task = {
      ...task,
      recurrence: {
        ...task.recurrence,
        endOnDate,
      },
      scheduleUpdatedAt: Math.max(now, (task.scheduleUpdatedAt ?? 0) + 1),
      updatedAt: now,
    };
    await db.tasks.put(updated);
    return updated;
  });
}

export async function softDeleteTask(id: string): Promise<Task | null> {
  return db.transaction('rw', db.tasks, async () => {
    const task = await db.tasks.get(id);
    if (!task) return null;

    const now = Date.now();
    const titleSnippet = task.title.slice(0, 30);
    const updated = toTombstone(task, now);
    await db.tasks.put(updated);
    recordDiagEvent('delete_task', `id=${id} title=${titleSnippet}`);
    return updated;
  });
}
