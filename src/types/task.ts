import type { SyncedPrefs } from '../prefs/prefs';

export type RecurrenceType = 'after_completion' | 'fixed_interval' | 'annual_window';

export type IntervalUnit = 'days' | 'weeks' | 'months' | 'years';

/** 0 = Sunday … 6 = Saturday (matches Date#getDay). */
export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;

export type TaskPriority = 'high' | 'medium' | 'low' | 'none';

export type TaskUrgency = 'overdue' | 'due_today' | 'upcoming' | 'later' | 'none';

export const WEEKDAY_LABELS: Record<Weekday, string> = {
  0: 'Sun',
  1: 'Mon',
  2: 'Tue',
  3: 'Wed',
  4: 'Thu',
  5: 'Fri',
  6: 'Sat',
};

export interface AnnualWindow {
  /** 1..12 */
  startMonth: number;
  /** 1..31 (clamped to actual month length for a given year) */
  startDay: number;
  /** 1..12 */
  endMonth: number;
  /** 1..31 (clamped to actual month length; 29 for Feb handles leap years) */
  endDay: number;
}

export interface RecurrenceRule {
  type: RecurrenceType;
  intervalValue: number;
  /** Optional upper bound (>= intervalValue) defining an approximate min–max window. */
  maxIntervalValue?: number | null;
  intervalUnit: IntervalUnit;
  /** Recurring calendar date windows (MM-DD to MM-DD) when type === 'annual_window'. */
  annualWindows?: AnnualWindow[];
  weekdays?: Weekday[];
  monthDay?: number;
  endOnDate?: string | null;
  endAfterCount?: number | null;
}

export interface RecurrenceScheduleSegment {
  /** Inclusive start date (YYYY-MM-DD) of this historical schedule segment. */
  startDate: string;
  /** Inclusive end date (YYYY-MM-DD) of this historical schedule segment. */
  endDate: string;
  /** The recurrence rule that was active during [startDate, endDate]. */
  recurrence: RecurrenceRule;
}

export interface Subtask {
  id: string;
  title: string;
  completed: boolean;
}

export interface Task {
  id: string;
  title: string;
  notes?: string;
  /** Local calendar due date (`YYYY-MM-DD`), or null for undated tasks. */
  dueAt?: string | null;
  /** Far-future / uncommitted task belonging in the Someday view. Always undated and non-recurring. */
  someday?: boolean;
  /** Inception/start date (YYYY-MM-DD) of the recurring schedule. Preserved across occurrence completions and skips. */
  startDate?: string | null;
  /**
   * First day an approximate min–max window opens when nothing has been completed yet (YYYY-MM-DD).
   * A completion overrides it until that completion is removed. Absent on older tasks.
   */
  firstOpenDate?: string | null;
  /**
   * Local calendar date (YYYY-MM-DD) until which a recurring routine is snoozed (exclusive: active while today < snoozedUntil).
   * Null is an explicit clear; undefined means unset/unknown by older clients.
   */
  snoozedUntil?: string | null;
  /**
   * Local calendar date (YYYY-MM-DD) when a fixed recurring pause began (inclusive start of [snoozedFrom, snoozedUntil)).
   * Absent or null on non-fixed tasks.
   */
  snoozedFrom?: string | null;
  /** @deprecated Priority UI has been removed. Field retained for sync schema compatibility. */
  priority?: TaskPriority;
  /** @deprecated Pinned UI has been removed. Field retained for sync schema compatibility. */
  pinned?: boolean;
  /** @deprecated Tags UI has been removed. Field retained for sync schema compatibility. */
  tags?: string[];
  /** @deprecated Subtasks UI has been removed. Field retained for sync schema compatibility. */
  subtasks?: Subtask[];
  recurrence?: RecurrenceRule | null;
  completedAt?: number | null;
  completionHistory: number[];
  /** Completion timestamps explicitly deleted by the user (CRDT tombstones subtracted during merge). */
  removedCompletions?: number[];
  /** Local calendar dates (YYYY-MM-DD) where scheduled occurrences were skipped. */
  skippedDates?: string[];
  /** Skipped dates explicitly restored/unskipped (CRDT tombstones subtracted during merge). */
  removedSkippedDates?: string[];
  /** Per-date LWW timestamps (epoch ms) for skipped/unskipped state changes on YYYY-MM-DD keys. */
  skippedDateUpdatedAt?: Record<string, number>;
  /** Single-occurrence date overrides: original scheduled date (YYYY-MM-DD) -> target date (YYYY-MM-DD). */
  rescheduledDates?: Record<string, string>;
  /** Per-original-date LWW timestamps (epoch ms) for `rescheduledDates` sets and clears on `YYYY-MM-DD` keys. */
  rescheduledDatesUpdatedAt?: Record<string, number>;
  /** Prior schedule segments preserved when a recurring task's schedule was moved. */
  scheduleHistory?: RecurrenceScheduleSegment[];
  /** Epoch ms timestamp of the last atomic schedule mutation (`recurrence`, `startDate`, `scheduleHistory`, schedule `dueAt`). */
  scheduleUpdatedAt?: number;
  sortOrder?: number;
  /** Per-date manual sortOrder overrides for fixed-interval recurring tasks (`YYYY-MM-DD` -> sortOrder). */
  sortOrderByDate?: Record<string, number>;
  /** Per-date LWW timestamps (epoch ms) for `sortOrderByDate` entries (sets and clears) on `YYYY-MM-DD` keys. */
  sortOrderByDateUpdatedAt?: Record<string, number>;
  createdAt: number;
  updatedAt: number;
  deletedAt?: number | null;
}

