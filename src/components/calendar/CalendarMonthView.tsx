import { memo, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type Ref } from 'react';
import { buildMonthGrid, shiftMonth, weekdayLabels, type CalendarDayCell } from '../../domain/calendar';
import { formatLocaleDateObj, getDueDatePart, parseDate } from '../../domain/dateUtils';
import { getEarliestOccurrenceBound, getEffectiveEndOnDate, taskOccursOnDate } from '../../domain/fixedRecurrence';
import {
  getCompletedDateSet,
  isCompleted,
  isCompletedOnDate,
  isFixedOccurrenceSnoozed,
  isFixedRecurring,
  isSkippedOnDate,
} from '../../domain/taskPredicates';
import { useTodayKey } from '../../hooks/useTodayKey';
import { usePrefs } from '../../prefs/prefs';
import type { Task } from '../../types/task';
import { buildWeekCells, defaultDateForMonth, shiftWeek, type CalendarSwipeEvent } from './calendarNav';
import { useCalendarHorizontalSwipe } from './useCalendarHorizontalSwipe';

export const CALENDAR_ROW_HEIGHT = 36;
const CALENDAR_WEEK_COUNT = 6;
export const CALENDAR_EXPAND_DELTA = CALENDAR_ROW_HEIGHT * (CALENDAR_WEEK_COUNT - 1);

export type CalendarMonthHandle = {
  /** Move the open/closed grid with the finger. Does not re-render. */
  setPullProgress: (progress: number) => void;
  /** Ease to the committed open or closed height, then run `commit` so React matches it. */
  releasePull: (commit: () => void) => void;
  /** Abort any in-flight swipe snap timer and reset the horizontal track to 0. */
  cancelPendingSwipe: () => void;
};

interface CalendarMonthViewProps {
  tasks: Task[];
  year: number;
  monthIndex: number;
  selectedDateStr: string | null;
  expanded: boolean;
  collapsible?: boolean;
  rowHeight?: number;
  onToggleExpanded: (next?: boolean) => void;
  onMonthChange: (year: number, monthIndex: number) => void;
  onSelectDate: (dateStr: string) => void;
  onSwipeLeft?: () => void;
  onSwipeRight?: () => void;
  onSwipeProgress?: (event: CalendarSwipeEvent) => void;
  ref?: Ref<CalendarMonthHandle>;
}

/**
 * Collapsible calendar with 3-page carousel swiping.
 */
