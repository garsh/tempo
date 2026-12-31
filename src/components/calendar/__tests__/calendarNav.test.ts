import { describe, expect, it } from 'vitest';
import {
  buildWeekCells,
  calendarHeaderTitle,
  computeMonthTitleSwipeState,
  defaultDateForMonth,
  dueAtForSelectedDay,
  jumpToToday,
  resolveNewTaskDefaults,
  shiftMonthView,
  shiftWeek,
  stepCalendarView,
} from '../calendarNav';

describe('jump to today', () => {
  it('returns today\'s year/month/dateStr', () => {
    const now = new Date(2026, 9, 6, 15, 30);
    expect(jumpToToday(now)).toEqual({ year: 2026, monthIndex: 9, dateStr: '2026-10-06' });
  });
});

describe('calendar header & due labels', () => {
  it('calendarHeaderTitle always includes the month and year', () => {
    expect(calendarHeaderTitle(2026, 10, 'en-US')).toBe('November 2026');
    expect(calendarHeaderTitle(2027, 0, 'en-US')).toBe('January 2027');
    expect(calendarHeaderTitle(2025, 11, 'en-US')).toBe('December 2025');
  });
});

describe('quick-add dueDate = selected day', () => {
  it('uses the selected calendar day (date-only)', () => {
    expect(dueAtForSelectedDay('2026-10-09')).toBe('2026-10-09');
    expect(dueAtForSelectedDay(null, '2026-10-06')).toBe('2026-10-06');
  });
});

describe('calendar swiping (week and month shifting)', () => {
  describe('shiftWeek', () => {
    it('shifts forward and backward by 7 days within the same month', () => {
      const next = shiftWeek('2026-11-16', 1);
      expect(next).toEqual({ dateStr: '2026-11-23', year: 2026, monthIndex: 10 });

      const prev = shiftWeek('2026-11-16', -1);
      expect(prev).toEqual({ dateStr: '2026-11-09', year: 2026, monthIndex: 10 });
    });

    it('shifts across month boundaries', () => {
      const nextMonth = shiftWeek('2026-11-30', 1);
      expect(nextMonth).toEqual({ dateStr: '2026-12-07', year: 2026, monthIndex: 11 });

      const prevMonth = shiftWeek('2026-12-05', -1);
      expect(prevMonth).toEqual({ dateStr: '2026-11-28', year: 2026, monthIndex: 10 });
    });

    it('shifts across year boundaries', () => {
      const nextYear = shiftWeek('2026-12-28', 1);
      expect(nextYear).toEqual({ dateStr: '2027-01-04', year: 2027, monthIndex: 0 });

      const prevYear = shiftWeek('2026-01-03', -1);
      expect(prevYear).toEqual({ dateStr: '2025-12-27', year: 2025, monthIndex: 11 });
    });

    it('defaults to today when selectedDateStr is null or undefined', () => {
      const mockToday = new Date(2026, 10, 16);
      const res = shiftWeek(null, 1, mockToday);
      expect(res).toEqual({ dateStr: '2026-11-23', year: 2026, monthIndex: 10 });
    });
  });

  describe('buildWeekCells', () => {
    it('builds 7 days for the week containing centerDateStr', () => {
      const cells = buildWeekCells('2026-11-16', 2026, 10, 0, '2026-11-16');
      expect(cells).toHaveLength(7);
      expect(cells[0].dateStr).toBe('2026-11-15'); // Sun
      expect(cells[1].dateStr).toBe('2026-11-16'); // Mon
      expect(cells[1].isToday).toBe(true);
      expect(cells[1].inCurrentMonth).toBe(true);
      expect(cells[6].dateStr).toBe('2026-11-21'); // Sat
    });

    it('correctly marks inCurrentMonth across month boundaries', () => {
      // Week of Nov 29 - Dec 5
      const cells = buildWeekCells('2026-11-30', 2026, 10, 0, '2026-11-16');
      expect(cells[0].dateStr).toBe('2026-11-29');
      expect(cells[0].inCurrentMonth).toBe(true);
      expect(cells[1].dateStr).toBe('2026-11-30');
      expect(cells[1].inCurrentMonth).toBe(true);
      expect(cells[2].dateStr).toBe('2026-12-01');
      expect(cells[2].inCurrentMonth).toBe(false); // In Dec, but year/month passed is Nov
    });
  });

  describe('defaultDateForMonth', () => {
    it('returns today for the current month', () => {
      const mockToday = new Date(2026, 10, 16);
      expect(defaultDateForMonth(2026, 10, mockToday)).toBe('2026-11-16');
    });

    it('returns the 1st of the month for other months', () => {
      const mockToday = new Date(2026, 10, 16);
      expect(defaultDateForMonth(2026, 9, mockToday)).toBe('2026-10-01');
      expect(defaultDateForMonth(2026, 11, mockToday)).toBe('2026-12-01');
      expect(defaultDateForMonth(2027, 0, mockToday)).toBe('2027-01-01');
    });
  });

  describe('shiftMonthView', () => {
    it('defaults to 1st of the month when shifting to non-current month', () => {
      const mockToday = new Date(2026, 10, 16); // November 16, 2026
      // From Nov 2026 to Dec 2026 (+1) -> 2026-12-01
      const next = shiftMonthView(2026, 10, '2026-11-16', 1, mockToday);
      expect(next).toEqual({ dateStr: '2026-12-01', year: 2026, monthIndex: 11 });

      // From Nov 2026 to Oct 2026 (-1) -> 2026-10-01
      const prev = shiftMonthView(2026, 10, '2026-11-16', -1, mockToday);
      expect(prev).toEqual({ dateStr: '2026-10-01', year: 2026, monthIndex: 9 });
    });

    it('defaults to today when shifting into the current month', () => {
      const mockToday = new Date(2026, 10, 16); // November 16, 2026
      // From Oct 2026 to Nov 2026 (+1, target is current month) -> 2026-11-16
      const toCurrentFromPrev = shiftMonthView(2026, 9, '2026-10-01', 1, mockToday);
      expect(toCurrentFromPrev).toEqual({ dateStr: '2026-11-16', year: 2026, monthIndex: 10 });

      // From Dec 2026 to Nov 2026 (-1, target is current month) -> 2026-11-16
      const toCurrentFromNext = shiftMonthView(2026, 11, '2026-12-01', -1, mockToday);
      expect(toCurrentFromNext).toEqual({ dateStr: '2026-11-16', year: 2026, monthIndex: 10 });
    });

    it('shifts across year boundaries defaulting to the 1st', () => {
      const mockToday = new Date(2026, 10, 16);
      const nextYear = shiftMonthView(2026, 11, '2026-12-01', 1, mockToday);
      expect(nextYear).toEqual({ dateStr: '2027-01-01', year: 2027, monthIndex: 0 });

      const prevYear = shiftMonthView(2026, 0, '2026-01-01', -1, mockToday);
      expect(prevYear).toEqual({ dateStr: '2025-12-01', year: 2025, monthIndex: 11 });
    });
  });
});

