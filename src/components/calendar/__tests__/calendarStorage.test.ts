import { describe, expect, it } from 'vitest';
import {
  ACTIVE_VIEW_STORAGE_KEY,
  ACTIVE_VIEW_TASKS_MIGRATED_KEY,
  CALENDAR_COLLAPSED_SECTIONS_STORAGE_KEY,
  CALENDAR_COMPLETED_COLLAPSED_STORAGE_KEY,
  CALENDAR_EXPANDED_STORAGE_KEY,
  CALENDAR_SELECTED_DATE_STORAGE_KEY,
  CALENDAR_SELECTED_TODAY_SENTINEL,
  readStoredActiveView,
  readStoredCalendarCollapsedSections,
  readStoredCalendarCompletedCollapsed,
  readStoredCalendarExpanded,
  readStoredCalendarSelectedDate,
  saveStoredActiveView,
  saveStoredCalendarCollapsedSections,
  saveStoredCalendarCompletedCollapsed,
  saveStoredCalendarExpanded,
  saveStoredCalendarSelectedDate,
} from '../calendarStorage';

function createMockStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    map,
  };
}

describe('calendar view persistence (week vs month)', () => {

  it('defaults to false (week view) when storage is empty', () => {
    const storage = createMockStorage();
    expect(readStoredCalendarExpanded(storage)).toBe(false);
  });

  it('returns true when storage has month or boolean true', () => {
    const storage = createMockStorage();
    storage.setItem(CALENDAR_EXPANDED_STORAGE_KEY, 'month');
    expect(readStoredCalendarExpanded(storage)).toBe(true);

    storage.setItem(CALENDAR_EXPANDED_STORAGE_KEY, 'true');
    expect(readStoredCalendarExpanded(storage)).toBe(true);

    storage.setItem(CALENDAR_EXPANDED_STORAGE_KEY, '1');
    expect(readStoredCalendarExpanded(storage)).toBe(true);
  });

  it('returns false when storage has week or boolean false', () => {
    const storage = createMockStorage();
    storage.setItem(CALENDAR_EXPANDED_STORAGE_KEY, 'week');
    expect(readStoredCalendarExpanded(storage)).toBe(false);

    storage.setItem(CALENDAR_EXPANDED_STORAGE_KEY, 'false');
    expect(readStoredCalendarExpanded(storage)).toBe(false);

    storage.setItem(CALENDAR_EXPANDED_STORAGE_KEY, '0');
    expect(readStoredCalendarExpanded(storage)).toBe(false);
  });

  it('saves month and week representations correctly', () => {
    const storage = createMockStorage();
    saveStoredCalendarExpanded(true, storage);
    expect(storage.getItem(CALENDAR_EXPANDED_STORAGE_KEY)).toBe('month');
    expect(readStoredCalendarExpanded(storage)).toBe(true);

    saveStoredCalendarExpanded(false, storage);
    expect(storage.getItem(CALENDAR_EXPANDED_STORAGE_KEY)).toBe('week');
    expect(readStoredCalendarExpanded(storage)).toBe(false);
  });

  it('handles storage errors gracefully', () => {
    const faultyStorage = {
      getItem: () => {
        throw new Error('Access denied');
      },
      setItem: () => {
        throw new Error('Quota exceeded');
      },
    };
    expect(readStoredCalendarExpanded(faultyStorage)).toBe(false);
    expect(() => saveStoredCalendarExpanded(true, faultyStorage)).not.toThrow();
  });
});

describe('active main view storage', () => {
  it('defaults to custom when unset or invalid, aliases legacy tasks, and migrates legacy calendar once to custom', () => {
    const storage = createMockStorage();
    expect(readStoredActiveView(storage)).toBe('custom');

    storage.setItem(ACTIVE_VIEW_STORAGE_KEY, 'invalid-view');
    expect(readStoredActiveView(storage)).toBe('custom');

    storage.setItem(ACTIVE_VIEW_STORAGE_KEY, 'tasks');
    expect(readStoredActiveView(storage)).toBe('custom');

    // Legacy 'calendar' before migration flag migrates once to 'custom'
    storage.setItem(ACTIVE_VIEW_STORAGE_KEY, 'calendar');
    expect(readStoredActiveView(storage)).toBe('custom');
    expect(storage.getItem(ACTIVE_VIEW_TASKS_MIGRATED_KEY)).toBe('1');
    expect(storage.getItem(ACTIVE_VIEW_STORAGE_KEY)).toBe('custom');

    // Once migrated, explicitly choosing 'calendar' is preserved
    storage.setItem(ACTIVE_VIEW_STORAGE_KEY, 'calendar');
    expect(readStoredActiveView(storage)).toBe('calendar');
  });

  it('persists and restores custom, calendar, soon, someday, and recurring views', () => {
    const storage = createMockStorage();
    for (const view of ['custom', 'calendar', 'soon', 'someday', 'recurring'] as const) {
      saveStoredActiveView(view, storage);
      expect(storage.getItem(ACTIVE_VIEW_STORAGE_KEY)).toBe(view);
      expect(readStoredActiveView(storage)).toBe(view);
    }
  });

  it('handles storage errors gracefully when reading/saving active view', () => {
    const faultyStorage = {
      getItem: () => {
        throw new Error('Access denied');
      },
      setItem: () => {
        throw new Error('Quota exceeded');
      },
    };
    expect(readStoredActiveView(faultyStorage)).toBe('custom');
    expect(() => saveStoredActiveView('recurring', faultyStorage)).not.toThrow();
  });
});