export const CalendarMonthView = memo(function CalendarMonthView({
  tasks,
  year,
  monthIndex,
  selectedDateStr,
  expanded,
  collapsible = true,
  rowHeight = CALENDAR_ROW_HEIGHT,
  onToggleExpanded,
  onMonthChange,
  onSelectDate,
  onSwipeLeft,
  onSwipeRight,
  onSwipeProgress,
  ref,
}: CalendarMonthViewProps) {
  const effectiveExpanded = collapsible ? expanded : true;
  const expandDelta = rowHeight * (CALENDAR_WEEK_COUNT - 1);
  const [{ weekStart, showOverdue }] = usePrefs();
  const todayStr = useTodayKey();
  const todayDate = useMemo(() => parseDate(todayStr), [todayStr]);
  const focusStr = selectedDateStr || todayStr;

  const containerRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const heightRef = useRef<HTMLDivElement>(null);
  const weekShiftRef = useRef<HTMLDivElement>(null);
  const pullingRef = useRef(false);
  const releaseFrameRef = useRef<number | null>(null);
  const pullLayoutRef = useRef({
    expanded: effectiveExpanded,
    selectedWeekIndex: 0,
    containerHeight: 0,
    gridTranslateY: 0,
    rowHeight,
    expandDelta,
  });

  const { justSwipedRef, isSnappingRef, onPointerDown, cancelPendingSwipe } =
    useCalendarHorizontalSwipe({
      containerRef,
      trackRef,
      pullingRef,
      effectiveExpanded,
      year,
      monthIndex,
      selectedDateStr,
      todayDate,
      onSwipeLeft,
      onSwipeRight,
      onSelectDate,
      onMonthChange,
      onSwipeProgress,
    });

  const dow = useMemo(() => weekdayLabels(weekStart), [weekStart]);

  const prevMonth = useMemo(() => shiftMonth(year, monthIndex, -1), [year, monthIndex]);
  const nextMonth = useMemo(() => shiftMonth(year, monthIndex, 1), [year, monthIndex]);

  const prevMonthGrid = useMemo(
    () => buildMonthGrid(prevMonth.year, prevMonth.monthIndex, todayDate, weekStart),
    [prevMonth.year, prevMonth.monthIndex, todayDate, weekStart]
  );
  const currentMonthGrid = useMemo(
    () => buildMonthGrid(year, monthIndex, todayDate, weekStart),
    [year, monthIndex, todayDate, weekStart]
  );
  const nextMonthGrid = useMemo(
    () => buildMonthGrid(nextMonth.year, nextMonth.monthIndex, todayDate, weekStart),
    [nextMonth.year, nextMonth.monthIndex, todayDate, weekStart]
  );

  const prevWeek = useMemo(() => shiftWeek(focusStr, -1), [focusStr]);
  const nextWeek = useMemo(() => shiftWeek(focusStr, 1), [focusStr]);

  const prevWeekCells = useMemo(
    () => buildWeekCells(prevWeek.dateStr, prevWeek.year, prevWeek.monthIndex, weekStart, todayStr),
    [prevWeek, weekStart, todayStr]
  );
  const nextWeekCells = useMemo(
    () => buildWeekCells(nextWeek.dateStr, nextWeek.year, nextWeek.monthIndex, weekStart, todayStr),
    [nextWeek, weekStart, todayStr]
  );

  const prevCells = effectiveExpanded ? prevMonthGrid : prevWeekCells;
  const currentCells = currentMonthGrid;
  const nextCells = effectiveExpanded ? nextMonthGrid : nextWeekCells;

  const prevHighlightStr = useMemo(
    () =>
      effectiveExpanded
        ? defaultDateForMonth(prevMonth.year, prevMonth.monthIndex, todayDate)
        : prevWeek.dateStr,
    [effectiveExpanded, prevMonth.year, prevMonth.monthIndex, todayDate, prevWeek.dateStr]
  );
  const nextHighlightStr = useMemo(
    () =>
      effectiveExpanded
        ? defaultDateForMonth(nextMonth.year, nextMonth.monthIndex, todayDate)
        : nextWeek.dateStr,
    [effectiveExpanded, nextMonth.year, nextMonth.monthIndex, todayDate, nextWeek.dateStr]
  );

  const visibleDateRangeKey = [
    prevCells[0]?.dateStr ?? '',
    prevCells[prevCells.length - 1]?.dateStr ?? '',
    currentCells[0]?.dateStr ?? '',
    currentCells[currentCells.length - 1]?.dateStr ?? '',
    nextCells[0]?.dateStr ?? '',
    nextCells[nextCells.length - 1]?.dateStr ?? '',
  ].join('|');

  const uniqueDates = useMemo(() => {
    const uniqueDateSet = new Set<string>();
    for (const grid of [prevCells, currentCells, nextCells]) {
      for (const cell of grid) uniqueDateSet.add(cell.dateStr);
    }
    return Array.from(uniqueDateSet).sort();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed by cell boundary dates so unchanged week grids reuse the sorted list
  }, [visibleDateRangeKey]);

  const dueDateSet = useMemo(() => {
    const set = new Set<string>();
    const recurringTasks: Task[] = [];
    for (const t of tasks) {
      if (t.deletedAt) continue;
      if (isFixedRecurring(t)) {
        recurringTasks.push(t);
      } else if (!isCompleted(t) && t.dueAt) {
        set.add(getDueDatePart(t.dueAt));
      }
    }
    if (recurringTasks.length > 0 && uniqueDates.length > 0) {
      const minDateStr = uniqueDates[0];
      const maxDateStr = uniqueDates[uniqueDates.length - 1];

      for (const t of recurringTasks) {
        const earliestBound = getEarliestOccurrenceBound(t);
        if (earliestBound > maxDateStr) continue;
        const effectiveEnd = getEffectiveEndOnDate(t);
        if (effectiveEnd && effectiveEnd < minDateStr) continue;
        const endAfterCount = t.recurrence?.endAfterCount;
        if (
          endAfterCount != null &&
          endAfterCount > 0 &&
          getCompletedDateSet(t).size >= endAfterCount
        ) {
          continue;
        }

        for (const dateStr of uniqueDates) {
          if (dateStr < earliestBound) continue;
          if (effectiveEnd && dateStr > effectiveEnd) break;
          if (set.has(dateStr)) continue;
          if (
            !isCompletedOnDate(t, dateStr) &&
            !isSkippedOnDate(t, dateStr) &&
            !isFixedOccurrenceSnoozed(t, dateStr) &&
            taskOccursOnDate(t, dateStr)
          ) {
            set.add(dateStr);
          }
        }
      }
    }
    return set;
  }, [tasks, uniqueDates]);

  const progress = effectiveExpanded ? 1 : 0;
  const containerHeight = rowHeight + progress * expandDelta;

  const [isExpanding, setIsExpanding] = useState(false);
  const prevExpandedRef = useRef(effectiveExpanded);

  useEffect(() => {
    const expandedChanged = prevExpandedRef.current !== effectiveExpanded;
    prevExpandedRef.current = effectiveExpanded;
    if (!expandedChanged) return;
    setIsExpanding(true);
    const timer = setTimeout(() => {
      setIsExpanding(false);
    }, 250);
    return () => clearTimeout(timer);
  }, [effectiveExpanded]);

  useEffect(() => {
    return () => {
      if (releaseFrameRef.current != null) {
        cancelAnimationFrame(releaseFrameRef.current);
        releaseFrameRef.current = null;
      }
    };
  }, []);

  const selectedWeekIndex = useMemo(() => {
    const idx = currentMonthGrid.findIndex((c) => c.dateStr === focusStr);
    return idx >= 0 ? Math.floor(idx / 7) : 0;
  }, [currentMonthGrid, focusStr]);

  const gridTranslateY = -selectedWeekIndex * rowHeight * (1 - progress);
  useLayoutEffect(() => {
    pullLayoutRef.current = {
      expanded: effectiveExpanded,
      selectedWeekIndex,
      containerHeight,
      gridTranslateY,
      rowHeight,
      expandDelta,
    };
  });

  useImperativeHandle(
    ref,
    () => ({
      setPullProgress(pRaw: number) {
        if (releaseFrameRef.current != null) {
          cancelAnimationFrame(releaseFrameRef.current);
          releaseFrameRef.current = null;
        }
        pullingRef.current = true;
        const p = Math.max(0, Math.min(1, pRaw));
        const { selectedWeekIndex: week, rowHeight: rh, expandDelta: ed } = pullLayoutRef.current;
        const heightEl = heightRef.current;
        const shiftEl = weekShiftRef.current;
        if (heightEl) {
          heightEl.style.transition = 'none';
          heightEl.style.height = `${rh + p * ed}px`;
        }
        if (shiftEl) {
          shiftEl.style.transition = 'none';
          shiftEl.style.transform = `translateY(${-week * rh * (1 - p)}px)`;
        }
      },
      releasePull(commit: () => void) {
        pullingRef.current = false;
        const heightEl = heightRef.current;
        const shiftEl = weekShiftRef.current;
        const { containerHeight: targetHeight, gridTranslateY: targetTranslateY } =
          pullLayoutRef.current;
        if (heightEl) {
          heightEl.style.transition = 'height 200ms ease-out';
          heightEl.style.height = `${targetHeight}px`;
        }
        if (shiftEl) {
          shiftEl.style.transition = 'transform 200ms ease-out';
          shiftEl.style.transform = `translateY(${targetTranslateY}px)`;
        }
        const outer = requestAnimationFrame(() => {
          releaseFrameRef.current = requestAnimationFrame(() => {
            releaseFrameRef.current = null;
            commit();
          });
        });
        releaseFrameRef.current = outer;
      },
      cancelPendingSwipe,
    }),
    [cancelPendingSwipe]
  );

  const prevGridKey = effectiveExpanded
    ? `m-${prevMonth.year}-${prevMonth.monthIndex}`
    : `w-${prevWeek.dateStr}`;
  const currentGridKey = `m-${year}-${monthIndex}`;
  const nextGridKey = effectiveExpanded
    ? `m-${nextMonth.year}-${nextMonth.monthIndex}`
    : `w-${nextWeek.dateStr}`;

  const renderCells = (
    cells: CalendarDayCell[],
    highlightDateStr: string,
    isCurrentPage: boolean = false,
    gridKey: string = ''
  ) => (
    <div key={gridKey} className="grid grid-cols-7">
      {cells.map((cell, idx) => {
        const selected = highlightDateStr === cell.dateStr;
        const isToday = cell.dateStr === todayStr;
        const hasTasks = dueDateSet.has(cell.dateStr);
        const isOverduePast = showOverdue && cell.dateStr < todayStr && hasTasks;
        const rowIdx = Math.floor(idx / 7);
        const muted =
          (progress > 0.05 || (isCurrentPage && rowIdx !== selectedWeekIndex)) &&
          !cell.inCurrentMonth;
        const isHiddenCollapsedRow =
          isCurrentPage && !effectiveExpanded && rowIdx !== selectedWeekIndex;
        const isInteractiveCell = isCurrentPage && !isHiddenCollapsedRow;
        const fullDateLabel = isInteractiveCell
          ? `${formatLocaleDateObj(cell.date, {
              weekday: 'long',
              month: 'long',
              day: 'numeric',
              year: 'numeric',
            })}${isOverduePast ? ', overdue tasks' : hasTasks ? ', tasks scheduled' : ''}`
          : undefined;
        return (
          <button
            key={`${gridKey}-${cell.dateStr}`}
            data-date={isCurrentPage ? cell.dateStr : undefined}
            tabIndex={isInteractiveCell ? undefined : -1}
            aria-hidden={isInteractiveCell ? undefined : true}
            aria-current={isInteractiveCell && isToday ? 'date' : undefined}
            aria-pressed={isInteractiveCell ? selected : undefined}
            aria-label={fullDateLabel}
            type="button"
            style={{ height: `${rowHeight}px` }}
            onClick={() => {
              if (justSwipedRef.current || isSnappingRef.current) return;
              onSelectDate(cell.dateStr);
              if (cell.date.getFullYear() !== year || cell.date.getMonth() !== monthIndex) {
                onMonthChange(cell.date.getFullYear(), cell.date.getMonth());
              }
            }}
            className="relative flex items-center justify-center rounded-xl hover:bg-sidebar/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent transition-colors cursor-pointer"
          >
            <span
              className={`${
                rowHeight >= 52
                  ? 'w-9 h-9 text-[15px]'
                  : rowHeight >= 40
                    ? 'w-8 h-8 text-[14px]'
                    : 'w-7 h-7 text-[15px]'
              } inline-flex items-center justify-center rounded-full leading-none font-semibold ${
                selected
                  ? 'bg-accent text-white'
                  : isToday
                    ? 'bg-accent-soft text-accent dark:text-blue-300 ring-1 ring-inset ring-accent/80 font-bold'
                    : muted
                      ? 'text-muted'
                      : 'text-ink'
              }`}
            >
              {cell.date.getDate()}
            </span>
            <span
              aria-hidden="true"
              className={`pointer-events-none absolute left-1/2 -translate-x-1/2 top-1/2 ${
                rowHeight >= 52 ? 'mt-2.5' : 'mt-2'
              } w-3 h-0.5 rounded-full ${
                !hasTasks
                  ? 'opacity-0'
                  : selected
                    ? isOverduePast
                      ? 'bg-red-200'
                      : 'bg-white/90'
                    : isOverduePast
                      ? muted
                        ? 'bg-overdue/40'
                        : 'bg-overdue'
                      : muted
                        ? 'bg-muted'
                        : 'bg-accent'
              }`}
            />
          </button>
        );
      })}
    </div>
  );

  return (
    <div
      ref={containerRef}
      className="select-none touch-pan-y"
      style={{ touchAction: 'pan-y' }}
      onPointerDown={onPointerDown}
    >
      <div className="grid grid-cols-7 text-[13px] font-medium text-muted">
        {dow.map((d) => (
          <div key={d} className="text-center py-1">
            {d}
          </div>
        ))}
      </div>

      <div
        ref={heightRef}
        style={{ height: `${containerHeight}px` }}
        className="overflow-hidden relative w-full transition-[height] duration-200 ease-out"
      >
        <div
          ref={trackRef}
          style={{
            transform: 'translateX(0px)',
            willChange: 'transform',
          }}
          className="w-full relative"
        >
          <div
            style={{ position: 'absolute', top: 0, left: '-100%', width: '100%' }}
            aria-hidden="true"
          >
            {renderCells(prevCells, prevHighlightStr, false, prevGridKey)}
          </div>

          <div
            ref={weekShiftRef}
            style={{
              position: 'relative',
              top: 0,
              left: 0,
              width: '100%',
              transform: `translateY(${gridTranslateY}px)`,
              ...(isExpanding ? { transition: 'transform 200ms ease-out' } : {}),
            }}
          >
            {renderCells(currentCells, focusStr, true, currentGridKey)}
          </div>

          <div
            style={{ position: 'absolute', top: 0, left: '100%', width: '100%' }}
            aria-hidden="true"
          >
            {renderCells(nextCells, nextHighlightStr, false, nextGridKey)}
          </div>
        </div>
      </div>

      {collapsible && (
        <button
          type="button"
          onClick={() => onToggleExpanded()}
          aria-label={effectiveExpanded ? 'Collapse calendar' : 'Expand calendar'}
          className="w-full flex justify-center pt-1.5 pb-1 cursor-pointer group"
        >
          <span className="w-9 h-1 rounded-full bg-line group-hover:bg-muted transition-colors" />
        </button>
      )}
    </div>
  );
});