describe('month title swipe state', () => {
  it('stays centered and opaque at rest', () => {
    expect(computeMonthTitleSwipeState(0, true, true)).toEqual({
      translatePercent: 0,
      prevOpacity: 0,
      currentOpacity: 1,
      nextOpacity: 0,
    });
  });

  it('tracks left and right drag progress with crossfading opacities', () => {
    const leftDrag = computeMonthTitleSwipeState(-0.4, true, true);
    expect(leftDrag.translatePercent).toBeCloseTo(-40);
    expect(leftDrag.prevOpacity).toBe(0);
    expect(leftDrag.currentOpacity).toBeCloseTo(0.6);
    expect(leftDrag.nextOpacity).toBeCloseTo(0.4);

    const rightDrag = computeMonthTitleSwipeState(0.5, true, true);
    expect(rightDrag.translatePercent).toBeCloseTo(50);
    expect(rightDrag.prevOpacity).toBeCloseTo(0.5);
    expect(rightDrag.currentOpacity).toBeCloseTo(0.5);
    expect(rightDrag.nextOpacity).toBe(0);
  });

  it('clamps overswipe progress to [-1, 1]', () => {
    expect(computeMonthTitleSwipeState(-1.5, true, true)).toEqual({
      translatePercent: -100,
      prevOpacity: 0,
      currentOpacity: 0,
      nextOpacity: 1,
    });
    expect(computeMonthTitleSwipeState(1.5, true, true)).toEqual({
      translatePercent: 100,
      prevOpacity: 1,
      currentOpacity: 0,
      nextOpacity: 0,
    });
  });

  it('keeps the title stationary when swiping in a blocked direction', () => {
    expect(computeMonthTitleSwipeState(0.6, false, true)).toEqual({
      translatePercent: 0,
      prevOpacity: 0,
      currentOpacity: 1,
      nextOpacity: 0,
    });
    expect(computeMonthTitleSwipeState(-0.6, true, false)).toEqual({
      translatePercent: 0,
      prevOpacity: 0,
      currentOpacity: 1,
      nextOpacity: 0,
    });
  });
});

