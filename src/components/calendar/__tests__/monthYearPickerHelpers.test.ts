import { describe, expect, it } from 'vitest';
import {
  PICKER_FUTURE_YEARS,
  PICKER_PAST_YEARS,
  PICKER_YEAR_COLUMNS,
  buildPickerYears,
  pickerDefaultScrollYear,
  shortMonthNames,
} from '../monthYearPickerHelpers';

describe('month/year picker helpers', () => {
  it('shortMonthNames returns 12 localized month names', () => {
    const names = shortMonthNames('en-US');
    expect(names).toHaveLength(12);
    expect(names[0]).toBe('Jan');
    expect(names[11]).toBe('Dec');
  });

  it('buildPickerYears places past years before currentYear and aligns currentYear to column 0', () => {
    const years = buildPickerYears(2026);
    expect(years[0]).toBeLessThanOrEqual(2026 - PICKER_PAST_YEARS);
    expect(years[years.length - 1]).toBeGreaterThanOrEqual(2026 + PICKER_FUTURE_YEARS);
    const currentIndex = years.indexOf(2026);
    expect(currentIndex).toBeGreaterThan(0);
    expect(currentIndex % PICKER_YEAR_COLUMNS).toBe(0);
    expect(years.length % PICKER_YEAR_COLUMNS).toBe(0);
  });

  it('buildPickerYears expands when selectedYear is outside the default range', () => {
    const pastYears = buildPickerYears(2026, 1940);
    expect(pastYears).toContain(1940);
    expect(pastYears.indexOf(2026) % PICKER_YEAR_COLUMNS).toBe(0);

    const futureYears = buildPickerYears(2026, 2120);
    expect(futureYears).toContain(2120);
    expect(futureYears.indexOf(2026) % PICKER_YEAR_COLUMNS).toBe(0);
  });

  it('pickerDefaultScrollYear anchors at currentYear by default and row-start for outside years', () => {
    expect(pickerDefaultScrollYear(2026, 2026)).toBe(2026);
    expect(pickerDefaultScrollYear(2030, 2026)).toBe(2026);
    expect(pickerDefaultScrollYear(2037, 2026)).toBe(2026);
    expect(pickerDefaultScrollYear(2025, 2026)).toBe(2022);
    expect(pickerDefaultScrollYear(2040, 2026)).toBe(2038);
  });
});