describe('calendar selected date storage', () => {
  it('defaults to todayKey when unset, when set to CALENDAR_SELECTED_TODAY_SENTINEL, or when set to invalid values', () => {
    const storage = createMockStorage();
    const mockToday = '2026-11-16';
    expect(readStoredCalendarSelectedDate(mockToday, storage)).toBe(mockToday);

    storage.setItem(CALENDAR_SELECTED_DATE_STORAGE_KEY, CALENDAR_SELECTED_TODAY_SENTINEL);
    expect(readStoredCalendarSelectedDate(mockToday, storage)).toBe(mockToday);

    storage.setItem(CALENDAR_SELECTED_DATE_STORAGE_KEY, 'not-a-date');
    expect(readStoredCalendarSelectedDate(mockToday, storage)).toBe(mockToday);

    storage.setItem(CALENDAR_SELECTED_DATE_STORAGE_KEY, '2026-02-29');
    expect(readStoredCalendarSelectedDate(mockToday, storage)).toBe(mockToday);

    storage.setItem(CALENDAR_SELECTED_DATE_STORAGE_KEY, '2026-13-01');
    expect(readStoredCalendarSelectedDate(mockToday, storage)).toBe(mockToday);

    storage.setItem(CALENDAR_SELECTED_DATE_STORAGE_KEY, '0050-01-01');
    expect(readStoredCalendarSelectedDate(mockToday, storage)).toBe(mockToday);
  });

  it('restores valid YYYY-MM-DD dates including leap days', () => {
    const storage = createMockStorage();
    storage.setItem(CALENDAR_SELECTED_DATE_STORAGE_KEY, '2024-02-29');
    expect(readStoredCalendarSelectedDate('2026-11-16', storage)).toBe('2024-02-29');
  });

  it('saves CALENDAR_SELECTED_TODAY_SENTINEL when saving todayKey, null, undefined, or an invalid date; saves the concrete YYYY-MM-DD when saving a non-today date', () => {
    const storage = createMockStorage();
    saveStoredCalendarSelectedDate('2026-11-16', '2026-11-16', storage);
    expect(storage.getItem(CALENDAR_SELECTED_DATE_STORAGE_KEY)).toBe(CALENDAR_SELECTED_TODAY_SENTINEL);

    saveStoredCalendarSelectedDate(null, '2026-11-16', storage);
    expect(storage.getItem(CALENDAR_SELECTED_DATE_STORAGE_KEY)).toBe(CALENDAR_SELECTED_TODAY_SENTINEL);

    saveStoredCalendarSelectedDate(undefined, '2026-11-16', storage);
    expect(storage.getItem(CALENDAR_SELECTED_DATE_STORAGE_KEY)).toBe(CALENDAR_SELECTED_TODAY_SENTINEL);

    saveStoredCalendarSelectedDate('not-a-date', '2026-11-16', storage);
    expect(storage.getItem(CALENDAR_SELECTED_DATE_STORAGE_KEY)).toBe(CALENDAR_SELECTED_TODAY_SENTINEL);

    saveStoredCalendarSelectedDate('2026-13-01', '2026-11-16', storage);
    expect(storage.getItem(CALENDAR_SELECTED_DATE_STORAGE_KEY)).toBe(CALENDAR_SELECTED_TODAY_SENTINEL);

    saveStoredCalendarSelectedDate('2026-11-17', '2026-11-16', storage);
    expect(storage.getItem(CALENDAR_SELECTED_DATE_STORAGE_KEY)).toBe('2026-11-17');
    expect(readStoredCalendarSelectedDate('2026-11-16', storage)).toBe('2026-11-17');
  });

  it('when CALENDAR_SELECTED_TODAY_SENTINEL is stored, reading on a later todayKey returns the new todayKey', () => {
    const storage = createMockStorage();
    storage.setItem(CALENDAR_SELECTED_DATE_STORAGE_KEY, CALENDAR_SELECTED_TODAY_SENTINEL);
    expect(readStoredCalendarSelectedDate('2027-01-01', storage)).toBe('2027-01-01');
  });

  it('handles storage errors gracefully when getItem or setItem throws', () => {
    const faultyStorage = {
      getItem: () => {
        throw new Error('Access denied');
      },
      setItem: () => {
        throw new Error('Quota exceeded');
      },
    };
    expect(readStoredCalendarSelectedDate('2026-11-16', faultyStorage)).toBe('2026-11-16');
    expect(() => saveStoredCalendarSelectedDate('2026-11-17', '2026-11-16', faultyStorage)).not.toThrow();
  });
});

