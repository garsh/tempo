import type { Task } from '../types/task';
import { formatDate, normalizeSnoozedDate, parseDate } from '../domain/dateUtils';
import { isFixedRecurring, isWindowPeriodic } from '../domain/taskPredicates';
import { isWindowStopped } from '../domain/windowProgress';
import { isRecurrenceFinished, isTaskActivelySnoozed } from '../domain/fixedRecurrence';
import { recordDiagEvent } from '../domain/diagnostics';
import { db } from './schema';

/**
 * Compute updated `snoozedUntil` / `snoozedFrom` fields when snoozing or unsnoozing an eligible recurring task.
 */
export function buildSnoozePatchForTask(
  task: Task,
  snoozedUntil: string | null,
  todayStr: string
): Partial<Pick<Task, 'snoozedUntil' | 'snoozedFrom'>> {
  const isFixed = isFixedRecurring(task);
  if (snoozedUntil == null) {
    return {
      snoozedUntil: null,
      ...(isFixed || task.snoozedFrom !== undefined ? { snoozedFrom: null } : {}),
    };
  }
  if (!isFixed) {
    return {
      snoozedUntil,
      ...(task.snoozedFrom !== undefined ? { snoozedFrom: null } : {}),
    };
  }
  const keepEarlierFrom =
    task.snoozedFrom &&
    task.snoozedUntil &&
    todayStr <= task.snoozedUntil &&
    task.snoozedFrom < todayStr;
  return {
    snoozedUntil,
    snoozedFrom: keepEarlierFrom ? task.snoozedFrom : todayStr,
  };
}

/**
 * Snooze (until `YYYY-MM-DD`) or unsnooze (`null`) a single recurring task.
 */
export async function setTaskSnoozedUntil(
  id: string,
  snoozedUntil: string | null,
  todayStr?: string
): Promise<{ task: Task; previousTask: Task } | null> {
  return db.transaction('rw', db.tasks, async () => {
    const task = await db.tasks.get(id);
    if (!task || task.deletedAt || !task.recurrence) return null;

    const now = Date.now();
    const today = todayStr || formatDate(new Date(now));
    const normalized = snoozedUntil == null ? null : normalizeSnoozedDate(snoozedUntil) ?? null;
    if (snoozedUntil != null && !normalized) return null;

    const patch = buildSnoozePatchForTask(task, normalized, today);
    const updated: Task = {
      ...task,
      ...patch,
      updatedAt: Math.max(now, task.updatedAt + 1),
    };
    await db.tasks.put(updated);
    recordDiagEvent('snooze_task', `id=${id} until=${normalized ?? 'clear'}`);
    return { task: updated, previousTask: task };
  });
}

/**
 * Snooze all active recurring tasks until `snoozedUntil`, preserving any existing later snooze dates.
 */
export async function snoozeAllRecurringTasks(
  snoozedUntil: string,
  todayStr?: string
): Promise<{ updatedTasks: Task[]; previousTasks: Task[] }> {
  return db.transaction('rw', db.tasks, async () => {
    const now = Date.now();
    const today = todayStr || formatDate(new Date(now));
    const normalized = normalizeSnoozedDate(snoozedUntil);
    if (!normalized || normalized <= today) {
      return { updatedTasks: [], previousTasks: [] };
    }
    const todayDate = parseDate(today);
    const allTasks = await db.tasks.toArray();
    const updatedTasks: Task[] = [];
    const previousTasks: Task[] = [];

    for (const t of allTasks) {
      if (t.deletedAt || !t.recurrence) continue;
      if (isWindowPeriodic(t)) {
        if (isWindowStopped(t, todayDate)) continue;
      } else if (isFixedRecurring(t)) {
        if (isRecurrenceFinished(t, todayDate)) continue;
      } else {
        continue;
      }
      if (t.snoozedUntil && t.snoozedUntil >= normalized) continue;

      const patch = buildSnoozePatchForTask(t, normalized, today);
      previousTasks.push(t);
      updatedTasks.push({
        ...t,
        ...patch,
        updatedAt: Math.max(now, t.updatedAt + 1),
      });
    }

    if (updatedTasks.length > 0) {
      await db.tasks.bulkPut(updatedTasks);
      recordDiagEvent('snooze_all', `count=${updatedTasks.length} until=${normalized}`);
    }
    return { updatedTasks, previousTasks };
  });
}

/**
 * Clear active snoozes on all currently snoozed recurring tasks.
 */
export async function unsnoozeAllTasks(
  todayStr?: string
): Promise<{ updatedTasks: Task[]; previousTasks: Task[] }> {
  return db.transaction('rw', db.tasks, async () => {
    const now = Date.now();
    const today = todayStr || formatDate(new Date(now));
    const todayDate = parseDate(today);
    const allTasks = await db.tasks.toArray();
    const updatedTasks: Task[] = [];
    const previousTasks: Task[] = [];

    for (const t of allTasks) {
      if (!isTaskActivelySnoozed(t, todayDate)) continue;
      const patch = buildSnoozePatchForTask(t, null, today);
      previousTasks.push(t);
      updatedTasks.push({
        ...t,
        ...patch,
        updatedAt: Math.max(now, t.updatedAt + 1),
      });
    }

    if (updatedTasks.length > 0) {
      await db.tasks.bulkPut(updatedTasks);
      recordDiagEvent('unsnooze_all', `count=${updatedTasks.length}`);
    }
    return { updatedTasks, previousTasks };
  });
}
