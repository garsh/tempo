import { useMemo } from 'react';
import { completedTasksOnDate, tasksDueOnDate } from '../domain/calendar';
import { getDueDatePart } from '../domain/dateUtils';
import {
  getLatestOverdueOccurrenceDate,
  isTaskActivelySnoozed,
  projectTaskForDate,
} from '../domain/fixedRecurrence';
import {
  isCompleted,
  isFixedRecurring,
  isSomedayTask,
  isSoonTask,
  isWindowPeriodic,
} from '../domain/taskPredicates';
import { getNextWindowRange, getWindowProgress } from '../domain/windowProgress';
import { formatNextWindowRangeSubtitle } from '../domain/recurrenceLabels';
import type { WindowProgress } from '../types/task';
import {
  sortManuallyOrderedTasks,
  sortTasksForDailyView,
  sortWindowTasks,
} from '../domain/sorting';
import type { Prefs } from '../prefs/prefs';
import type { Task } from '../types/task';

const EMPTY_SUBTITLES: ReadonlyMap<string, string> = new Map();

export function isWindowProgressOverdue(progress: WindowProgress | null | undefined): boolean {
  return progress?.stage === 'at_or_past_max' && (progress.daysUntilMax ?? 0) < 0;
}

interface UseDerivedTasksParams {
  allTasks: Task[];
  calSelectedDate: string | null;
  todayKey: string;
  todayDate: Date;
  prefs: Pick<Prefs, 'hideCompleted' | 'showOverdue' | 'showDated' | 'showRecurring' | 'showUndated'>;
}

