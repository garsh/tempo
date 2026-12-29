import type { AnnualWindow, NextWindowRange, Task, WindowProgress } from '../types/task';
import {
  addDays,
  clampMonthDay,
  formatDate,
  formatExpandedElapsed,
  formatShortMonthDay,
  getDayBoundsMs,
  localDaysBetween,
  MONTH_SHORT,
  startOfDay,
} from './dateUtils';
import { isCompletedOnDate } from './taskPredicates';

export { MONTH_SHORT as ANNUAL_MONTH_SHORT } from './dateUtils';

const MAX_ANNUAL_LEAD_IN_DAYS = 60;

type SeasonId = 'spring' | 'summer' | 'autumn' | 'winter';

interface SeasonPreset {
  id: SeasonId;
  label: string;
  window: AnnualWindow;
}

const ANNUAL_MONTH_LONG = [
  '',
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

export const MAX_DAYS_IN_ANNUAL_MONTH = [0, 31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] as const;

export function daysInAnnualMonth(month: number): number {
  const m = Math.min(12, Math.max(1, Math.floor(month || 1)));
  return MAX_DAYS_IN_ANNUAL_MONTH[m];
}

export function sanitizeAnnualWindow(w: AnnualWindow): AnnualWindow {
  const startMonth = Math.min(12, Math.max(1, Math.floor(w.startMonth || 1)));
  const endMonth = Math.min(12, Math.max(1, Math.floor(w.endMonth || 1)));
  const startDay = Math.min(daysInAnnualMonth(startMonth), Math.max(1, Math.floor(w.startDay || 1)));
  const endDay = Math.min(daysInAnnualMonth(endMonth), Math.max(1, Math.floor(w.endDay || 1)));
  return { startMonth, startDay, endMonth, endDay };
}

export function isYearWrapAnnualWindow(w: AnnualWindow): boolean {
  const s = sanitizeAnnualWindow(w);
  return s.startMonth > s.endMonth || (s.startMonth === s.endMonth && s.startDay > s.endDay);
}

export function annualWindowsEqual(a: AnnualWindow, b: AnnualWindow): boolean {
  const sa = sanitizeAnnualWindow(a);
  const sb = sanitizeAnnualWindow(b);
  return (
    sa.startMonth === sb.startMonth &&
    sa.startDay === sb.startDay &&
    sa.endMonth === sb.endMonth &&
    sa.endDay === sb.endDay
  );
}

export function getSeasonPresets(hemisphere: 'north' | 'south' = 'north'): SeasonPreset[] {
  if (hemisphere === 'south') {
    return [
      { id: 'spring', label: 'Spring', window: { startMonth: 9, startDay: 1, endMonth: 11, endDay: 30 } },
      { id: 'summer', label: 'Summer', window: { startMonth: 12, startDay: 1, endMonth: 2, endDay: 29 } },
      { id: 'autumn', label: 'Autumn', window: { startMonth: 3, startDay: 1, endMonth: 5, endDay: 31 } },
      { id: 'winter', label: 'Winter', window: { startMonth: 6, startDay: 1, endMonth: 8, endDay: 31 } },
    ];
  }
  return [
    { id: 'spring', label: 'Spring', window: { startMonth: 3, startDay: 1, endMonth: 5, endDay: 31 } },
    { id: 'summer', label: 'Summer', window: { startMonth: 6, startDay: 1, endMonth: 8, endDay: 31 } },
    { id: 'autumn', label: 'Fall', window: { startMonth: 9, startDay: 1, endMonth: 11, endDay: 30 } },
    { id: 'winter', label: 'Winter', window: { startMonth: 12, startDay: 1, endMonth: 2, endDay: 29 } },
  ];
}

export function formatAnnualWindowRange(w: AnnualWindow): string {
  const s = sanitizeAnnualWindow(w);
  const isFullStart = s.startDay === 1;
  const isFullEnd = s.endDay >= (s.endMonth === 2 ? 28 : daysInAnnualMonth(s.endMonth));
  if (s.startMonth === s.endMonth && isFullStart && isFullEnd) {
    return ANNUAL_MONTH_LONG[s.startMonth];
  }
  if (isFullStart && isFullEnd) {
    return `${MONTH_SHORT[s.startMonth]}–${MONTH_SHORT[s.endMonth]}`;
  }
  if (s.startMonth === s.endMonth && s.startDay === s.endDay) {
    return `${MONTH_SHORT[s.startMonth]} ${s.startDay}`;
  }
  return `${MONTH_SHORT[s.startMonth]} ${s.startDay} – ${MONTH_SHORT[s.endMonth]} ${s.endDay}`;
}

interface AnnualCycleInstance {
  start: Date;
  end: Date;
  startStr: string;
  endStr: string;
  window: AnnualWindow;
}

function buildAnnualCycles(windows: AnnualWindow[], centerYear: number): AnnualCycleInstance[] {
  const seen = new Set<string>();
  const cycles: AnnualCycleInstance[] = [];
  for (const rawW of windows) {
    const w = sanitizeAnnualWindow(rawW);
    const wraps = isYearWrapAnnualWindow(w);
    for (let y = centerYear - 2; y <= centerYear + 2; y++) {
      const start = clampMonthDay(y, w.startMonth - 1, w.startDay);
      const endYear = wraps ? y + 1 : y;
      const end = clampMonthDay(endYear, w.endMonth - 1, w.endDay);
      const startStr = formatDate(start);
      const endStr = formatDate(end);
      const key = `${startStr}|${endStr}`;
      if (seen.has(key)) continue;
      seen.add(key);
      cycles.push({ start, end, startStr, endStr, window: w });
    }
  }
  cycles.sort((a, b) =>
    a.startStr !== b.startStr ? a.startStr.localeCompare(b.startStr) : a.endStr.localeCompare(b.endStr)
  );
  return cycles;
}

function leadInStartStr(cycles: AnnualCycleInstance[], idx: number): string {
  if (idx <= 0) return cycles[idx].startStr;
  const prevEnd = cycles[idx - 1].end;
  const currStart = cycles[idx].start;
  const gapDays = localDaysBetween(prevEnd, currStart);
  if (gapDays <= 1) return cycles[idx].startStr;
  const leadInDays = Math.min(Math.floor(gapDays / 2), MAX_ANNUAL_LEAD_IN_DAYS);
  return formatDate(addDays(currStart, -leadInDays));
}

interface ResolvedAnnualCycles {
  scheduleLabel: string;
  today: Date;
  todayStr: string;
  doneToday: boolean;
  lastDoneMs: number | null;
  elapsedDays: number | null;
  endOnDate: string | null;
  stopped: boolean;
  cycles: AnnualCycleInstance[];
  lastStartedIdx: number;
  currActive: boolean;
  nextIdx: number;
}

function resolveAnnualCycles(
  task: Pick<Task, 'recurrence' | 'completionHistory'> &
    Partial<Pick<Task, 'completedAt' | 'dueAt' | 'createdAt'>>,
  now: Date
): ResolvedAnnualCycles {
  const windows = task.recurrence!.annualWindows!;
  const scheduleLabel = windows.map(formatAnnualWindowRange).join(', ');
  const today = startOfDay(now);
  const todayStr = formatDate(today);
  const doneToday = isCompletedOnDate(task, todayStr);

  const history = task.completionHistory || [];
  const [, todayEndMs] = getDayBoundsMs(todayStr);
  let minTs: number | null = null;
  let maxTs: number | null = null;
  for (const ts of history) {
    if (ts >= todayEndMs) continue;
    if (minTs === null || ts < minTs) minTs = ts;
    if (maxTs === null || ts > maxTs) maxTs = ts;
  }

  const lastDoneMs = maxTs;
  const latestDoneDateStr = maxTs != null ? formatDate(startOfDay(new Date(maxTs))) : null;
  const earliestDoneDateStr = minTs != null ? formatDate(startOfDay(new Date(minTs))) : null;
  const elapsedDays =
    lastDoneMs != null ? Math.max(0, localDaysBetween(startOfDay(new Date(lastDoneMs)), today)) : null;

  const endOnDate = task.recurrence?.endOnDate ?? null;
  if (endOnDate && (todayStr > endOnDate || (todayStr === endOnDate && doneToday))) {
    return {
      scheduleLabel,
      today,
      todayStr,
      doneToday,
      lastDoneMs,
      elapsedDays,
      endOnDate,
      stopped: true,
      cycles: [],
      lastStartedIdx: -1,
      currActive: false,
      nextIdx: -1,
    };
  }

  const createdDateStr =
    task.createdAt != null && Number.isFinite(task.createdAt)
      ? formatDate(startOfDay(new Date(task.createdAt)))
      : null;
  const effectiveStartStr =
    earliestDoneDateStr && (!createdDateStr || earliestDoneDateStr < createdDateStr)
      ? earliestDoneDateStr
      : createdDateStr ?? todayStr;

  const cycles = buildAnnualCycles(windows, today.getFullYear());
  const isCycleSatisfied = (idx: number): boolean =>
    latestDoneDateStr != null && latestDoneDateStr >= leadInStartStr(cycles, idx);

  let lastStartedIdx = -1;
  for (let i = 0; i < cycles.length; i++) {
    if (cycles[i].startStr <= todayStr) {
      lastStartedIdx = i;
    } else {
      break;
    }
  }

  const currEligible = lastStartedIdx >= 0 && cycles[lastStartedIdx].endStr >= effectiveStartStr;
  const currActive = currEligible && !isCycleSatisfied(lastStartedIdx);

  let nextIdx = cycles.length - 1;
  if (!currActive) {
    for (let i = Math.max(0, lastStartedIdx + 1); i < cycles.length; i++) {
      if (!isCycleSatisfied(i)) {
        nextIdx = i;
        break;
      }
    }
  }

  return {
    scheduleLabel,
    today,
    todayStr,
    doneToday,
    lastDoneMs,
    elapsedDays,
    endOnDate,
    stopped: false,
    cycles,
    lastStartedIdx,
    currActive,
    nextIdx,
  };
}

/**
 * Resolve the active (non-overdue) or next upcoming annual window range before snooze clipping.
 * Returns null when stopped, overdue, or when `endOnDate` excludes the next cycle.
 */
export function getNextAnnualWindowRange(
  task: Pick<Task, 'recurrence' | 'completionHistory'> &
    Partial<Pick<Task, 'completedAt' | 'dueAt' | 'createdAt'>>,
  now: Date = new Date()
): NextWindowRange | null {
  const resolved = resolveAnnualCycles(task, now);
  if (resolved.stopped || resolved.cycles.length === 0) return null;

  let cycle: AnnualCycleInstance;
  if (resolved.currActive) {
    cycle = resolved.cycles[resolved.lastStartedIdx];
    if (resolved.todayStr > cycle.endStr) return null;
  } else {
    cycle = resolved.cycles[resolved.nextIdx];
    if (resolved.endOnDate && cycle.startStr > resolved.endOnDate) return null;
  }

  const endClipped = !!(resolved.endOnDate && cycle.endStr > resolved.endOnDate);
  const endStr = endClipped ? resolved.endOnDate! : cycle.endStr;
  return {
    startStr: cycle.startStr,
    endStr,
    annualWindow: cycle.window,
    ...(endClipped ? { endClipped: true } : {}),
  };
}

export function resolveAnnualProgress(
  task: Pick<Task, 'recurrence' | 'completionHistory'> &
    Partial<Pick<Task, 'completedAt' | 'dueAt' | 'createdAt'>>,
  now: Date
): WindowProgress {
  const resolved = resolveAnnualCycles(task, now);
  const {
    scheduleLabel,
    today,
    todayStr,
    doneToday,
    lastDoneMs,
    elapsedDays,
    endOnDate,
    stopped,
    cycles,
    lastStartedIdx,
    currActive,
    nextIdx,
  } = resolved;

  if (stopped) {
    return {
      stage: 'stopped',
      visibleInCustom: false,
      sortScore: -2,
      ringFill: 0,
      overdueIntensity: 0,
      elapsedDays,
      minDays: 1,
      maxDays: 1,
      lastDoneMs,
      doneToday,
      detailLabel: `Stopped · every ${scheduleLabel}`,
      daysUntilOpen: null,
      daysUntilMax: null,
      nextOpenDateStr: null,
      snoozedUntil: null,
    };
  }

  if (currActive) {
    const curr = cycles[lastStartedIdx];
    const windowLabel = formatAnnualWindowRange(curr.window);
    const windowSpanDays = Math.max(0, localDaysBetween(curr.start, curr.end));
    const elapsedSuffix = elapsedDays != null ? ` · ${formatExpandedElapsed(elapsedDays)}` : '';

    if (todayStr < curr.endStr) {
      const daysInto = Math.max(0, localDaysBetween(curr.start, today));
      const daysLeft = Math.max(1, localDaysBetween(today, curr.end));
      const w = daysInto / Math.max(1, windowSpanDays);
      return {
        stage: 'in_window',
        visibleInCustom: true,
        sortScore: w,
        ringFill: Math.max(0.08, w),
        overdueIntensity: 0,
        elapsedDays,
        minDays: 0,
        maxDays: Math.max(1, windowSpanDays),
        lastDoneMs,
        doneToday,
        detailLabel: `${windowLabel} · ${daysLeft === 1 ? '1 day left' : `${daysLeft} days left`}${elapsedSuffix}`,
        daysUntilOpen: 0,
        daysUntilMax: daysLeft,
        nextOpenDateStr: null,
        snoozedUntil: null,
      };
    }

    if (todayStr === curr.endStr) {
      return {
        stage: 'at_or_past_max',
        visibleInCustom: true,
        sortScore: 1.01,
        ringFill: 1.0,
        overdueIntensity: 0,
        elapsedDays,
        minDays: 0,
        maxDays: Math.max(1, windowSpanDays),
        lastDoneMs,
        doneToday,
        detailLabel: `${windowLabel} · Last day of window${elapsedSuffix}`,
        daysUntilOpen: 0,
        daysUntilMax: 0,
        nextOpenDateStr: null,
        snoozedUntil: null,
      };
    }

    const daysOverdue = Math.max(1, localDaysBetween(curr.end, today));
    const extra = daysOverdue / Math.max(7, windowSpanDays);
    return {
      stage: 'at_or_past_max',
      visibleInCustom: true,
      sortScore: 1.01 + extra,
      ringFill: 1.0,
      overdueIntensity: Math.min(1, extra),
      elapsedDays,
      minDays: 0,
      maxDays: Math.max(1, windowSpanDays),
      lastDoneMs,
      doneToday,
      detailLabel: `${windowLabel} · ${daysOverdue === 1 ? '1 day overdue' : `${daysOverdue} days overdue`}${elapsedSuffix}`,
      daysUntilOpen: 0,
      daysUntilMax: -daysOverdue,
      nextOpenDateStr: null,
      snoozedUntil: null,
    };
  }

  const next = cycles[nextIdx];

  if (endOnDate && next.startStr > endOnDate) {
    return {
      stage: 'stopped',
      visibleInCustom: false,
      sortScore: -2,
      ringFill: 0,
      overdueIntensity: 0,
      elapsedDays,
      minDays: 1,
      maxDays: 1,
      lastDoneMs,
      doneToday,
      detailLabel: `Stopped · every ${scheduleLabel}`,
      daysUntilOpen: null,
      daysUntilMax: null,
      nextOpenDateStr: null,
      snoozedUntil: null,
    };
  }

  const prevCycleEnd = nextIdx > 0 ? cycles[nextIdx - 1].end : addDays(next.start, -365);
  const lastDoneDay = lastDoneMs != null ? startOfDay(new Date(lastDoneMs)) : null;
  const refStart =
    lastDoneDay &&
    lastDoneDay <= today &&
    lastDoneDay > addDays(next.start, -365) &&
    (lastDoneDay >= prevCycleEnd || (lastStartedIdx >= 0 && lastDoneDay >= cycles[lastStartedIdx].start))
      ? lastDoneDay
      : prevCycleEnd;
  const waitDays = Math.max(1, localDaysBetween(refStart, next.start));
  const elapsedWait = Math.max(0, Math.min(waitDays, localDaysBetween(refStart, today)));
  const ratio = elapsedWait / waitDays;
  const nextStartLabel = formatShortMonthDay(next.start, today.getFullYear());
  const nextWindowLabel = formatAnnualWindowRange(next.window);

  const detailLabel = doneToday
    ? `Done today · next ${nextStartLabel} (${nextWindowLabel})`
    : elapsedDays != null
      ? `${formatExpandedElapsed(elapsedDays)} · next ${nextStartLabel} (${nextWindowLabel})`
      : `Starts ${nextStartLabel} · ${nextWindowLabel}`;

  const daysUntilOpen = Math.max(0, localDaysBetween(today, next.start));
  const daysUntilMax = Math.max(daysUntilOpen, localDaysBetween(today, next.end));

  return {
    stage: 'before_min',
    visibleInCustom: false,
    sortScore: -1 + ratio,
    ringFill: ratio,
    overdueIntensity: 0,
    elapsedDays,
    minDays: waitDays,
    maxDays: waitDays + Math.max(1, localDaysBetween(next.start, next.end)),
    lastDoneMs,
    doneToday,
    detailLabel,
    daysUntilOpen,
    daysUntilMax,
    nextOpenDateStr: next.startStr,
    snoozedUntil: null,
  };
}