describe('calendar completed collapsed persistence', () => {
  it('defaults to false when storage is empty or contains invalid values', () => {
    const storage = createMockStorage();
    expect(readStoredCalendarCompletedCollapsed(storage)).toBe(false);

    storage.setItem(CALENDAR_COMPLETED_COLLAPSED_STORAGE_KEY, 'maybe');
    expect(readStoredCalendarCompletedCollapsed(storage)).toBe(false);

    storage.setItem(CALENDAR_COMPLETED_COLLAPSED_STORAGE_KEY, '');
    expect(readStoredCalendarCompletedCollapsed(storage)).toBe(false);
  });

  it('reads true/1 as true and false/0 as false', () => {
    const storage = createMockStorage();
    storage.setItem(CALENDAR_COMPLETED_COLLAPSED_STORAGE_KEY, 'true');
    expect(readStoredCalendarCompletedCollapsed(storage)).toBe(true);

    storage.setItem(CALENDAR_COMPLETED_COLLAPSED_STORAGE_KEY, '1');
    expect(readStoredCalendarCompletedCollapsed(storage)).toBe(true);

    storage.setItem(CALENDAR_COMPLETED_COLLAPSED_STORAGE_KEY, 'false');
    expect(readStoredCalendarCompletedCollapsed(storage)).toBe(false);

    storage.setItem(CALENDAR_COMPLETED_COLLAPSED_STORAGE_KEY, '0');
    expect(readStoredCalendarCompletedCollapsed(storage)).toBe(false);
  });

  it('saves true and false and round-trips via storage', () => {
    const storage = createMockStorage();
    saveStoredCalendarCompletedCollapsed(true, storage);
    expect(storage.getItem(CALENDAR_COMPLETED_COLLAPSED_STORAGE_KEY)).toBe('true');
    expect(readStoredCalendarCompletedCollapsed(storage)).toBe(true);

    saveStoredCalendarCompletedCollapsed(false, storage);
    expect(storage.getItem(CALENDAR_COMPLETED_COLLAPSED_STORAGE_KEY)).toBe('false');
    expect(readStoredCalendarCompletedCollapsed(storage)).toBe(false);
  });

  it('handles storage errors gracefully when getItem or setItem throws', () => {
    const faultyStorage = {
      getItem: () => {
        throw new Error('Access denied');
      },
      setItem: () => {
        throw new Error('Quota exceeded');
      },
    };
    expect(readStoredCalendarCompletedCollapsed(faultyStorage)).toBe(false);
    expect(() => saveStoredCalendarCompletedCollapsed(true, faultyStorage)).not.toThrow();
  });
});

describe('calendar collapsed sections persistence', () => {
  it('defaults to {} when storage is empty, invalid JSON, or non-object JSON', () => {
    const storage = createMockStorage();
    expect(readStoredCalendarCollapsedSections(storage)).toEqual({});

    storage.setItem(CALENDAR_COLLAPSED_SECTIONS_STORAGE_KEY, '{bad json');
    expect(readStoredCalendarCollapsedSections(storage)).toEqual({});

    storage.setItem(CALENDAR_COLLAPSED_SECTIONS_STORAGE_KEY, 'null');
    expect(readStoredCalendarCollapsedSections(storage)).toEqual({});
  });

  it('reads only valid persisted boolean true keys and ignores unknown or non-true values', () => {
    const storage = createMockStorage();
    storage.setItem(
      CALENDAR_COLLAPSED_SECTIONS_STORAGE_KEY,
      JSON.stringify({
        'cal-overdue': true,
        'cal-day': false,
        'cal-undated-periodic': 'yes',
        'cal-undated-onetime': true,
        unknownKey: true,
      })
    );
    expect(readStoredCalendarCollapsedSections(storage)).toEqual({
      'cal-overdue': true,
      'cal-undated-onetime': true,
    });
  });

  it('saves and round-trips all persisted section flags via storage', () => {
    const storage = createMockStorage();
    saveStoredCalendarCollapsedSections(
      {
        'cal-overdue': true,
        'cal-day': true,
        'cal-undated-periodic': true,
        'cal-undated-onetime': false,
        'cal-completed': true,
      },
      storage
    );
    expect(readStoredCalendarCollapsedSections(storage)).toEqual({
      'cal-overdue': true,
      'cal-day': true,
      'cal-undated-periodic': true,
    });
  });

  it('handles storage errors gracefully when getItem or setItem throws', () => {
    const faultyStorage = {
      getItem: () => {
        throw new Error('Access denied');
      },
      setItem: () => {
        throw new Error('Quota exceeded');
      },
    };
    expect(readStoredCalendarCollapsedSections(faultyStorage)).toEqual({});
    expect(() =>
      saveStoredCalendarCollapsedSections({ 'cal-day': true }, faultyStorage)
    ).not.toThrow();
  });
});