describe('header arrow stepping', () => {
  const mockToday = new Date(2026, 10, 19);

  it('stepCalendarView steps by month when expanded, matching swipe behavior', () => {
    expect(
      stepCalendarView({
        expanded: true,
        year: 2026,
        monthIndex: 10,
        selectedDateStr: '2026-11-19',
        delta: 1,
        today: mockToday,
      })
    ).toEqual({ dateStr: '2026-12-01', year: 2026, monthIndex: 11 });

    expect(
      stepCalendarView({
        expanded: true,
        year: 2026,
        monthIndex: 11,
        selectedDateStr: '2026-12-01',
        delta: -1,
        today: mockToday,
      })
    ).toEqual({ dateStr: '2026-11-19', year: 2026, monthIndex: 10 });
  });

  it('stepCalendarView steps by 7 days when collapsed, across month and year boundaries', () => {
    expect(
      stepCalendarView({
        expanded: false,
        year: 2026,
        monthIndex: 10,
        selectedDateStr: '2026-11-19',
        delta: 1,
        today: mockToday,
      })
    ).toEqual({ dateStr: '2026-11-26', year: 2026, monthIndex: 10 });

    expect(
      stepCalendarView({
        expanded: false,
        year: 2026,
        monthIndex: 11,
        selectedDateStr: '2026-12-28',
        delta: 1,
        today: mockToday,
      })
    ).toEqual({ dateStr: '2027-01-04', year: 2027, monthIndex: 0 });

    expect(
      stepCalendarView({
        expanded: false,
        year: 2026,
        monthIndex: 0,
        selectedDateStr: '2026-01-03',
        delta: -1,
        today: mockToday,
      })
    ).toEqual({ dateStr: '2025-12-27', year: 2025, monthIndex: 11 });
  });
});

describe('resolveNewTaskDefaults', () => {
  it('returns selectedDateStr in pure calendar view even when preference is undated', () => {
    expect(
      resolveNewTaskDefaults({
        activeView: 'calendar',
        showUndated: true,
        newTaskDefaultDate: 'undated',
        selectedDateStr: '2026-11-23',
      })
    ).toEqual({ dueAt: '2026-11-23', someday: false });
  });

  it('returns selectedDateStr in tasks view when preference is dated with Soon visible', () => {
    expect(
      resolveNewTaskDefaults({
        activeView: 'custom',
        showDated: true,
        showUndated: true,
        newTaskDefaultDate: 'dated',
        selectedDateStr: '2026-11-23',
      })
    ).toEqual({ dueAt: '2026-11-23', someday: false });
  });

  it('returns null (Soon) when preference is undated in tasks view with Soon visible', () => {
    expect(
      resolveNewTaskDefaults({
        activeView: 'custom',
        showDated: true,
        showUndated: true,
        newTaskDefaultDate: 'undated',
        selectedDateStr: '2026-11-23',
      }).dueAt
    ).toBeNull();
  });

  it('forces null (Soon) in tasks view when Calendar is hidden and Soon is visible', () => {
    expect(
      resolveNewTaskDefaults({
        activeView: 'custom',
        showDated: false,
        showUndated: true,
        newTaskDefaultDate: 'dated',
        selectedDateStr: '2026-11-23',
      })
    ).toEqual({ dueAt: null, someday: false });
  });

  it('forces null (Soon) in Soon view even when preference is dated', () => {
    expect(
      resolveNewTaskDefaults({
        activeView: 'soon',
        showUndated: true,
        newTaskDefaultDate: 'dated',
        selectedDateStr: '2026-11-23',
      })
    ).toEqual({ dueAt: null, someday: false });
  });

  it('forces dueAt null and someday true in Someday view', () => {
    expect(
      resolveNewTaskDefaults({
        activeView: 'someday',
        showUndated: true,
        newTaskDefaultDate: 'dated',
        selectedDateStr: '2026-11-23',
      })
    ).toEqual({ dueAt: null, someday: true });
  });

  it('uses selectedDateStr in calendar view when Soon is hidden even when preference is undated', () => {
    expect(
      resolveNewTaskDefaults({
        activeView: 'calendar',
        showUndated: false,
        newTaskDefaultDate: 'undated',
        selectedDateStr: '2026-11-23',
      }).dueAt
    ).toBe('2026-11-23');
  });

  it('forces null (Soon) in recurring view regardless of newTaskDefaultDate or showUndated', () => {
    expect(
      resolveNewTaskDefaults({
        activeView: 'recurring',
        showUndated: true,
        newTaskDefaultDate: 'dated',
        selectedDateStr: '2026-11-23',
      })
    ).toEqual({ dueAt: null, someday: false });
    expect(
      resolveNewTaskDefaults({
        activeView: 'recurring',
        showUndated: false,
        newTaskDefaultDate: 'undated',
        selectedDateStr: '2026-11-23',
      })
    ).toEqual({ dueAt: null, someday: false });
  });
});