export interface SyncData {
  version: number;
  exportedAt: number;
  /** Epoch ms watermark: soft-delete tombstones with deletedAt <= this value have been pruned. */
  tombstonesPrunedBefore?: number;
  tasks: Task[];
  prefs?: SyncedPrefs;
}

export type TaskInput = Omit<
  Task,
  'id' | 'createdAt' | 'updatedAt' | 'completionHistory' | 'completedAt'
> & {
  id?: string;
  completedAt?: number | null;
  completionHistory?: number[];
};

type WindowStage =
  | 'before_min'
  | 'snoozed'
  | 'in_window'
  | 'not_done_yet'
  | 'at_or_past_max'
  | 'stopped';

export interface WindowProgress {
  stage: WindowStage;
  /** True while this routine is actionable in the Custom view's Recurring (or Overdue) section. */
  visibleInCustom: boolean;
  sortScore: number;
  /** 0..1 clockwise fill amount for the radial progress ring (steady, no pulsing). */
  ringFill: number;
  /** 0..1 escalation past max for smooth orange -> red color blending. */
  overdueIntensity: number;
  elapsedDays: number | null;
  minDays: number;
  maxDays: number;
  lastDoneMs: number | null;
  doneToday: boolean;
  detailLabel: string;
  /** Days until the window opens (> 0 when before_min/snoozed, 0 when open/active/overdue, null when not_done_yet or stopped). */
  daysUntilOpen: number | null;
  /** Days remaining before overdue (> 0 while before_min/in_window, 0 on max/last day, < 0 when overdue, null when not_done_yet or stopped). */
  daysUntilMax: number | null;
  /** Local YYYY-MM-DD when a waiting window next opens (annual seasons, approximate first-open dates, and snooze dates). */
  nextOpenDateStr: string | null;
  /** Active snooze boundary (YYYY-MM-DD) when stage === 'snoozed', otherwise null. */
  snoozedUntil: string | null;
}

export interface NextWindowRange {
  startStr: string;
  endStr: string;
  annualWindow?: AnnualWindow;
  snoozeClipped?: boolean;
  endClipped?: boolean;
}
