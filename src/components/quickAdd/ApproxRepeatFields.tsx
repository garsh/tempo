import { useRef, type Dispatch, type RefObject, type SetStateAction } from 'react';
import { Trash2 } from 'lucide-react';
import {
  completionTimestampForDate,
  formatDate,
  formatLocaleDate,
  localDaysBetween,
  startOfDay,
} from '../../domain/dateUtils';
import type { IntervalUnit, RecurrenceType } from '../../types/task';
import { openNativeDateInput } from '../ui/openNativeDateInput';
import type { EndRepeatState } from './FixedRepeatFields';
import { RepeatEndFields } from './RepeatEndFields';

export interface ApproxRepeatState {
  intervalValue: number;
  setIntervalValue: (value: number) => void;
  setMaxIntervalValue: (value: number) => void;
  minInput: string;
  setMinInput: (value: string) => void;
  maxInput: string;
  setMaxInput: (value: string) => void;
  intervalUnit: IntervalUnit;
  setIntervalUnit: (unit: IntervalUnit) => void;
}

export interface RepeatHistoryState {
  localHistory: number[];
  setLocalHistory: Dispatch<SetStateAction<number[]>>;
}

interface ApproxRepeatFieldsProps {
  approx: ApproxRepeatState;
}

export function ApproxRepeatFields({ approx }: ApproxRepeatFieldsProps) {
  return (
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
          value={approx.minInput}
          onChange={(e) => {
            const v = e.target.value;
            approx.setMinInput(v);
            const n = parseInt(v, 10);
            if (!Number.isNaN(n) && n >= 1) {
              approx.setIntervalValue(Math.min(999, n));
            }
          }}
          onBlur={() => {
            const trimmed = approx.minInput.trim();
            if (!trimmed) return;
            const n = parseInt(trimmed, 10);
            const clampedMin = Number.isNaN(n) ? 1 : Math.min(999, Math.max(1, n));
            approx.setIntervalValue(clampedMin);
            approx.setMinInput(String(clampedMin));
            const maxTrimmed = approx.maxInput.trim();
            if (maxTrimmed) {
              const maxNum = parseInt(maxTrimmed, 10);
              if (Number.isNaN(maxNum) || maxNum < clampedMin) {
                approx.setMaxIntervalValue(clampedMin);
                approx.setMaxInput(String(clampedMin));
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
          min={approx.minInput.trim() ? approx.intervalValue : 1}
          max="999"
          value={approx.maxInput}
          onChange={(e) => {
            const v = e.target.value;
            approx.setMaxInput(v);
            const n = parseInt(v, 10);
            if (!Number.isNaN(n) && n >= 1) {
              const floor = approx.minInput.trim() ? approx.intervalValue : 1;
              approx.setMaxIntervalValue(Math.min(999, Math.max(floor, n)));
            }
          }}
          onBlur={() => {
            const trimmed = approx.maxInput.trim();
            if (!trimmed) return;
            const n = parseInt(trimmed, 10);
            const floor = approx.minInput.trim() ? approx.intervalValue : 1;
            const clamped = Number.isNaN(n) ? floor : Math.min(999, Math.max(floor, n));
            approx.setMaxIntervalValue(clamped);
            approx.setMaxInput(String(clamped));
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
          value={approx.intervalUnit}
          onChange={(e) => approx.setIntervalUnit(e.target.value as IntervalUnit)}
          className="w-full h-11 sm:h-12 px-2.5 bg-elevated border border-line rounded-xl text-ink text-base sm:text-lg font-bold outline-none focus:border-accent focus:ring-1 focus:ring-accent transition-colors cursor-pointer"
        >
          <option value="days">Days</option>
          <option value="weeks">Weeks</option>
          <option value="months">Months</option>
          <option value="years">Years</option>
        </select>
      </div>
    </div>
  );
}

interface WindowEndAndHistoryFieldsProps {
  recurrenceType: RecurrenceType;
  end: EndRepeatState;
  history: RepeatHistoryState;
  initialTaskId?: string;
  todayStr: string;
  historySectionRef: RefObject<HTMLDivElement | null>;
  onLogCompletionDate?: (taskId: string, dateStr: string) => Promise<void> | void;
  onRemoveCompletionTimestamp?: (taskId: string, timestamp: number) => Promise<void> | void;
}

export function WindowEndAndHistoryFields({
  recurrenceType,
  end,
  history,
  initialTaskId,
  todayStr,
  historySectionRef,
  onLogCompletionDate,
  onRemoveCompletionTimestamp,
}: WindowEndAndHistoryFieldsProps) {
  const logDateInputRef = useRef<HTMLInputElement>(null);
  const openLogDatePicker = () => {
    openNativeDateInput(logDateInputRef.current);
  };

  const sortedDesc = [...history.localHistory].sort((a, b) => b - a);
  const count = sortedDesc.length;
  let avgText = '';
  if (count >= 2 && recurrenceType === 'after_completion') {
    const firstDay = startOfDay(new Date(sortedDesc[count - 1]));
    const lastDay = startOfDay(new Date(sortedDesc[0]));
    const span = Math.max(0, localDaysBetween(firstDay, lastDay));
    const avg = Math.round(span / (count - 1));
    avgText = ` · Avg every ${avg}d`;
  }

  return (
    <>
      <RepeatEndFields end={end} allowAfterCount={false} />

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
                    history.setLocalHistory((prev) =>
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
                    : formatLocaleDate(dStr, {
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
                          history.setLocalHistory((prev) => prev.filter((p) => p !== ts));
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
  );
}
