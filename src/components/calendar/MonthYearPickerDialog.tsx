import { useCallback, useId, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { calendarHeaderTitle } from './calendarNav';
import { ModalDialog } from '../ui/ModalDialog';

/** Localized short month labels (Jan..Dec). */
export function shortMonthNames(locale?: string): string[] {
  return Array.from({ length: 12 }, (_, m) =>
    new Date(2026, m, 1).toLocaleDateString(locale, { month: 'short' })
  );
}

export const PICKER_YEAR_COLUMNS = 4;
export const PICKER_PAST_YEARS = 56;
export const PICKER_FUTURE_YEARS = 47;
const PICKER_DEFAULT_VISIBLE_FUTURE_YEARS = 12;

/**
 * Build the scrollable year grid list so `currentYear` always starts at column 0 of its row.
 */
export function buildPickerYears(
  currentYear: number,
  selectedYear: number = currentYear
): number[] {
  const minTarget = Math.min(currentYear - PICKER_PAST_YEARS, selectedYear);
  const pastSpan =
    Math.ceil((currentYear - minTarget) / PICKER_YEAR_COLUMNS) * PICKER_YEAR_COLUMNS;
  const startYear = currentYear - pastSpan;

  const maxTarget = Math.max(currentYear + PICKER_FUTURE_YEARS, selectedYear);
  const futureSpan =
    Math.ceil((maxTarget - currentYear + 1) / PICKER_YEAR_COLUMNS) * PICKER_YEAR_COLUMNS - 1;
  const endYear = currentYear + futureSpan;

  const years: number[] = [];
  for (let y = startYear; y <= endYear; y++) {
    years.push(y);
  }
  return years;
}

/**
 * Year button whose row should align to the top of the picker's scrollable year list on open.
 */
export function pickerDefaultScrollYear(selectedYear: number, currentYear: number): number {
  if (
    selectedYear >= currentYear &&
    selectedYear < currentYear + PICKER_DEFAULT_VISIBLE_FUTURE_YEARS
  ) {
    return currentYear;
  }
  const rowOffset =
    Math.floor((selectedYear - currentYear) / PICKER_YEAR_COLUMNS) * PICKER_YEAR_COLUMNS;
  return currentYear + rowOffset;
}

export interface MonthYearPickerDialogProps {
  isOpen: boolean;
  year: number;
  monthIndex: number;
  today?: Date;
  onSelect: (year: number, monthIndex: number) => void;
  onJumpToToday: () => void;
  onClose: () => void;
}

/**
 * Native modal `<dialog>` for picking any month and year, anchored on open so the
 * current and future years appear first while allowing scrolling back to past years.
 */
export function MonthYearPickerDialog({
  isOpen,
  year,
  monthIndex,
  today,
  onSelect,
  onJumpToToday,
  onClose,
}: MonthYearPickerDialogProps) {
  const headingId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const yearListRef = useRef<HTMLDivElement>(null);

  const [draft, setDraft] = useState<{ year: number; monthIndex: number } | null>(null);
  const draftYear = draft?.year ?? year;
  const draftMonth = draft?.monthIndex ?? monthIndex;

  const currentDate = today ?? new Date();
  const currentYear = currentDate.getFullYear();
  const currentMonth = currentDate.getMonth();

  const years = useMemo(() => buildPickerYears(currentYear, year), [currentYear, year]);
  const months = useMemo(() => shortMonthNames(), []);

  const handleOpen = useCallback(() => {
    setDraft(null);
    const list = yearListRef.current;
    if (!list) return;

    const selectedBtn = list.querySelector<HTMLButtonElement>(`button[data-year="${year}"]`);
    selectedBtn?.focus({ preventScroll: true });

    const anchorYear = pickerDefaultScrollYear(year, currentYear);
    const anchorBtn = list.querySelector<HTMLButtonElement>(`button[data-year="${anchorYear}"]`);
    if (anchorBtn) {
      const paddingTop = Number.parseFloat(getComputedStyle(list).paddingTop) || 0;
      list.scrollTop = Math.max(0, anchorBtn.offsetTop - list.offsetTop - paddingTop);
    }
  }, [year, currentYear]);

  const handleClose = useCallback(() => {
    setDraft(null);
    onClose();
  }, [onClose]);

  const handleCancel = () => {
    dialogRef.current?.close();
  };

  const handleDone = () => {
    onSelect(draftYear, draftMonth);
    dialogRef.current?.close();
  };

  const handleToday = () => {
    onJumpToToday();
    dialogRef.current?.close();
  };

  return (
    <ModalDialog
      ref={dialogRef}
      open={isOpen}
      keepMounted
      onOpen={handleOpen}
      onClose={handleClose}
      ariaLabelledBy={headingId}
      className="m-auto p-0 w-[min(calc(100dvw-2rem),340px)] split:w-[min(calc(100dvw-2rem),520px)] max-w-none max-h-[calc(100dvh-1.5rem)] overflow-y-auto rounded-3xl bg-elevated border border-line shadow-2xl text-ink"
    >
      <div className="flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between px-5 pt-4 pb-3 compact-landscape:pt-2.5 compact-landscape:pb-2 border-b border-line">
          <h2 id={headingId} className="text-lg font-bold text-ink">
            {calendarHeaderTitle(draftYear, draftMonth)}
          </h2>
          <button
            type="button"
            onClick={handleCancel}
            aria-label="Close"
            className="w-8 h-8 flex items-center justify-center rounded-lg text-secondary hover:text-ink hover:bg-hover transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="px-5 py-4 space-y-4 split:space-y-0 split:grid split:grid-cols-2 split:gap-4 compact-landscape:py-2.5">
          {/* Year grid */}
          <div>
            <div className="text-xs font-semibold uppercase tracking-wider text-secondary mb-2">
              Year
            </div>
            <div
              ref={yearListRef}
              data-testid="month-year-picker-years"
              className="max-h-[148px] overflow-y-auto overscroll-contain rounded-xl bg-canvas/60 p-1.5 grid grid-cols-4 gap-1.5"
            >
              {years.map((y) => {
                const isSelected = y === draftYear;
                const isCurrent = y === currentYear && !isSelected;
                return (
                  <button
                    key={y}
                    type="button"
                    data-year={y}
                    aria-pressed={isSelected}
                    onClick={() =>
                      setDraft((prev) => ({
                        year: y,
                        monthIndex: prev?.monthIndex ?? monthIndex,
                      }))
                    }
                    className={`h-9 rounded-lg text-sm transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-accent text-white font-semibold'
                        : isCurrent
                          ? 'ring-1 ring-inset ring-accent text-accent font-semibold hover:bg-accent-soft'
                          : 'text-ink hover:bg-hover'
                    }`}
                  >
                    {y}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Month grid */}
          <div>
            <div className="text-xs font-semibold uppercase tracking-wider text-secondary mb-2">
              Month
            </div>
            <div data-testid="month-year-picker-months" className="grid grid-cols-4 gap-1.5">
              {months.map((label, m) => {
                const isSelected = m === draftMonth;
                const isCurrent = draftYear === currentYear && m === currentMonth && !isSelected;
                return (
                  <button
                    key={m}
                    type="button"
                    data-month={m}
                    aria-pressed={isSelected}
                    onClick={() =>
                      setDraft((prev) => ({
                        year: prev?.year ?? year,
                        monthIndex: m,
                      }))
                    }
                    className={`h-9 rounded-lg text-sm transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-accent text-white font-semibold'
                        : isCurrent
                          ? 'ring-1 ring-inset ring-accent text-accent font-semibold hover:bg-accent-soft'
                          : 'text-ink hover:bg-hover'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-line flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={handleToday}
            className="px-3 py-1.5 rounded-xl text-sm font-semibold text-accent hover:bg-accent-soft transition-colors cursor-pointer"
          >
            Today
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleCancel}
              className="px-3.5 py-1.5 rounded-xl text-sm font-medium text-secondary hover:text-ink hover:bg-hover transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleDone}
              className="px-4 py-1.5 rounded-xl text-sm font-semibold bg-accent hover:bg-accent-hover text-white transition-colors cursor-pointer"
            >
              Done
            </button>
          </div>
        </div>
      </div>
    </ModalDialog>
  );
}
