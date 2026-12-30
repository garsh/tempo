import type { IntervalUnit, TaskUrgency } from '../types/task';

const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;

function normalizeIsoDateField(value: unknown): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value === 'string' && DATE_ONLY_RE.test(value)) return value;
  return null;
}

/** Keep a YYYY-MM-DD first-open date, an explicit clear, or "not present" (undefined). */
export function normalizeFirstOpenDate(value: unknown): string | null | undefined {
  return normalizeIsoDateField(value);
}

/** Keep a YYYY-MM-DD snooze boundary date, an explicit clear, or "not present" (undefined). */
export function normalizeSnoozedDate(value: unknown): string | null | undefined {
  return normalizeIsoDateField(value);
}

export function formatDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function parseDate(dateStr: string): Date {
  const [year, month, day] = dateStr.split('-').map(Number);
  return new Date(year, month - 1, day);
}

const localeDateFormatterCache = new Map<string, Intl.DateTimeFormat>();

function getLocaleDateFormatter(options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = Object.entries(options)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}:${String(v)}`)
    .join('|');
  let formatter = localeDateFormatterCache.get(key);
  if (!formatter) {
    if (localeDateFormatterCache.size >= 32) {
      localeDateFormatterCache.clear();
    }
    formatter = new Intl.DateTimeFormat(undefined, options);
    localeDateFormatterCache.set(key, formatter);
  }
  return formatter;
}

/** Format a `YYYY-MM-DD` calendar date in the user's locale. */
export function formatLocaleDate(dateStr: string, options: Intl.DateTimeFormatOptions): string {
  return getLocaleDateFormatter(options).format(parseDate(dateStr));
}

/** Format a `Date` instance using a cached locale `Intl.DateTimeFormat`. */
export function formatLocaleDateObj(date: Date, options: Intl.DateTimeFormatOptions): string {
  return getLocaleDateFormatter(options).format(date);
}

export function getDueDatePart(dueAt: string): string {
  const tIdx = dueAt.indexOf('T');
  return tIdx === -1 ? dueAt : dueAt.slice(0, tIdx);
}

export function startOfDay(date: Date = new Date()): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

export function addDays(date: Date, days: number): Date {
  const d = startOfDay(date);
  d.setDate(d.getDate() + days);
  return d;
}

export function localDaysBetween(fromMidnight: Date, toMidnight: Date): number {
  return Math.round((toMidnight.getTime() - fromMidnight.getTime()) / 86400000);
}

export function clampMonthDay(year: number, monthIndex: number, day: number): Date {
  // monthIndex 0-based; day requested 1-31
  const lastDay = new Date(year, monthIndex + 1, 0).getDate();
  return new Date(year, monthIndex, Math.min(day, lastDay));
}

export function addInterval(baseDate: Date, value: number, unit: IntervalUnit): Date {
  const result = new Date(baseDate);
  if (unit === 'days') {
    result.setDate(result.getDate() + value);
    return result;
  }
  if (unit === 'weeks') {
    result.setDate(result.getDate() + value * 7);
    return result;
  }
  if (unit === 'months') {
    const clamped = clampMonthDay(baseDate.getFullYear(), baseDate.getMonth() + value, baseDate.getDate());
    clamped.setHours(
      baseDate.getHours(),
      baseDate.getMinutes(),
      baseDate.getSeconds(),
      baseDate.getMilliseconds()
    );
    return clamped;
  }
  if (unit === 'years') {
    const clamped = clampMonthDay(baseDate.getFullYear() + value, baseDate.getMonth(), baseDate.getDate());
    clamped.setHours(
      baseDate.getHours(),
      baseDate.getMinutes(),
      baseDate.getSeconds(),
      baseDate.getMilliseconds()
    );
    return clamped;
  }
  return result;
}

/**
 * Next monthly occurrence on monthDay, strictly after fromDay.
 */
export function nextMonthDayAfter(
  fromDay: Date,
  monthDay: number,
  intervalMonths: number = 1
): Date {
  const day = Math.max(1, Math.min(31, monthDay));
  let year = fromDay.getFullYear();
  let month = fromDay.getMonth();

  // Try current month first if still ahead
  let candidate = clampMonthDay(year, month, day);
  if (candidate > startOfDay(fromDay)) {
    return candidate;
  }

  // Advance by intervalMonths until after fromDay
  do {
    month += intervalMonths;
    while (month > 11) {
      month -= 12;
      year += 1;
    }
    candidate = clampMonthDay(year, month, day);
  } while (candidate <= startOfDay(fromDay));

  return candidate;
}

const dayBoundsCache = new Map<string, readonly [number, number]>();

/** Local midnight bounds `[startMs, nextMidnightMs)` for a YYYY-MM-DD calendar date. */
export function getDayBoundsMs(dateStr: string): readonly [number, number] {
  const cached = dayBoundsCache.get(dateStr);
  if (cached) return cached;
  const start = parseDate(dateStr);
  const startMs = start.getTime();
  const next = new Date(start);
  next.setDate(next.getDate() + 1);
  const endMs = next.getTime();
  const bounds = [startMs, endMs] as const;
  if (dayBoundsCache.size > 512) dayBoundsCache.clear();
  dayBoundsCache.set(dateStr, bounds);
  return bounds;
}

export function getDaysDifference(dueAtStr: string, referenceDate: Date = new Date()): number {
  return localDaysBetween(startOfDay(referenceDate), parseDate(getDueDatePart(dueAtStr)));
}

export function getTaskUrgency(
  dueAtStr: string | null | undefined,
  referenceDate: Date = new Date()
): TaskUrgency {
  if (!dueAtStr) return 'none';

  const diff = getDaysDifference(dueAtStr, referenceDate);
  if (diff < 0) return 'overdue';
  if (diff === 0) return 'due_today';
  if (diff <= 3) return 'upcoming';
  return 'later';
}

/**
 * Timestamp to record in `completionHistory` when completing an occurrence on `dateStr`.
 * Uses `now` when `dateStr` is today, otherwise local noon on `dateStr` so timezone roundtrips stay on the same day.
 */
export function completionTimestampForDate(dateStr: string, now: number = Date.now()): number {
  if (formatDate(new Date(now)) === dateStr) return now;
  const d = parseDate(dateStr);
  d.setHours(12, 0, 0, 0);
  return d.getTime();
}

export function formatExpandedElapsed(days: number): string {
  if (days <= 0) return 'Done today';
  if (days === 1) return 'Last done yesterday';
  if (days < 60) return `Last done ${days} days ago`;
  if (days < 365) {
    const months = Math.max(1, Math.round(days / 30.4375));
    return `Last done ${months} ${months === 1 ? 'month' : 'months'} ago`;
  }
  const years = (days / 365).toFixed(1).replace(/\.0$/, '');
  return `Last done ${years} ${years === '1' ? 'year' : 'years'} ago`;
}

export function formatDurationSpan(days: number): string {
  if (days <= 1) return '1 day';
  if (days < 60) return `${days} days`;
  if (days < 365) {
    const months = Math.max(1, Math.round(days / 30.4375));
    return `${months} ${months === 1 ? 'month' : 'months'}`;
  }
  const years = (days / 365).toFixed(1).replace(/\.0$/, '');
  return `${years} ${years === '1' ? 'year' : 'years'}`;
}

export const MONTH_SHORT = [
  '',
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

export function formatShortMonthDay(date: Date, referenceYear: number): string {
  const base = `${MONTH_SHORT[date.getMonth() + 1]} ${date.getDate()}`;
  return date.getFullYear() === referenceYear ? base : `${base}, ${date.getFullYear()}`;
}

export function formatShortSnoozeDate(dateStr: string, now: Date = new Date()): string {
  return formatShortMonthDay(parseDate(dateStr), startOfDay(now).getFullYear());
}