export function useDerivedTasks({
  allTasks,
  calSelectedDate,
  todayKey,
  todayDate,
  prefs,
}: UseDerivedTasksParams) {
  const activeTasks = useMemo(() => allTasks.filter((t) => !t.deletedAt), [allTasks]);

  const displayedTasks = useMemo(() => {
    if (calSelectedDate) {
      return sortTasksForDailyView(tasksDueOnDate(activeTasks, calSelectedDate));
    }
    return [];
  }, [calSelectedDate, activeTasks]);

  const calCompletedTasks = useMemo(() => {
    if (!calSelectedDate || prefs.hideCompleted) return [];
    return sortTasksForDailyView(completedTasksOnDate(activeTasks, calSelectedDate));
  }, [calSelectedDate, activeTasks, prefs.hideCompleted]);

  const todayDatedOverdueTasks = useMemo(() => {
    if (!prefs.showOverdue) return [];
    const overdue: Task[] = [];
    for (const t of activeTasks) {
      if (t.deletedAt || isCompleted(t)) continue;
      if (isFixedRecurring(t)) {
        const overdueDate = getLatestOverdueOccurrenceDate(t, todayDate);
        if (overdueDate) {
          overdue.push(projectTaskForDate(t, overdueDate));
        }
      } else if (!t.recurrence && t.dueAt && getDueDatePart(t.dueAt) < todayKey) {
        overdue.push(t);
      }
    }
    const displayedKeys =
      calSelectedDate === todayKey
        ? new Set(displayedTasks.map((t) => `${t.id}:${t.dueAt || ''}`))
        : null;
    return sortTasksForDailyView(
      displayedKeys
        ? overdue.filter((t) => !displayedKeys.has(`${t.id}:${t.dueAt || ''}`))
        : overdue
    );
  }, [prefs.showOverdue, calSelectedDate, activeTasks, displayedTasks, todayDate, todayKey]);

  const calOverdueTasks = useMemo(() => {
    if (calSelectedDate !== todayKey) return [];
    return todayDatedOverdueTasks;
  }, [calSelectedDate, todayKey, todayDatedOverdueTasks]);

  const {
    visibleRecurringTasks,
    overdueRecurringTasks,
    nonOverdueRecurringTasks,
    soonTasks,
    somedayTasks,
  } = useMemo(() => {
    const recurring: Task[] = [];
    const overdueRecurring: Task[] = [];
    const nonOverdueRecurring: Task[] = [];
    const progressById = new Map<string, WindowProgress | null>();
    const soon: Task[] = [];
    const someday: Task[] = [];

    for (const t of activeTasks) {
      if (t.deletedAt) continue;
      if (isWindowPeriodic(t)) {
        const prog = getWindowProgress(t, todayDate);
        if (prog?.visibleInCustom) {
          recurring.push(t);
          progressById.set(t.id, prog);
          if (isWindowProgressOverdue(prog)) {
            overdueRecurring.push(t);
          } else {
            nonOverdueRecurring.push(t);
          }
        }
      } else if (isSomedayTask(t) && !isCompleted(t)) {
        someday.push(t);
      } else if (isSoonTask(t) && !isCompleted(t)) {
        soon.push(t);
      }
    }

    return {
      visibleRecurringTasks: sortWindowTasks(recurring, todayDate, progressById),
      overdueRecurringTasks: sortWindowTasks(overdueRecurring, todayDate, progressById),
      nonOverdueRecurringTasks: sortWindowTasks(nonOverdueRecurring, todayDate, progressById),
      soonTasks: sortManuallyOrderedTasks(soon),
      somedayTasks: sortManuallyOrderedTasks(someday),
    };
  }, [activeTasks, todayDate]);

  const todayCompletedTasks = useMemo(() => {
    if (prefs.hideCompleted) return [];
    if (calSelectedDate === todayKey) return calCompletedTasks;
    return sortTasksForDailyView(completedTasksOnDate(activeTasks, todayKey));
  }, [prefs.hideCompleted, calSelectedDate, todayKey, calCompletedTasks, activeTasks]);

  const customIsOnSelectedToday = !prefs.showDated || calSelectedDate === todayKey;
  const customOverdueTasks = useMemo(() => {
    if (!prefs.showOverdue || !customIsOnSelectedToday) return [];
    return [...todayDatedOverdueTasks, ...overdueRecurringTasks];
  }, [prefs.showOverdue, customIsOnSelectedToday, todayDatedOverdueTasks, overdueRecurringTasks]);

  const isCustomFutureDate =
    prefs.showDated && calSelectedDate != null && calSelectedDate > todayKey;

  const futureCustomRecurring = useMemo(() => {
    if (!isCustomFutureDate || !prefs.showRecurring || !calSelectedDate) {
      return { tasks: [] as Task[], subtitles: EMPTY_SUBTITLES };
    }
    const matches: Array<{ task: Task; startStr: string; endStr: string; subtitle: string }> = [];
    for (const t of activeTasks) {
      if (t.deletedAt || !isWindowPeriodic(t)) continue;
      const range = getNextWindowRange(t, todayDate);
      if (range && range.startStr <= calSelectedDate && calSelectedDate <= range.endStr) {
        matches.push({
          task: t,
          startStr: range.startStr,
          endStr: range.endStr,
          subtitle: formatNextWindowRangeSubtitle(t, range, todayDate),
        });
      }
    }
    matches.sort((a, b) => {
      if (a.endStr !== b.endStr) return a.endStr.localeCompare(b.endStr);
      if (a.startStr !== b.startStr) return a.startStr.localeCompare(b.startStr);
      const createdA = a.task.createdAt ?? 0;
      const createdB = b.task.createdAt ?? 0;
      if (createdA !== createdB) return createdA - createdB;
      return a.task.title.localeCompare(b.task.title);
    });
    const subtitles = new Map<string, string>();
    const tasks: Task[] = [];
    for (const m of matches) {
      tasks.push(m.task);
      subtitles.set(m.task.id, m.subtitle);
    }
    return { tasks, subtitles };
  }, [isCustomFutureDate, prefs.showRecurring, calSelectedDate, activeTasks, todayDate]);

  const customRecurringTasks = useMemo(() => {
    if (!prefs.showRecurring) return [];
    if (customIsOnSelectedToday) {
      return prefs.showOverdue ? nonOverdueRecurringTasks : visibleRecurringTasks;
    }
    if (isCustomFutureDate) {
      return futureCustomRecurring.tasks;
    }
    return [];
  }, [
    prefs.showRecurring,
    customIsOnSelectedToday,
    isCustomFutureDate,
    prefs.showOverdue,
    nonOverdueRecurringTasks,
    visibleRecurringTasks,
    futureCustomRecurring.tasks,
  ]);

  const customRecurringSubtitles = isCustomFutureDate
    ? futureCustomRecurring.subtitles
    : EMPTY_SUBTITLES;

  const customSoonTasks = useMemo(() => {
    if (!prefs.showUndated) return [];
    return soonTasks;
  }, [prefs.showUndated, soonTasks]);

  const customCompletedTasks = useMemo(() => {
    if (prefs.hideCompleted) return [];
    return prefs.showDated ? calCompletedTasks : todayCompletedTasks;
  }, [prefs.hideCompleted, prefs.showDated, calCompletedTasks, todayCompletedTasks]);

  const snoozedCount = useMemo(() => {
    let count = 0;
    for (const t of activeTasks) {
      if (isTaskActivelySnoozed(t, todayDate)) count += 1;
    }
    return count;
  }, [activeTasks, todayDate]);

  return {
    activeTasks,
    displayedTasks,
    calCompletedTasks,
    calOverdueTasks,
    customOverdueTasks,
    customRecurringTasks,
    customRecurringSubtitles,
    customSoonTasks,
    customCompletedTasks,
    soonTasks,
    somedayTasks,
    snoozedCount,
  };
}
