import { useCallback, useEffect, useRef, useState } from 'react';
import type { CalendarMonthHandle } from '../components/calendar/CalendarMonthView';
import { defaultDateForMonth, jumpToToday, stepCalendarView } from '../components/calendar/calendarNav';
import {
  readStoredCalendarCollapsedSections,
  readStoredCalendarCompletedCollapsed,
  readStoredCalendarExpanded,
  readStoredCalendarSelectedDate,
  saveStoredCalendarCollapsedSections,
  saveStoredCalendarCompletedCollapsed,
  saveStoredCalendarExpanded,
  saveStoredCalendarSelectedDate,
} from '../components/calendar/calendarStorage';
import { parseDate } from '../domain/dateUtils';
import { useLatest } from './useLatest';

interface UseCalendarStateParams {
  todayKey: string;
  isSplit: boolean;
}

export function useCalendarState({ todayKey, isSplit }: UseCalendarStateParams) {
  const [calSelectedDate, setCalSelectedDate] = useState<string | null>(() =>
    readStoredCalendarSelectedDate(todayKey)
  );
  const [calYear, setCalYear] = useState(() =>
    parseDate(calSelectedDate ?? todayKey).getFullYear()
  );
  const [calMonth, setCalMonth] = useState(() =>
    parseDate(calSelectedDate ?? todayKey).getMonth()
  );
  const [calExpanded, setCalExpanded] = useState<boolean>(readStoredCalendarExpanded);
  const [isMonthYearPickerOpen, setIsMonthYearPickerOpen] = useState(false);

  const monthViewRef = useRef<CalendarMonthHandle>(null);
  const calScrollRef = useRef<HTMLDivElement>(null);
  const prevTodayKeyRef = useRef(todayKey);

  useEffect(() => {
    saveStoredCalendarSelectedDate(calSelectedDate, todayKey);
  }, [calSelectedDate, todayKey]);

  // Roll the selected day and viewed month forward across midnight when viewing Today.
  useEffect(() => {
    const prevKey = prevTodayKeyRef.current;
    if (prevKey === todayKey) return;
    prevTodayKeyRef.current = todayKey;
    const prevDate = parseDate(prevKey);
    const nextDate = parseDate(todayKey);
    setCalSelectedDate((cur) => (cur === prevKey ? todayKey : cur));
    setCalYear((y) =>
      y === prevDate.getFullYear() && calMonth === prevDate.getMonth() ? nextDate.getFullYear() : y
    );
    setCalMonth((m) =>
      calYear === prevDate.getFullYear() && m === prevDate.getMonth() ? nextDate.getMonth() : m
    );
  }, [todayKey, calYear, calMonth]);

  const effectiveExpanded = isSplit ? true : calExpanded;
  const calViewRef = useLatest({
    year: calYear,
    monthIndex: calMonth,
    selectedDateStr: calSelectedDate,
  });

  useEffect(() => {
    saveStoredCalendarExpanded(calExpanded);
  }, [calExpanded]);

  const applyCalendarTarget = useCallback(
    (next: { year: number; monthIndex: number; dateStr: string }) => {
      monthViewRef.current?.cancelPendingSwipe();
      calViewRef.current = {
        year: next.year,
        monthIndex: next.monthIndex,
        selectedDateStr: next.dateStr,
      };
      setCalYear(next.year);
      setCalMonth(next.monthIndex);
      setCalSelectedDate(next.dateStr);
    },
    [calViewRef]
  );

  const handleStepCalendar = useCallback(
    (delta: -1 | 1) => {
      const current = calViewRef.current;
      applyCalendarTarget(
        stepCalendarView({
          expanded: effectiveExpanded,
          year: current.year,
          monthIndex: current.monthIndex,
          selectedDateStr: current.selectedDateStr,
          delta,
          today: new Date(),
        })
      );
    },
    [effectiveExpanded, applyCalendarTarget, calViewRef]
  );

  const handleJumpToToday = useCallback(() => {
    applyCalendarTarget(jumpToToday(new Date()));
  }, [applyCalendarTarget]);

  const handleSelectMonthYear = useCallback(
    (year: number, monthIndex: number) => {
      applyCalendarTarget({
        year,
        monthIndex,
        dateStr: defaultDateForMonth(year, monthIndex, new Date()),
      });
    },
    [applyCalendarTarget]
  );

  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>(
    (): Record<string, boolean> => ({
      ...readStoredCalendarCollapsedSections(),
      ...(readStoredCalendarCompletedCollapsed() ? { 'cal-completed': true } : {}),
    })
  );
  const isCalCompletedCollapsed = !!collapsedGroups['cal-completed'];
  useEffect(() => {
    saveStoredCalendarCompletedCollapsed(isCalCompletedCollapsed);
  }, [isCalCompletedCollapsed]);
  const isCalOverdueCollapsed = !!collapsedGroups['cal-overdue'];
  const isCalDayCollapsed = !!collapsedGroups['cal-day'];
  const isCalUndatedPeriodicCollapsed = !!collapsedGroups['cal-undated-periodic'];
  const isCalUndatedOnetimeCollapsed = !!collapsedGroups['cal-undated-onetime'];
  useEffect(() => {
    saveStoredCalendarCollapsedSections({
      'cal-overdue': isCalOverdueCollapsed,
      'cal-day': isCalDayCollapsed,
      'cal-undated-periodic': isCalUndatedPeriodicCollapsed,
      'cal-undated-onetime': isCalUndatedOnetimeCollapsed,
    });
  }, [
    isCalOverdueCollapsed,
    isCalDayCollapsed,
    isCalUndatedPeriodicCollapsed,
    isCalUndatedOnetimeCollapsed,
  ]);

  const toggleGroup = useCallback((id: string) => {
    setCollapsedGroups((prev) => ({ ...prev, [id]: !prev[id] }));
  }, []);

  const readCalScrollTop = useCallback(() => calScrollRef.current?.scrollTop ?? null, []);
  const restoreCalScrollTop = useCallback((scrollTop: number) => {
    if (calScrollRef.current) {
      calScrollRef.current.scrollTop = scrollTop;
    }
  }, []);

  return {
    calSelectedDate,
    setCalSelectedDate,
    calYear,
    setCalYear,
    calMonth,
    setCalMonth,
    calExpanded,
    setCalExpanded,
    effectiveExpanded,
    isMonthYearPickerOpen,
    setIsMonthYearPickerOpen,
    monthViewRef,
    calScrollRef,
    readCalScrollTop,
    restoreCalScrollTop,
    collapsedGroups,
    setCollapsedGroups,
    toggleGroup,
    applyCalendarTarget,
    handleStepCalendar,
    handleJumpToToday,
    handleSelectMonthYear,
  };
}
