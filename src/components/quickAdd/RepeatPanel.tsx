import { useEffect, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from 'react';
import { BellOff, Moon, Trash2 } from 'lucide-react';
import type { IntervalUnit, RecurrenceType, Weekday } from '../../types/task';
import { WEEKDAY_LABELS } from '../../types/task';
import {
  ANNUAL_MONTH_SHORT,
  annualWindowsEqual,
  completionTimestampForDate,
  daysInAnnualMonth,
  formatDate,
  formatRecurrenceLabel,
  formatShortSnoozeDate,
  getSeasonPresets,
  isYearWrapAnnualWindow,
  parseDate,
  startOfDay,
} from '../../domain/recurrence';
import { usePrefs } from '../../prefs/prefs';

export type EndMode = 'never' | 'on_date' | 'after_count';

const ALL_MONTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const;

export interface RepeatPanelProps {
  recurrenceType: RecurrenceType;
  intervalValue: number;
  setIntervalValue: (value: number) => void;
  maxIntervalValue: number;
  setMaxIntervalValue: (value: number) => void;
  minInput: string;
  setMinInput: (value: string) => void;
  maxInput: string;
  setMaxInput: (value: string) => void;
  intervalUnit: IntervalUnit;
  setIntervalUnit: (unit: IntervalUnit) => void;
  weekdays: Weekday[];
  toggleWeekday: (day: Weekday) => void;
  useMonthDay: boolean;
  setUseMonthDay: (checked: boolean) => void;
  monthDay: number;
  setMonthDay: (day: number) => void;
  setWeekdays: (days: Weekday[]) => void;
  annualStartMonth: number;
  setAnnualStartMonth: (month: number) => void;
  annualStartDay: number;
  setAnnualStartDay: (day: number) => void;
  annualEndMonth: number;
  setAnnualEndMonth: (month: number) => void;
  annualEndDay: number;
  setAnnualEndDay: (day: number) => void;
  endMode: EndMode;
  setEndMode: (mode: EndMode) => void;
  endOnDate: string;
  setEndOnDate: (date: string) => void;
  endAfterCount: string;
  setEndAfterCount: (count: string) => void;
  initialTaskId?: string;
  todayStr: string;
  localHistory: number[];
  setLocalHistory: Dispatch<SetStateAction<number[]>>;
  historySectionRef: RefObject<HTMLDivElement | null>;
  onLogCompletionDate?: (taskId: string, dateStr: string) => Promise<void> | void;
  onRemoveCompletionTimestamp?: (taskId: string, timestamp: number) => Promise<void> | void;
  localSkippedDates?: string[];
  setLocalSkippedDates?: Dispatch<SetStateAction<string[]>>;
  onUnskipOccurrence?: (taskId: string, dateStr: string) => Promise<void> | void;
  snoozedUntil?: string | null;
  onOpenSnoozeMenu?: (anchorRect: DOMRect) => void;
  onClearSnooze?: () => void;
}

/**
 * Recurrence editor panel rendered inside QuickAddSheet for both fixed-interval
 * calendar repeats and approximate min–max periodic routines (with completion history).
 */
export function RepeatPanel({
  recurrenceType,
  intervalValue,
  setIntervalValue,
  setMaxIntervalValue,
  minInput,
  setMinInput,
  maxInput,
  setMaxInput,
  intervalUnit,
  setIntervalUnit,
  weekdays,
  toggleWeekday,
  useMonthDay,
  setUseMonthDay,
  monthDay,
  setMonthDay,
  setWeekdays,
  annualStartMonth,
  setAnnualStartMonth,
  annualStartDay,
  setAnnualStartDay,
  annualEndMonth,
  setAnnualEndMonth,
  annualEndDay,
  setAnnualEndDay,
  endMode,
  setEndMode,
  endOnDate,
  setEndOnDate,
  endAfterCount,
  setEndAfterCount,
  initialTaskId,
  todayStr,
  localHistory,
  setLocalHistory,
  historySectionRef,
  onLogCompletionDate,
  onRemoveCompletionTimestamp,
  localSkippedDates,
  setLocalSkippedDates,
  onUnskipOccurrence,
  snoozedUntil,
  onOpenSnoozeMenu,
  onClearSnooze,
}: RepeatPanelProps) {
  const [prefs] = usePrefs();
  const weekDaysOrder = Array.from(
    { length: 7 },
    (_, i) => (((prefs.weekStart ?? 0) + i) % 7) as Weekday
  );
  const [monthDayInput, setMonthDayInput] = useState(String(monthDay));
  useEffect(() => {
    setMonthDayInput(String(monthDay));
  }, [monthDay]);
  const logDateInputRef = useRef<HTMLInputElement>(null);
  const openLogDatePicker = () => {
    const input = logDateInputRef.current;
    if (!input) return;
    if (typeof input.showPicker === 'function') {
      try {
        input.showPicker();
        return;
      } catch {
        /* Fall back to focus + click */
      }
    }
    input.focus({ preventScroll: true });
    input.click();
  };
  const seasonPresets = getSeasonPresets(prefs.hemisphere);
  const currentAnnualWindow = {
    startMonth: annualStartMonth,
    startDay: annualStartDay,
    endMonth: annualEndMonth,
    endDay: annualEndDay,
  };
  const startMonthDays = daysInAnnualMonth(annualStartMonth);
  const endMonthDays = daysInAnnualMonth(annualEndMonth);

  const sortedDesc = [...localHistory].sort((a, b) => b - a);
  const count = sortedDesc.length;
  let avgText = '';
  if (count >= 2 && recurrenceType === 'after_completion') {
    const firstDay = startOfDay(new Date(sortedDesc[count - 1]));
    const lastDay = startOfDay(new Date(sortedDesc[0]));
    const span = Math.max(0, Math.round((lastDay.getTime() - firstDay.getTime()) / 86400000));
    const avg = Math.round(span / (count - 1));
    avgText = ` · Avg every ${avg}d`;
  }

  return (
    <div className="px-4 pb-4 space-y-3.5 border-t border-line/80 pt-3">
      <div className="space-y-3.5 p-3.5 sm:p-4 rounded-2xl bg-sidebar/60 border border-line">
        {recurrenceType === 'fixed_interval' ? (
          <>
            {/* Repeat Every & Unit at the top */}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="repeat-interval-input"
                  className="block text-base sm:text-[17px] font-bold text-ink mb-1"
                >
                  Repeat Every
                </label>
                <input
                  id="repeat-interval-input"
                  type="number"
                  min="1"
                  max="999"
                  value={minInput}
                  onChange={(e) => {
                    const v = e.target.value;
                    setMinInput(v);
                    const n = parseInt(v, 10);
                    if (!Number.isNaN(n) && n >= 1) {
                      setIntervalValue(Math.min(999, n));
                    }
                  }}
                  onBlur={() => setMinInput(String(intervalValue))}
                  className="w-full h-11 sm:h-12 px-3.5 bg-elevated border border-line rounded-xl text-ink text-lg sm:text-xl font-bold outline-none focus:border-accent focus:ring-1 focus:ring-accent transition-colors"
                />
              </div>
              <div>
                <label
                  htmlFor="repeat-unit-select"
                  className="block text-base sm:text-[17px] font-bold text-ink mb-1"
                >
                  Unit
                </label>
                <select
                  id="repeat-unit-select"
                  value={intervalUnit}
                  onChange={(e) => {
                    const u = e.target.value as IntervalUnit;
                    setIntervalUnit(u);
                    if (u !== 'weeks') setWeekdays([]);
                    if (u !== 'months') setUseMonthDay(false);
                  }}
                  className="w-full h-11 sm:h-12 px-3.5 bg-elevated border border-line rounded-xl text-ink text-lg sm:text-xl font-bold outline-none focus:border-accent focus:ring-1 focus:ring-accent transition-colors cursor-pointer"
                >
                  <option value="days">Days</option>
                  <option value="weeks">Weeks</option>
                  <option value="months">Months</option>
                  <option value="years">Years</option>
                </select>
              </div>
            </div>

            {/* Weekdays selection (for Weeks, or quick M/W/F pick when every 1 day) */}
            {(intervalUnit === 'weeks' || (intervalUnit === 'days' && intervalValue === 1)) && (
              <div>
                <label className="block text-base sm:text-[17px] font-bold text-ink mb-1.5">
                  On Weekdays (Optional)
                </label>
                <div className="grid grid-cols-7 gap-1.5">
                  {weekDaysOrder.map((d) => {
                    const sel = weekdays.includes(d);
                    return (
                      <button
                        key={d}
                        type="button"
                        aria-pressed={sel}
                        onClick={() => toggleWeekday(d)}
                        className={`h-10 sm:h-11 rounded-xl text-sm sm:text-base font-bold border transition-all flex items-center justify-center cursor-pointer ${
                          sel
                            ? 'bg-accent text-white border-accent shadow-sm shadow-accent/25 ring-1 ring-accent'
                            : 'bg-elevated text-ink border-line hover:bg-hover active:scale-95'
                        }`}
                      >
                        {WEEKDAY_LABELS[d]}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Month Day selection */}
            {intervalUnit === 'months' && (
              <div className="flex flex-wrap items-center gap-3 p-3 rounded-xl bg-elevated border border-line">
                <label className="inline-flex items-center gap-2.5 text-base sm:text-[17px] font-semibold text-ink cursor-pointer">
                  <input
                    type="checkbox"
                    checked={useMonthDay}
                    onChange={(e) => setUseMonthDay(e.target.checked)}
                    className="w-5 h-5 rounded border-line accent-accent cursor-pointer"
                  />
                  On Day of Month
                </label>
                {useMonthDay && (
                  <div className="inline-flex items-center gap-2">
                    <input
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      value={monthDayInput}
                      aria-label="Day of month"
                      onChange={(e) => {
                        const raw = e.target.value;
                        setMonthDayInput(raw);
                        const trimmed = raw.trim();
                        if (/^\d+$/.test(trimmed)) {
                          const parsed = parseInt(trimmed, 10);
                          if (parsed >= 1 && parsed <= 31) {
                            setMonthDay(parsed);
                          }
                        }
                      }}
                      onBlur={() => {
                        const parsed = parseInt(monthDayInput.trim(), 10);
                        const clamped = Number.isNaN(parsed)
                          ? 1
                          : Math.min(31, Math.max(1, parsed));
                        setMonthDay(clamped);
                        setMonthDayInput(String(clamped));
                      }}
                      className="w-20 h-10 px-3 bg-sidebar border border-line rounded-xl text-ink text-base sm:text-lg font-bold outline-none focus:border-accent focus:ring-1 focus:ring-accent"
                    />
                    <span className="text-sm sm:text-base text-ink/90 font-medium">
                      of each month
                    </span>
                  </div>
                )}
              </div>
            )}

            {/* End Recurrence Selection */}
            <div className="pt-2 border-t border-line/80">
              <label
                htmlFor="end-mode-select"
                className="block text-base sm:text-[17px] font-bold text-ink mb-1"
              >
                Ends
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 items-center">
                <select
                  id="end-mode-select"
                  value={endMode}
                  onChange={(e) => {
                    const mode = e.target.value as EndMode;
                    setEndMode(mode);
                    if (mode === 'never') {
                      setEndOnDate('');
                      setEndAfterCount('');
                    }
                  }}
                  className="w-full h-11 sm:h-12 px-3.5 bg-elevated border border-line rounded-xl text-ink text-base sm:text-[17px] font-semibold outline-none focus:border-accent focus:ring-1 focus:ring-accent transition-colors cursor-pointer"
                >
                  <option value="never">Never (repeats indefinitely)</option>
                  <option value="on_date">On specific date</option>
                  <option value="after_count">After number of occurrences</option>
                </select>

                {endMode === 'on_date' && (
                  <input
                    id="end-on-date-input"
                    type="date"
                    aria-label="End date"
                    value={endOnDate}
                    onChange={(e) => setEndOnDate(e.target.value)}
                    className="w-full h-11 sm:h-12 px-3.5 bg-elevated border border-line rounded-xl text-ink text-base sm:text-[17px] font-semibold outline-none focus:border-accent focus:ring-1 focus:ring-accent"
                  />
                )}

                {endMode === 'after_count' && (
                  <div className="flex items-center gap-2">
                    <input
                      id="end-after-count-input"
                      type="number"
                      min="1"
                      aria-label="Number of occurrences"
                      placeholder="e.g. 10"
                      value={endAfterCount}
                      onChange={(e) => setEndAfterCount(e.target.value)}
                      className="w-28 h-11 sm:h-12 px-3.5 bg-elevated border border-line rounded-xl text-ink text-base sm:text-[17px] font-semibold outline-none focus:border-accent focus:ring-1 focus:ring-accent"
                    />
                    <span className="text-sm sm:text-base font-semibold text-ink/80">
                      occurrences
                    </span>
                  </div>
                )}
              </div>
            </div>

            {initialTaskId && localSkippedDates && localSkippedDates.length > 0 && (
              <div data-testid="skipped-dates-panel" className="pt-2 border-t border-line/80 space-y-1.5">
                <div className="text-xs font-semibold text-secondary">
                  {`Skipped (${localSkippedDates.length})`}
                </div>
                <ul className="max-h-28 overflow-y-auto space-y-1 pr-1">
                  {[...localSkippedDates]
                    .sort((a, b) => b.localeCompare(a))
                    .map((dStr) => (
                      <li
                        key={dStr}
                        className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-elevated border border-line/70 text-sm text-ink"
                      >
                        <span>
                          {parseDate(dStr).toLocaleDateString(undefined, {
                            month: 'short',
                            day: 'numeric',
                            year: 'numeric',
                          })}
                        </span>
                        {onUnskipOccurrence && (
                          <button
                            type="button"
                            aria-label={`Unskip ${dStr}`}
                            onClick={() => {
                              setLocalSkippedDates?.((prev) => prev.filter((d) => d !== dStr));
                              void onUnskipOccurrence(initialTaskId, dStr);
                            }}
                            className="px-2 py-0.5 text-xs font-semibold text-accent hover:text-accent-hover hover:bg-accent-soft/60 rounded cursor-pointer"
                          >
                            Unskip
                          </button>
                        )}
                      </li>
                    ))}
                </ul>
              </div>
            )}
          </>
        ) : (
          <>
            {recurrenceType === 'annual_window' ? (
              <>
                <fieldset className="space-y-1.5">
                  <legend className="block text-sm sm:text-base font-bold text-ink mb-1">
                    Quick season
                  </legend>
                  <div className="grid grid-cols-4 gap-1.5">
                    {seasonPresets.map((preset) => {
                      const active = annualWindowsEqual(currentAnnualWindow, preset.window);
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          aria-pressed={active}
                          onClick={() => {
                            setAnnualStartMonth(preset.window.startMonth);
                            setAnnualStartDay(preset.window.startDay);
                            setAnnualEndMonth(preset.window.endMonth);
                            setAnnualEndDay(preset.window.endDay);
                          }}
                          className={`h-11 rounded-xl text-sm sm:text-base font-bold border transition-all flex items-center justify-center cursor-pointer ${
                            active
                              ? 'bg-accent text-white border-accent shadow-sm shadow-accent/25 ring-1 ring-accent'
                              : 'bg-elevated text-ink border-line hover:bg-hover active:scale-95'
                          }`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>
                </fieldset>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <div className="grid grid-cols-[1fr_5rem] gap-2">
                      <div>
                        <label
                          htmlFor="annual-start-month"
                          className="block text-sm sm:text-base font-bold text-ink mb-1"
                        >
                          From month
                        </label>
                        <select
                          id="annual-start-month"
                          value={annualStartMonth}
                          onChange={(e) => {
                            const nextMonth = parseInt(e.target.value, 10) || 1;
                            const nextMax = daysInAnnualMonth(nextMonth);
                            const wasSingleFullMonth =
                              annualStartMonth === annualEndMonth &&
                              annualStartDay === 1 &&
                              annualEndDay >= daysInAnnualMonth(annualEndMonth);
                            setAnnualStartMonth(nextMonth);
                            if (wasSingleFullMonth) {
                              setAnnualStartDay(1);
                              setAnnualEndMonth(nextMonth);
                              setAnnualEndDay(nextMax);
                            } else {
                              setAnnualStartDay(Math.min(annualStartDay, nextMax));
                            }
                          }}
                          className="w-full h-11 sm:h-12 px-3 bg-elevated border border-line rounded-xl text-ink text-base sm:text-lg font-bold outline-none focus:border-accent focus:ring-1 focus:ring-accent transition-colors cursor-pointer"
                        >
                          {ALL_MONTHS.map((m) => (
                            <option key={m} value={m}>
                              {ANNUAL_MONTH_SHORT[m]}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label
                          htmlFor="annual-start-day"
                          className="block text-sm sm:text-base font-bold text-ink mb-1"
                        >
                          Day
                        </label>
                        <select
                          id="annual-start-day"
                          value={Math.min(annualStartDay, startMonthDays)}
                          onChange={(e) => setAnnualStartDay(parseInt(e.target.value, 10) || 1)}
                          className="w-full h-11 sm:h-12 px-2.5 bg-elevated border border-line rounded-xl text-ink text-base sm:text-lg font-bold outline-none focus:border-accent focus:ring-1 focus:ring-accent transition-colors cursor-pointer tabular-nums"
                        >
                          {Array.from({ length: startMonthDays }, (_, idx) => idx + 1).map((d) => (
                            <option key={d} value={d}>
                              {d}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  </div>

                  <div>
                    <div className="grid grid-cols-[1fr_5rem] gap-2">
                      <div>
                        <label
                          htmlFor="annual-end-month"
                          className="block text-sm sm:text-base font-bold text-ink mb-1"
                        >
                          To month
                        </label>
                        <select
                          id="annual-end-month"
                          value={annualEndMonth}
                          onChange={(e) => {
                            const nextMonth = parseInt(e.target.value, 10) || 1;
                            const nextMax = daysInAnnualMonth(nextMonth);
                            const wasEndOfMonth = annualEndDay >= daysInAnnualMonth(annualEndMonth);
                            setAnnualEndMonth(nextMonth);
                            setAnnualEndDay(wasEndOfMonth ? nextMax : Math.min(annualEndDay, nextMax));
                          }}
                          className="w-full h-11 sm:h-12 px-3 bg-elevated border border-line rounded-xl text-ink text-base sm:text-lg font-bold outline-none focus:border-accent focus:ring-1 focus:ring-accent transition-colors cursor-pointer"
                        >
                          {ALL_MONTHS.map((m) => (
                            <option key={m} value={m}>
                              {ANNUAL_MONTH_SHORT[m]}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label
                          htmlFor="annual-end-day"
                          className="block text-sm sm:text-base font-bold text-ink mb-1"
                        >
                          Day
                        </label>
                        <select
                          id="annual-end-day"
                          value={Math.min(annualEndDay, endMonthDays)}
                          onChange={(e) => setAnnualEndDay(parseInt(e.target.value, 10) || 1)}
                          className="w-full h-11 sm:h-12 px-2.5 bg-elevated border border-line rounded-xl text-ink text-base sm:text-lg font-bold outline-none focus:border-accent focus:ring-1 focus:ring-accent transition-colors cursor-pointer tabular-nums"
                        >
                          {Array.from({ length: endMonthDays }, (_, idx) => idx + 1).map((d) => (
                            <option key={d} value={d}>
                              {d}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  </div>
                </div>

                <p
                  data-testid="annual-window-preview"
                  className="text-xs sm:text-sm font-medium text-secondary"
                >
                  {formatRecurrenceLabel({
                    type: 'annual_window',
                    intervalValue: 1,
                    intervalUnit: 'years',
                    annualWindows: [currentAnnualWindow],
                  })}
                  {isYearWrapAnnualWindow(currentAnnualWindow) ? ' (spans New Year)' : ''}
                </p>
              </>
            ) : (
              <>
                {/* Approximately: Min, Max, Unit */}
                <div className="grid grid-cols-3 gap-2.5">
                  <div>
                    <label
                      htmlFor="repeat-min-input"
                      className="block text-sm sm:text-base font-bold text-ink mb-1"
                    >
                      Min
                    </label>
                    <input
                      id="repeat-min-input"
                      type="number"
                      inputMode="numeric"
                      min="1"
                      max="999"
                      value={minInput}
                      onChange={(e) => {
                        const v = e.target.value;
                        setMinInput(v);
                        const n = parseInt(v, 10);
                        if (!Number.isNaN(n) && n >= 1) {
                          setIntervalValue(Math.min(999, n));
                        }
                      }}
                      onBlur={() => {
                        const trimmed = minInput.trim();
                        if (!trimmed) return;
                        const n = parseInt(trimmed, 10);
                        const clampedMin = Number.isNaN(n) ? 1 : Math.min(999, Math.max(1, n));
                        setIntervalValue(clampedMin);
                        setMinInput(String(clampedMin));
                        const maxTrimmed = maxInput.trim();
                        if (maxTrimmed) {
                          const maxNum = parseInt(maxTrimmed, 10);
                          if (Number.isNaN(maxNum) || maxNum < clampedMin) {
                            setMaxIntervalValue(clampedMin);
                            setMaxInput(String(clampedMin));
                          }
                        }
                      }}
                      className="w-full h-11 sm:h-12 px-3 bg-elevated border border-line rounded-xl text-ink text-lg sm:text-xl font-bold outline-none focus:border-accent focus:ring-1 focus:ring-accent transition-colors"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="repeat-max-input"
                      className="block text-sm sm:text-base font-bold text-ink mb-1"
                    >
                      Max
                    </label>
                    <input
                      id="repeat-max-input"
                      type="number"
                      inputMode="numeric"
                      min={minInput.trim() ? intervalValue : 1}
                      max="999"
                      value={maxInput}
                      onChange={(e) => {
                        const v = e.target.value;
                        setMaxInput(v);
                        const n = parseInt(v, 10);
                        if (!Number.isNaN(n) && n >= 1) {
                          const floor = minInput.trim() ? intervalValue : 1;
                          setMaxIntervalValue(Math.min(999, Math.max(floor, n)));
                        }
                      }}
                      onBlur={() => {
                        const trimmed = maxInput.trim();
                        if (!trimmed) return;
                        const n = parseInt(trimmed, 10);
                        const floor = minInput.trim() ? intervalValue : 1;
                        const clamped = Number.isNaN(n) ? floor : Math.min(999, Math.max(floor, n));
                        setMaxIntervalValue(clamped);
                        setMaxInput(String(clamped));
                      }}
                      className="w-full h-11 sm:h-12 px-3 bg-elevated border border-line rounded-xl text-ink text-lg sm:text-xl font-bold outline-none focus:border-accent focus:ring-1 focus:ring-accent transition-colors"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="repeat-unit-select"
                      className="block text-sm sm:text-base font-bold text-ink mb-1"
                    >
                      Unit
                    </label>
                    <select
                      id="repeat-unit-select"
                      value={intervalUnit}
                      onChange={(e) => setIntervalUnit(e.target.value as IntervalUnit)}
                      className="w-full h-11 sm:h-12 px-2.5 bg-elevated border border-line rounded-xl text-ink text-base sm:text-lg font-bold outline-none focus:border-accent focus:ring-1 focus:ring-accent transition-colors cursor-pointer"
                    >
                      <option value="days">Days</option>
                      <option value="weeks">Weeks</option>
                      <option value="months">Months</option>
                      <option value="years">Years</option>
                    </select>
                  </div>
                </div>
              </>
            )}

            {/* Ends (Never or On specific date) */}
            <div className="pt-2 border-t border-line/80">
              <label
                htmlFor="end-mode-select"
                className="block text-base sm:text-[17px] font-bold text-ink mb-1"
              >
                Ends
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 items-center">
                <select
                  id="end-mode-select"
                  value={endMode === 'on_date' ? 'on_date' : 'never'}
                  onChange={(e) => {
                    const mode = e.target.value as 'never' | 'on_date';
                    setEndMode(mode);
                    if (mode === 'never') {
                      setEndOnDate('');
                    }
                  }}
                  className="w-full h-11 sm:h-12 px-3.5 bg-elevated border border-line rounded-xl text-ink text-base sm:text-[17px] font-semibold outline-none focus:border-accent focus:ring-1 focus:ring-accent transition-colors cursor-pointer"
                >
                  <option value="never">Never (repeats indefinitely)</option>
                  <option value="on_date">On specific date</option>
                </select>

                {endMode === 'on_date' && (
                  <input
                    id="end-on-date-input"
                    type="date"
                    aria-label="End date"
                    value={endOnDate}
                    onChange={(e) => setEndOnDate(e.target.value)}
                    className="w-full h-11 sm:h-12 px-3.5 bg-elevated border border-line rounded-xl text-ink text-base sm:text-[17px] font-semibold outline-none focus:border-accent focus:ring-1 focus:ring-accent"
                  />
                )}
              </div>
            </div>

            {/* Completion History Panel (when editing) */}
            {initialTaskId && (
              <div
                ref={historySectionRef}
                data-testid="completion-history-panel"
                className="pt-2.5 border-t border-line/80 space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs sm:text-sm font-semibold text-secondary">
                    {`Done ${count} ${count === 1 ? 'time' : 'times'}${avgText}`}
                  </div>
                  {onLogCompletionDate && (
                    <>
                      <button
                        type="button"
                        onClick={openLogDatePicker}
                        className="inline-flex items-center gap-1 text-xs sm:text-sm font-semibold text-accent hover:text-accent-hover cursor-pointer px-2 py-1 rounded-lg hover:bg-accent-soft/60"
                      >
                        + Log date
                      </button>
                      <input
                        ref={logDateInputRef}
                        type="date"
                        aria-label="Log past completion date"
                        tabIndex={-1}
                        max={todayStr}
                        value=""
                        onChange={(e) => {
                          const val = e.target.value;
                          if (!val) return;
                          const ts = completionTimestampForDate(val);
                          setLocalHistory((prev) =>
                            prev.some((p) => formatDate(new Date(p)) === val)
                              ? prev
                              : [...prev, ts].sort((a, b) => a - b)
                          );
                          void onLogCompletionDate(initialTaskId, val);
                        }}
                        className="sr-only"
                      />
                    </>
                  )}
                </div>

                {sortedDesc.length > 0 && (
                  <ul className="max-h-36 overflow-y-auto space-y-1 pr-1">
                    {sortedDesc.map((ts) => {
                      const dStr = formatDate(new Date(ts));
                      const label =
                        dStr === todayStr
                          ? 'Today'
                          : parseDate(dStr).toLocaleDateString(undefined, {
                              month: 'short',
                              day: 'numeric',
                              year: 'numeric',
                            });
                      return (
                        <li
                          key={ts}
                          className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-elevated border border-line/70 text-sm text-ink"
                        >
                          <span>{label}</span>
                          {onRemoveCompletionTimestamp && (
                            <button
                              type="button"
                              aria-label={`Remove completion on ${dStr}`}
                              onClick={() => {
                                setLocalHistory((prev) => prev.filter((p) => p !== ts));
                                void onRemoveCompletionTimestamp(initialTaskId, ts);
                              }}
                              className="p-1 text-muted hover:text-red-500 rounded cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            )}
          </>
        )}

        {initialTaskId && onOpenSnoozeMenu && (
          <div className="pt-2 border-t border-line/80 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Moon className="w-4 h-4 text-indigo-500 shrink-0" />
              <span className="text-sm font-semibold text-ink truncate">
                {snoozedUntil && snoozedUntil > todayStr
                  ? `Snoozed until ${formatShortSnoozeDate(snoozedUntil, parseDate(todayStr))}`
                  : 'Snooze'}
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                data-testid="repeat-panel-snooze-btn"
                onClick={(e) => onOpenSnoozeMenu(e.currentTarget.getBoundingClientRect())}
                className="px-2.5 py-1 rounded-lg text-xs sm:text-sm font-semibold text-indigo-600 dark:text-indigo-300 bg-indigo-500/10 hover:bg-indigo-500/20 transition-colors cursor-pointer"
              >
                {snoozedUntil && snoozedUntil > todayStr ? 'Change' : 'Snooze until…'}
              </button>
              {snoozedUntil && snoozedUntil > todayStr && onClearSnooze && (
                <button
                  type="button"
                  onClick={onClearSnooze}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs sm:text-sm font-semibold text-secondary hover:text-ink hover:bg-hover transition-colors cursor-pointer"
                >
                  <BellOff className="w-3.5 h-3.5" />
                  <span>Unsnooze</span>
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
