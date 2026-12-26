import type { EndMode } from './useQuickAddForm';

const selectClass =
  'w-full h-11 sm:h-12 px-3.5 bg-elevated border border-line rounded-xl text-ink text-base sm:text-[17px] font-semibold outline-none focus:border-accent focus:ring-1 focus:ring-accent transition-colors cursor-pointer';
const dateClass =
  'w-full h-11 sm:h-12 px-3.5 bg-elevated border border-line rounded-xl text-ink text-base sm:text-[17px] font-semibold outline-none focus:border-accent focus:ring-1 focus:ring-accent';
const countClass =
  'w-28 h-11 sm:h-12 px-3.5 bg-elevated border border-line rounded-xl text-ink text-base sm:text-[17px] font-semibold outline-none focus:border-accent focus:ring-1 focus:ring-accent';

interface RepeatEndFieldsProps {
  end: {
    endMode: EndMode;
    setEndMode: (mode: EndMode) => void;
    endOnDate: string;
    setEndOnDate: (date: string) => void;
    endAfterCount: string;
    setEndAfterCount: (count: string) => void;
  };
  /** Fixed schedules can also stop after a number of occurrences. */
  allowAfterCount: boolean;
}

/** Shared "Ends" controls for fixed and approximate repeat editors. */
export function RepeatEndFields({ end, allowAfterCount }: RepeatEndFieldsProps) {
  const selectValue: EndMode = allowAfterCount
    ? end.endMode
    : end.endMode === 'on_date'
      ? 'on_date'
      : 'never';

  return (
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
          value={selectValue}
          onChange={(e) => {
            const mode = e.target.value as EndMode;
            end.setEndMode(mode);
            if (mode === 'never') {
              end.setEndOnDate('');
              if (allowAfterCount) end.setEndAfterCount('');
            }
          }}
          className={selectClass}
        >
          <option value="never">Never (repeats indefinitely)</option>
          <option value="on_date">On specific date</option>
          {allowAfterCount && <option value="after_count">After number of occurrences</option>}
        </select>

        {end.endMode === 'on_date' && (
          <input
            id="end-on-date-input"
            type="date"
            aria-label="End date"
            value={end.endOnDate}
            onChange={(e) => end.setEndOnDate(e.target.value)}
            className={dateClass}
          />
        )}

        {allowAfterCount && end.endMode === 'after_count' && (
          <div className="flex items-center gap-2">
            <input
              id="end-after-count-input"
              type="number"
              min="1"
              aria-label="Number of occurrences"
              placeholder="e.g. 10"
              value={end.endAfterCount}
              onChange={(e) => end.setEndAfterCount(e.target.value)}
              className={countClass}
            />
            <span className="text-sm sm:text-base font-semibold text-ink/80">occurrences</span>
          </div>
        )}
      </div>
    </div>
  );
}
