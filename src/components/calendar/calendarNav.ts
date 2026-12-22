import { shiftMonth, startOfWeek, type CalendarDayCell } from '../../domain/calendar';
import { addDays, formatDate } from '../../domain/dateUtils';
import type { NewTaskDefaultDate } from '../../prefs/prefs';
import type { ActiveMainView } from './calendarStorage';

/** Month + year title for the calendar header (e.g. "November 2026"). */
export function calendarHeaderTitle(
  year: number,
  monthIndex: number,
  locale?: string
): string {
  return new Date(year, monthIndex, 1).toLocaleDateString(locale, {
    month: 'long',
    year: 'numeric',
  });
}

export interface JumpToTodayResult {
  year: number;
  monthIndex: number;
  dateStr: string;
}

/** Jump the calendar selection (and visible month) to today. */
export function jumpToToday(now: Date = new Date()): JumpToTodayResult {
  return {
    year: now.getFullYear(),
    monthIndex: now.getMonth(),
    dateStr: formatDate(now),
  };
}

/**
 * Build the dueAt for a task created from the calendar FAB.
 * Date-only (YYYY-MM-DD); keeps an existing time if the chip was edited to one.
 */
export function dueAtForSelectedDay(
  selectedDateStr: string | null | undefined,
  todayStr?: string
): string | null {
  if (!selectedDateStr) return todayStr ?? formatDate(new Date());
  return selectedDateStr;
}

export interface NewTaskDefaults {
  dueAt: string | null | undefined;
  someday: boolean;
}

/**
 * Resolve the default `dueAt` and `someday` state passed to QuickAddSheet when opening a new task.
 */
export function resolveNewTaskDefaults(params: {
  activeView: ActiveMainView;
  showDated?: boolean;
  showUndated: boolean;
  newTaskDefaultDate: NewTaskDefaultDate;
  selectedDateStr: string | null | undefined;
}): NewTaskDefaults {
  if (params.activeView === 'someday') {
    return { dueAt: null, someday: true };
  }
  if (params.activeView === 'soon') {
    return { dueAt: null, someday: false };
  }
  if (params.activeView === 'calendar') {
    return { dueAt: params.selectedDateStr ?? undefined, someday: false };
  }
  if (params.activeView === 'custom') {
    const showDated = params.showDated ?? true;
    if (showDated && !params.showUndated) {
      return { dueAt: params.selectedDateStr ?? undefined, someday: false };
    }
    if (!showDated && params.showUndated) {
      return { dueAt: null, someday: false };
    }
  }
  if (params.newTaskDefaultDate === 'undated') {
    return { dueAt: null, someday: false };
  }
  return { dueAt: params.selectedDateStr ?? undefined, someday: false };
}

export interface ShiftCalendarResult {
  dateStr: string;
  year: number;
  monthIndex: number;
}

/**
 * Shifts the viewed week by deltaWeeks (-1 for previous week, +1 for next week).
 * Returns the new selected dateStr and corresponding year and monthIndex.
 */
export function shiftWeek(
  selectedDateStr: string | null | undefined,
  deltaWeeks: number,
  today: Date = new Date()
): ShiftCalendarResult {
  const baseStr = selectedDateStr || formatDate(today);
  const parts = baseStr.split('-').map(Number);
  const y = parts[0] || today.getFullYear();
  const m = (parts[1] || 1) - 1;
  const d = parts[2] || 1;
  const dt = new Date(y, m, d);
  const nextDt = addDays(dt, deltaWeeks * 7);
  return {
    dateStr: formatDate(nextDt),
    year: nextDt.getFullYear(),
    monthIndex: nextDt.getMonth(),
  };
}

/**
 * Returns the default highlighted date for a given month:
 * `today` if the month is the current month, otherwise the 1st of that month.
 */
export function defaultDateForMonth(
  year: number,
  monthIndex: number,
  today: Date = new Date()
): string {
  const isCurrentMonth =
    year === today.getFullYear() && monthIndex === today.getMonth();
  return isCurrentMonth
    ? formatDate(today)
    : formatDate(new Date(year, monthIndex, 1));
}

/**
 * Shifts the viewed month by deltaMonths (-1 for previous month, +1 for next month).
 * Defaults to the 1st of the month highlighted, except for the current month, which defaults to today.
 */
export function shiftMonthView(
  year: number,
  monthIndex: number,
  _selectedDateStr: string | null | undefined,
  deltaMonths: number,
  today: Date = new Date()
): ShiftCalendarResult {
  const { year: nextYear, monthIndex: nextMonthIndex } = shiftMonth(year, monthIndex, deltaMonths);
  return {
    dateStr: defaultDateForMonth(nextYear, nextMonthIndex, today),
    year: nextYear,
    monthIndex: nextMonthIndex,
  };
}

/**
 * Builds a 7-day strip for the week containing `centerDateStr`, starting on `weekStart`.
 */
export function buildWeekCells(
  centerDateStr: string,
  year: number,
  monthIndex: number,
  weekStart: number = 0,
  todayStr?: string
): CalendarDayCell[] {
  const [y, m, d] = centerDateStr.split('-').map(Number);
  const monday = startOfWeek(new Date(y, m - 1, d), weekStart);
  const currentTodayStr = todayStr ?? formatDate(new Date());

  const cells: CalendarDayCell[] = [];
  for (let i = 0; i < 7; i++) {
    const dt = new Date(monday);
    dt.setDate(monday.getDate() + i);
    const dateStr = formatDate(dt);
    cells.push({
      date: dt,
      dateStr,
      inCurrentMonth: dt.getFullYear() === year && dt.getMonth() === monthIndex,
      isToday: dateStr === currentTodayStr,
    });
  }
  return cells;
}

export type CalendarSwipeEvent =
  | { phase: 'drag'; progress: number }
  | { phase: 'snap'; target: -1 | 0 | 1; durationMs: number }
  | { phase: 'reset' };

export interface MonthTitleSwipeState {
  translatePercent: number;
  prevOpacity: number;
  currentOpacity: number;
  nextOpacity: number;
}

/**
 * Computes the horizontal translation and per-slide opacities for the month header title
 * given normalized swipe progress in [-1, 1].
 */
export function computeMonthTitleSwipeState(
  progress: number,
  canSwipePrev: boolean,
  canSwipeNext: boolean
): MonthTitleSwipeState {
  const clamped = Math.max(-1, Math.min(1, progress));
  const blocked = (clamped > 0 && !canSwipePrev) || (clamped < 0 && !canSwipeNext);
  const effective = blocked ? 0 : clamped;
  return {
    translatePercent: effective * 100,
    prevOpacity: Math.max(0, effective),
    currentOpacity: 1 - Math.abs(effective),
    nextOpacity: Math.max(0, -effective),
  };
}

/** Step the calendar by 1 month (expanded) or 1 week (collapsed), matching swipe behavior. */
export function stepCalendarView(input: {
  expanded: boolean;
  year: number;
  monthIndex: number;
  selectedDateStr: string | null | undefined;
  delta: -1 | 1;
  today?: Date;
}): ShiftCalendarResult {
  const { expanded, year, monthIndex, selectedDateStr, delta, today = new Date() } = input;
  if (expanded) {
    return shiftMonthView(year, monthIndex, selectedDateStr, delta, today);
  }
  return shiftWeek(selectedDateStr, delta, today);
}
