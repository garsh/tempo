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
