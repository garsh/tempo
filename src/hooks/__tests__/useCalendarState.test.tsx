// @vitest-environment happy-dom
import { act, useEffect, type MutableRefObject } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CALENDAR_COLLAPSED_SECTIONS_STORAGE_KEY,
  CALENDAR_COMPLETED_COLLAPSED_STORAGE_KEY,
  CALENDAR_EXPANDED_STORAGE_KEY,
  CALENDAR_SELECTED_DATE_STORAGE_KEY,
} from '../../components/calendar/calendarStorage';
import { useCalendarState } from '../useCalendarState';

function mountHarness(todayKey: string, isSplit = false) {
  const api: { current: ReturnType<typeof useCalendarState> | null } = { current: null };
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);

  function Harness(props: { todayKey: string; isSplit: boolean }) {
    const val = useCalendarState(props);
    useEffect(() => {
      api.current = val;
    });
    return null;
  }

  act(() => {
    root.render(<Harness todayKey={todayKey} isSplit={isSplit} />);
  });

  return {
    api: api as MutableRefObject<ReturnType<typeof useCalendarState>>,
    rerender(nextTodayKey: string, nextIsSplit = isSplit) {
      act(() => {
        root.render(<Harness todayKey={nextTodayKey} isSplit={nextIsSplit} />);
      });
    },
    unmount() {
      act(() => root.unmount());
      container.remove();
    },
  };
}

describe('useCalendarState', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
    localStorage.clear();
    document.body.replaceChildren();
  });

  it('hydrates initial date, expansion, and collapsed groups from storage', () => {
    localStorage.setItem(CALENDAR_EXPANDED_STORAGE_KEY, 'month');
    localStorage.setItem(CALENDAR_COMPLETED_COLLAPSED_STORAGE_KEY, '1');
    localStorage.setItem(
      CALENDAR_COLLAPSED_SECTIONS_STORAGE_KEY,
      JSON.stringify({ 'cal-overdue': true })
    );
    localStorage.setItem(CALENDAR_SELECTED_DATE_STORAGE_KEY, '2026-05-18');

    const h = mountHarness('2026-05-10', false);
    expect(h.api.current.calSelectedDate).toBe('2026-05-18');
    expect(h.api.current.calYear).toBe(2026);
    expect(h.api.current.calMonth).toBe(4);
    expect(h.api.current.calExpanded).toBe(true);
    expect(h.api.current.collapsedGroups['cal-completed']).toBe(true);
    expect(h.api.current.collapsedGroups['cal-overdue']).toBe(true);
    h.unmount();
  });

  it('rolls selected date and viewed month/year across midnight only when viewing Today', () => {
    const h = mountHarness('2026-12-31', false);
    expect(h.api.current.calSelectedDate).toBe('2026-12-31');
    expect(h.api.current.calYear).toBe(2026);
    expect(h.api.current.calMonth).toBe(11);

    h.rerender('2027-01-01', false);
    expect(h.api.current.calSelectedDate).toBe('2027-01-01');
    expect(h.api.current.calYear).toBe(2027);
    expect(h.api.current.calMonth).toBe(0);

    // Viewing a non-today date should stay pinned across midnight rollover
    act(() => {
      h.api.current.applyCalendarTarget({ year: 2027, monthIndex: 2, dateStr: '2027-03-15' });
    });
    h.rerender('2027-01-02', false);
    expect(h.api.current.calSelectedDate).toBe('2027-03-15');
    expect(h.api.current.calYear).toBe(2027);
    expect(h.api.current.calMonth).toBe(2);
    h.unmount();
  });

  it('supports stepping, jumping to today, selecting month/year, and persisting toggled groups', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 4, 10, 12, 0));

    const h = mountHarness('2026-05-10', true);
    expect(h.api.current.effectiveExpanded).toBe(true);

    act(() => {
      h.api.current.handleStepCalendar(1);
    });
    expect(h.api.current.calMonth).toBe(5);

    act(() => {
      h.api.current.handleSelectMonthYear(2027, 1);
    });
    expect(h.api.current.calYear).toBe(2027);
    expect(h.api.current.calMonth).toBe(1);

    act(() => {
      h.api.current.handleJumpToToday();
    });
    expect(h.api.current.calSelectedDate).toBe('2026-05-10');
    expect(h.api.current.calYear).toBe(2026);
    expect(h.api.current.calMonth).toBe(4);

    act(() => {
      h.api.current.toggleGroup('cal-day');
    });
    expect(h.api.current.collapsedGroups['cal-day']).toBe(true);
    expect(localStorage.getItem(CALENDAR_COLLAPSED_SECTIONS_STORAGE_KEY)).toContain('"cal-day":true');
    h.unmount();
  });
});
