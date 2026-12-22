import { useState, type Dispatch, type SetStateAction } from 'react';
import { parseDate } from '../../domain/dateUtils';
import { usePrefs } from '../../prefs/prefs';
import { WEEKDAY_LABELS, type IntervalUnit, type Weekday } from '../../types/task';
import type { EndMode } from './useQuickAddForm';

export interface FixedRepeatState {
  intervalValue: number;
  setIntervalValue: (value: number) => void;
  minInput: string;
  setMinInput: (value: string) => void;
  intervalUnit: IntervalUnit;
  setIntervalUnit: (unit: IntervalUnit) => void;
  weekdays: Weekday[];
  toggleWeekday: (day: Weekday) => void;
  setWeekdays: (days: Weekday[]) => void;
  useMonthDay: boolean;
  setUseMonthDay: (checked: boolean) => void;
  monthDay: number;
  setMonthDay: (day: number) => void;
  localSkippedDates: string[];
  setLocalSkippedDates: Dispatch<SetStateAction<string[]>>;
}

export interface EndRepeatState {
  endMode: EndMode;
  setEndMode: (mode: EndMode) => void;
  endOnDate: string;
  setEndOnDate: (date: string) => void;
  endAfterCount: string;
  setEndAfterCount: (count: string) => void;
}

interface FixedRepeatFieldsProps {
  fixed: FixedRepeatState;
  end: EndRepeatState;
  initialTaskId?: string;
  onUnskipOccurrence?: (taskId: string, dateStr: string) => Promise<void> | void;
}

export function FixedRepeatFields({
  fixed,
  end,
  initialTaskId,
  onUnskipOccurrence,
}: FixedRepeatFieldsProps) {
  const [prefs] = usePrefs();
  const weekDaysOrder = Array.from(
    { length: 7 },
    (_, i) => (((prefs.weekStart ?? 0) + i) % 7) as Weekday
  );
  const [monthDayInput, setMonthDayInput] = useState(String(fixed.monthDay));
  const [seenMonthDay, setSeenMonthDay] = useState(fixed.monthDay);
  if (fixed.monthDay !== seenMonthDay) {
    setSeenMonthDay(fixed.monthDay);
    setMonthDayInput(String(fixed.monthDay));
  }

  return (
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
            value={fixed.minInput}
            onChange={(e) => {
              const v = e.target.value;
              fixed.setMinInput(v);
              const n = parseInt(v, 10);
              if (!Number.isNaN(n) && n >= 1) {
                fixed.setIntervalValue(Math.min(999, n));
              }
            }}
            onBlur={() => fixed.setMinInput(String(fixed.intervalValue))}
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
            value={fixed.intervalUnit}
            onChange={(e) => {
              const u = e.target.value as IntervalUnit;
              fixed.setIntervalUnit(u);
              if (u !== 'weeks') fixed.setWeekdays([]);
              if (u !== 'months') fixed.setUseMonthDay(false);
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
      {(fixed.intervalUnit === 'weeks' ||
        (fixed.intervalUnit === 'days' && fixed.intervalValue === 1)) && (
        <div>
          <label className="block text-base sm:text-[17px] font-bold text-ink mb-1.5">
            On Weekdays (Optional)
          </label>
          <div className="grid grid-cols-7 gap-1.5">
            {weekDaysOrder.map((d) => {
              const sel = fixed.weekdays.includes(d);
              return (
                <button
                  key={d}
                  type="button"
                  aria-pressed={sel}
                  onClick={() => fixed.toggleWeekday(d)}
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
      {fixed.intervalUnit === 'months' && (
        <div className="flex flex-wrap items-center gap-3 p-3 rounded-xl bg-elevated border border-line">
          <label className="inline-flex items-center gap-2.5 text-base sm:text-[17px] font-semibold text-ink cursor-pointer">
            <input
              type="checkbox"
              checked={fixed.useMonthDay}
              onChange={(e) => fixed.setUseMonthDay(e.target.checked)}
              className="w-5 h-5 rounded border-line accent-accent cursor-pointer"
            />
            On Day of Month
          </label>
          {fixed.useMonthDay && (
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
                      fixed.setMonthDay(parsed);
                    }
                  }
                }}
                onBlur={() => {
                  const parsed = parseInt(monthDayInput.trim(), 10);
                  const clamped = Number.isNaN(parsed)
                    ? 1
                    : Math.min(31, Math.max(1, parsed));
                  fixed.setMonthDay(clamped);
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
            value={end.endMode}
            onChange={(e) => {
              const mode = e.target.value as EndMode;
              end.setEndMode(mode);
              if (mode === 'never') {
                end.setEndOnDate('');
                end.setEndAfterCount('');
              }
            }}
            className="w-full h-11 sm:h-12 px-3.5 bg-elevated border border-line rounded-xl text-ink text-base sm:text-[17px] font-semibold outline-none focus:border-accent focus:ring-1 focus:ring-accent transition-colors cursor-pointer"
          >
            <option value="never">Never (repeats indefinitely)</option>
            <option value="on_date">On specific date</option>
            <option value="after_count">After number of occurrences</option>
          </select>

          {end.endMode === 'on_date' && (
            <input
              id="end-on-date-input"
              type="date"
              aria-label="End date"
              value={end.endOnDate}
              onChange={(e) => end.setEndOnDate(e.target.value)}
              className="w-full h-11 sm:h-12 px-3.5 bg-elevated border border-line rounded-xl text-ink text-base sm:text-[17px] font-semibold outline-none focus:border-accent focus:ring-1 focus:ring-accent"
            />
          )}

          {end.endMode === 'after_count' && (
            <div className="flex items-center gap-2">
              <input
                id="end-after-count-input"
                type="number"
                min="1"
                aria-label="Number of occurrences"
                placeholder="e.g. 10"
                value={end.endAfterCount}
                onChange={(e) => end.setEndAfterCount(e.target.value)}
                className="w-28 h-11 sm:h-12 px-3.5 bg-elevated border border-line rounded-xl text-ink text-base sm:text-[17px] font-semibold outline-none focus:border-accent focus:ring-1 focus:ring-accent"
              />
              <span className="text-sm sm:text-base font-semibold text-ink/80">
                occurrences
              </span>
            </div>
          )}
        </div>
      </div>

      {initialTaskId && fixed.localSkippedDates.length > 0 && (
        <div data-testid="skipped-dates-panel" className="pt-2 border-t border-line/80 space-y-1.5">
          <div className="text-xs font-semibold text-secondary">
            {`Skipped (${fixed.localSkippedDates.length})`}
          </div>
          <ul className="max-h-28 overflow-y-auto space-y-1 pr-1">
            {[...fixed.localSkippedDates]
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
                        fixed.setLocalSkippedDates((prev) => prev.filter((d) => d !== dStr));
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
  );
}
