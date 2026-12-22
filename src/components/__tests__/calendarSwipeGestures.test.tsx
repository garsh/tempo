// @vitest-environment happy-dom
import { act, useCallback, useRef, useState, type ReactElement, type RefObject } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CALENDAR_EXPAND_DELTA,
  CALENDAR_ROW_HEIGHT,
  type CalendarMonthHandle,
  CalendarMonthView,
} from '../calendar/CalendarMonthView';
import { type CalendarSwipeEvent, calendarHeaderTitle, shiftWeek } from '../calendar/calendarNav';
import { SwipeableMonthTitle, type SwipeableMonthTitleHandle } from '../calendar/SwipeableMonthTitle';
import { shiftMonth } from '../../domain/calendar';
import { resetPrefsCache } from '../../prefs/prefs';
import type { Task } from '../../types/task';
function task(partial: Partial<Task> & Pick<Task, 'id' | 'title'>): Task {
  return {
    createdAt: 1,
    updatedAt: 1,
    completionHistory: [],
    dueAt: '2026-11-18',
    ...partial,
  };
}

function mount(ui: ReactElement) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  act(() => {
    root.render(ui);
  });
  return {
    container,
    unmount() {
      act(() => root.unmount());
      container.remove();
    },
  };
}

function pointer(
  type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel',
  x: number,
  y: number,
  buttons: number
): PointerEvent {
  return new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: x,
    clientY: y,
    pointerId: 1,
    pointerType: 'mouse',
    button: 0,
    buttons,
  });
}

function visibleDotsOnDay(container: HTMLElement, dayNum: string): number {
  return [...container.querySelectorAll('button')].filter((button) => {
    if (button.closest('[aria-hidden="true"]')) return false;
    const spans = button.querySelectorAll('span');
    if (spans[0]?.textContent !== dayNum) return false;
    return spans[1] != null && !spans[1].className.includes('opacity-0');
  }).length;
}

beforeEach(() => {
  localStorage.clear();
  resetPrefsCache();
});

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});


describe('CalendarMonthView', () => {
  function renderMonth(opts: {
    tasks?: Task[];
    expanded?: boolean;
    onSelectDate?: (date: string) => void;
    onMonthChange?: (year: number, month: number) => void;
  }) {
    const onSelectDate = opts.onSelectDate ?? vi.fn();
    const onMonthChange = opts.onMonthChange ?? vi.fn();
    const view = mount(
      <CalendarMonthView
        tasks={opts.tasks ?? []}
        year={2026}
        monthIndex={10}
        selectedDateStr="2026-11-16"
        expanded={opts.expanded ?? true}
        onToggleExpanded={vi.fn()}
        onSelectDate={onSelectDate}
        onMonthChange={onMonthChange}
      />
    );
    const root = view.container.firstElementChild as HTMLElement;
    Object.defineProperty(root, 'offsetWidth', { configurable: true, value: 360 });
    return { ...view, root, onSelectDate, onMonthChange };
  }

  it('moves the grid height with the finger without a new render from the parent', () => {
    const ref = { current: null as CalendarMonthHandle | null };
    const view = mount(
      <CalendarMonthView
        ref={ref}
        tasks={[]}
        year={2026}
        monthIndex={10}
        selectedDateStr="2026-11-16"
        expanded={false}
        onToggleExpanded={vi.fn()}
        onSelectDate={vi.fn()}
        onMonthChange={vi.fn()}
      />
    );
    const grid = view.container.querySelector<HTMLElement>('.overflow-hidden');
    expect(grid?.style.height).toBe(`${CALENDAR_ROW_HEIGHT}px`);
    expect(ref.current).not.toBeNull();
    act(() => {
      ref.current?.setPullProgress(0.5);
    });
    expect(grid?.style.height).toBe(`${CALENDAR_ROW_HEIGHT + CALENDAR_EXPAND_DELTA * 0.5}px`);
    act(() => {
      ref.current?.releasePull(() => {});
    });
    expect(grid?.style.height).toBe(`${CALENDAR_ROW_HEIGHT}px`);
    view.unmount();
  });

  it('sizes the grid to the week strip or the full month', () => {
    const collapsed = renderMonth({ expanded: false });
    const grid = collapsed.container.querySelector<HTMLElement>('.overflow-hidden');
    expect(grid?.style.height).toBe(`${CALENDAR_ROW_HEIGHT}px`);
    collapsed.unmount();

    const open = renderMonth({ expanded: true });
    const full = open.container.querySelector<HTMLElement>('.overflow-hidden');
    expect(full?.style.height).toBe(`${CALENDAR_ROW_HEIGHT + CALENDAR_EXPAND_DELTA}px`);
    open.unmount();
  });

  it('shows a dot only on days that still have an open task', () => {
    const open = renderMonth({
      tasks: [task({ id: 'dentist', title: 'Dentist', dueAt: '2026-11-18' })],
    });
    expect(visibleDotsOnDay(open.container, '18')).toBe(1);
    open.unmount();

    const done = renderMonth({
      tasks: [
        task({ id: 'dentist', title: 'Dentist', dueAt: '2026-11-18', completedAt: 1 }),
      ],
    });
    expect(visibleDotsOnDay(done.container, '18')).toBe(0);
    done.unmount();

    const recurringOpen = renderMonth({
      tasks: [
        task({
          id: 'routine',
          title: 'Routine',
          dueAt: '2026-11-18',
          recurrence: { type: 'fixed_interval', intervalUnit: 'days', intervalValue: 1 },
        }),
      ],
    });
    expect(visibleDotsOnDay(recurringOpen.container, '18')).toBe(1);
    recurringOpen.unmount();

    const recurringDone = renderMonth({
      tasks: [
        task({
          id: 'routine',
          title: 'Routine',
          dueAt: '2026-11-19',
          recurrence: { type: 'fixed_interval', intervalUnit: 'days', intervalValue: 1 },
          completionHistory: [new Date(2026, 10, 18, 12, 0).getTime()],
        }),
      ],
    });
    expect(visibleDotsOnDay(recurringDone.container, '18')).toBe(0);
    expect(visibleDotsOnDay(recurringDone.container, '19')).toBe(1);
    recurringDone.unmount();
  });

  it('selects the next month after a left swipe and ignores a vertical drag', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 10, 16, 12, 0));
    const onSelectDate = vi.fn();
    const onMonthChange = vi.fn();
    const view = renderMonth({ expanded: true, onSelectDate, onMonthChange });

    act(() => {
      view.root.dispatchEvent(pointer('pointerdown', 200, 40, 1));
      view.root.dispatchEvent(pointer('pointermove', 80, 42, 1));
      view.root.dispatchEvent(pointer('pointerup', 80, 42, 0));
      vi.advanceTimersByTime(350);
    });
    expect(onSelectDate).toHaveBeenCalledWith('2026-12-01');
    expect(onMonthChange).toHaveBeenCalledWith(2026, 11);
    view.unmount();

    const vertical = renderMonth({ expanded: true });
    act(() => {
      vertical.root.dispatchEvent(pointer('pointerdown', 40, 20, 1));
      vertical.root.dispatchEvent(pointer('pointermove', 42, 80, 1));
      vertical.root.dispatchEvent(pointer('pointerup', 42, 80, 0));
      vi.advanceTimersByTime(350);
    });
    expect(vertical.onSelectDate).not.toHaveBeenCalled();
    expect(vertical.onMonthChange).not.toHaveBeenCalled();
    vertical.unmount();
  });

  it('steps one week when the grid is collapsed', () => {
    vi.useFakeTimers();
    const onSelectDate = vi.fn();
    const view = renderMonth({ expanded: false, onSelectDate });
    act(() => {
      view.root.dispatchEvent(pointer('pointerdown', 200, 20, 1));
      view.root.dispatchEvent(pointer('pointermove', 80, 22, 1));
      view.root.dispatchEvent(pointer('pointerup', 80, 22, 0));
      vi.advanceTimersByTime(350);
    });
    expect(onSelectDate).toHaveBeenCalledWith('2026-11-23');
    view.unmount();
  });
});

describe('SwipeableMonthTitle + CalendarMonthView integration', () => {
  function Harness({
    initialYear = 2026,
    initialMonth = 10,
    initialDate = '2026-11-16',
    initialExpanded = true,
    onTitleClick,
    onRender,
    onMonthChange: onMonthChangeSpy,
    monthViewRef,
  }: {
    initialYear?: number;
    initialMonth?: number;
    initialDate?: string;
    initialExpanded?: boolean;
    onTitleClick?: () => void;
    onRender?: () => void;
    onMonthChange?: (year: number, month: number) => void;
    monthViewRef?: RefObject<CalendarMonthHandle | null>;
  }) {
    const [year, setYear] = useState(initialYear);
    const [month, setMonth] = useState(initialMonth);
    const [selectedDate, setSelectedDate] = useState(initialDate);
    const [expanded, setExpanded] = useState(initialExpanded);
    const titleRef = useRef<SwipeableMonthTitleHandle>(null);

    onRender?.();

    const prevTarget = expanded ? shiftMonth(year, month, -1) : shiftWeek(selectedDate, -1);
    const nextTarget = expanded ? shiftMonth(year, month, 1) : shiftWeek(selectedDate, 1);
    const handleSwipeProgress = useCallback((event: CalendarSwipeEvent) => {
      titleRef.current?.applySwipe(event);
    }, []);

    return (
      <div>
        <SwipeableMonthTitle
          ref={titleRef}
          prevTitle={calendarHeaderTitle(prevTarget.year, prevTarget.monthIndex, 'en-US')}
          currentTitle={calendarHeaderTitle(year, month, 'en-US')}
          nextTitle={calendarHeaderTitle(nextTarget.year, nextTarget.monthIndex, 'en-US')}
          canSwipePrev={prevTarget.year !== year || prevTarget.monthIndex !== month}
          canSwipeNext={nextTarget.year !== year || nextTarget.monthIndex !== month}
          expanded={expanded}
          onClick={() => {
            onTitleClick?.();
            setExpanded((prev) => !prev);
          }}
        />
        <CalendarMonthView
          ref={monthViewRef}
          tasks={[]}
          year={year}
          monthIndex={month}
          selectedDateStr={selectedDate}
          expanded={expanded}
          onToggleExpanded={() => setExpanded((prev) => !prev)}
          onSelectDate={setSelectedDate}
          onMonthChange={(y, m) => {
            onMonthChangeSpy?.(y, m);
            setYear(y);
            setMonth(m);
          }}
          onSwipeProgress={handleSwipeProgress}
        />
      </div>
    );
  }

  function queryElements(container: HTMLElement) {
    const button = container.querySelector<HTMLButtonElement>('header button, button');
    const track = container.querySelector<HTMLElement>('.month-title-track');
    const prevSlide = container.querySelector<HTMLElement>('[data-slot="prev"]');
    const currentSlide = container.querySelector<HTMLElement>('[data-slot="current"]');
    const nextSlide = container.querySelector<HTMLElement>('[data-slot="next"]');
    const calRoot = container.querySelector<HTMLElement>('.select-none.touch-pan-y');
    if (!button || !track || !prevSlide || !currentSlide || !nextSlide || !calRoot) {
      throw new Error('SwipeableMonthTitle + CalendarMonthView DOM nodes missing');
    }
    Object.defineProperty(calRoot, 'offsetWidth', { configurable: true, value: 360 });
    return { button, track, prevSlide, currentSlide, nextSlide, calRoot };
  }

  it('tracks drag, snaps to next month without parent re-render, and resets cleanly on commit', () => {
    vi.useFakeTimers();
    const onRender = vi.fn();
    const view = mount(<Harness onRender={onRender} />);
    const { track, prevSlide, currentSlide, nextSlide, calRoot } = queryElements(view.container);

    expect(onRender).toHaveBeenCalledTimes(1);
    expect(currentSlide.textContent).toBe('November 2026');
    expect(track.style.getPropertyValue('--month-title-x')).toBe('0%');

    act(() => {
      calRoot.dispatchEvent(pointer('pointerdown', 200, 40, 1));
      calRoot.dispatchEvent(pointer('pointermove', 20, 42, 1));
    });

    expect(onRender).toHaveBeenCalledTimes(1);
    expect(track.dataset.snapping).toBeUndefined();
    expect(track.style.getPropertyValue('--month-title-x')).toBe('-50%');
    expect(prevSlide.style.getPropertyValue('--month-title-opacity')).toBe('0');
    expect(currentSlide.style.getPropertyValue('--month-title-opacity')).toBe('0.5');
    expect(nextSlide.style.getPropertyValue('--month-title-opacity')).toBe('0.5');

    act(() => {
      calRoot.dispatchEvent(pointer('pointerup', 20, 42, 0));
    });

    expect(onRender).toHaveBeenCalledTimes(1);
    expect(track.dataset.snapping).toBe('true');
    expect(track.style.getPropertyValue('--month-title-snap-ms')).toBe('350ms');
    expect(track.style.getPropertyValue('--month-title-x')).toBe('-100%');
    expect(currentSlide.style.getPropertyValue('--month-title-opacity')).toBe('0');
    expect(nextSlide.style.getPropertyValue('--month-title-opacity')).toBe('1');

    act(() => {
      vi.advanceTimersByTime(350);
    });

    expect(onRender).toHaveBeenCalledTimes(2);
    expect(currentSlide.textContent).toBe('December 2026');
    expect(track.dataset.snapping).toBeUndefined();
    expect(track.style.getPropertyValue('--month-title-x')).toBe('0%');
    expect(currentSlide.style.getPropertyValue('--month-title-opacity')).toBe('1');
    expect(nextSlide.style.getPropertyValue('--month-title-opacity')).toBe('0');
    view.unmount();
  });

  it('snaps back to 0% on a slow drag below threshold and clears snapping after 350ms', () => {
    vi.useFakeTimers();
    const view = mount(<Harness />);
    const { track, currentSlide, nextSlide, calRoot } = queryElements(view.container);

    act(() => {
      calRoot.dispatchEvent(pointer('pointerdown', 200, 40, 1));
      vi.advanceTimersByTime(300);
      calRoot.dispatchEvent(pointer('pointermove', 164, 42, 1));
    });

    expect(track.style.getPropertyValue('--month-title-x')).toBe('-10%');

    act(() => {
      calRoot.dispatchEvent(pointer('pointerup', 164, 42, 0));
    });

    expect(track.dataset.snapping).toBe('true');
    expect(track.style.getPropertyValue('--month-title-x')).toBe('0%');
    expect(currentSlide.style.getPropertyValue('--month-title-opacity')).toBe('1');
    expect(nextSlide.style.getPropertyValue('--month-title-opacity')).toBe('0');

    act(() => {
      vi.advanceTimersByTime(350);
    });

    expect(currentSlide.textContent).toBe('November 2026');
    expect(track.dataset.snapping).toBeUndefined();
    expect(track.style.getPropertyValue('--month-title-x')).toBe('0%');
    view.unmount();
  });

  it('keeps the month title stationary when swiping weeks within the same month', () => {
    const view = mount(<Harness initialExpanded={false} initialDate="2026-11-16" />);
    const { track, currentSlide, nextSlide, calRoot } = queryElements(view.container);

    act(() => {
      calRoot.dispatchEvent(pointer('pointerdown', 200, 20, 1));
      calRoot.dispatchEvent(pointer('pointermove', 20, 22, 1));
    });

    expect(track.style.getPropertyValue('--month-title-x')).toBe('0%');
    expect(currentSlide.style.getPropertyValue('--month-title-opacity')).toBe('1');
    expect(nextSlide.style.getPropertyValue('--month-title-opacity')).toBe('0');
    view.unmount();
  });

  it('slides toward the next month in collapsed mode only in the month-crossing direction', () => {
    const view = mount(<Harness initialExpanded={false} initialDate="2026-11-26" />);
    const { track, currentSlide, nextSlide, calRoot } = queryElements(view.container);

    // Swiping right stays in November (canSwipePrev = false)
    act(() => {
      calRoot.dispatchEvent(pointer('pointerdown', 200, 20, 1));
      calRoot.dispatchEvent(pointer('pointermove', 290, 22, 1));
    });
    expect(track.style.getPropertyValue('--month-title-x')).toBe('0%');
    expect(currentSlide.style.getPropertyValue('--month-title-opacity')).toBe('1');

    act(() => {
      calRoot.dispatchEvent(pointer('pointercancel', 290, 22, 0));
    });

    // Swiping left crosses into December (canSwipeNext = true)
    act(() => {
      calRoot.dispatchEvent(pointer('pointerdown', 200, 20, 1));
      calRoot.dispatchEvent(pointer('pointermove', 20, 22, 1));
    });
    expect(nextSlide.textContent).toBe('December 2026');
    expect(track.style.getPropertyValue('--month-title-x')).toBe('-50%');
    expect(currentSlide.style.getPropertyValue('--month-title-opacity')).toBe('0.5');
    expect(nextSlide.style.getPropertyValue('--month-title-opacity')).toBe('0.5');
    view.unmount();
  });

  it('resets the title track immediately on pointercancel', () => {
    const view = mount(<Harness />);
    const { track, currentSlide, nextSlide, calRoot } = queryElements(view.container);

    act(() => {
      calRoot.dispatchEvent(pointer('pointerdown', 200, 40, 1));
      calRoot.dispatchEvent(pointer('pointermove', 110, 42, 1));
    });
    expect(track.style.getPropertyValue('--month-title-x')).toBe('-25%');

    act(() => {
      calRoot.dispatchEvent(pointer('pointercancel', 110, 42, 0));
    });
    expect(track.dataset.snapping).toBeUndefined();
    expect(track.style.getPropertyValue('--month-title-x')).toBe('0%');
    expect(currentSlide.style.getPropertyValue('--month-title-opacity')).toBe('1');
    expect(nextSlide.style.getPropertyValue('--month-title-opacity')).toBe('0');
    view.unmount();
  });

  it('hides duplicate/adjacent titles from assistive tech and forwards clicks', () => {
    const onTitleClick = vi.fn();
    const view = mount(<Harness initialExpanded={true} onTitleClick={onTitleClick} />);
    const { button, prevSlide, currentSlide, nextSlide } = queryElements(view.container);

    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(prevSlide.getAttribute('aria-hidden')).toBe('true');
    expect(nextSlide.getAttribute('aria-hidden')).toBe('true');
    expect(currentSlide.getAttribute('aria-hidden')).toBeNull();

    const sizers = [...button.querySelectorAll<HTMLElement>('.invisible')];
    expect(sizers).toHaveLength(3);
    expect(sizers.every((el) => el.getAttribute('aria-hidden') === 'true')).toBe(true);

    act(() => {
      button.click();
    });
    expect(onTitleClick).toHaveBeenCalledTimes(1);
    expect(button.getAttribute('aria-expanded')).toBe('false');
    view.unmount();
  });

  it('aborts an in-flight swipe snap and resets track and title on cancelPendingSwipe()', () => {
    vi.useFakeTimers();
    const onMonthChange = vi.fn();
    const monthViewRef: RefObject<CalendarMonthHandle | null> = { current: null };
    const view = mount(<Harness onMonthChange={onMonthChange} monthViewRef={monthViewRef} />);
    const { track, currentSlide, nextSlide, calRoot } = queryElements(view.container);

    act(() => {
      calRoot.dispatchEvent(pointer('pointerdown', 200, 40, 1));
      calRoot.dispatchEvent(pointer('pointermove', 20, 42, 1));
      calRoot.dispatchEvent(pointer('pointerup', 20, 42, 0));
    });

    expect(track.dataset.snapping).toBe('true');
    expect(track.style.getPropertyValue('--month-title-x')).toBe('-100%');

    act(() => {
      monthViewRef.current?.cancelPendingSwipe();
    });

    expect(track.dataset.snapping).toBeUndefined();
    expect(track.style.getPropertyValue('--month-title-x')).toBe('0%');
    expect(currentSlide.style.getPropertyValue('--month-title-opacity')).toBe('1');
    expect(nextSlide.style.getPropertyValue('--month-title-opacity')).toBe('0');

    act(() => {
      vi.advanceTimersByTime(400);
    });

    expect(onMonthChange).not.toHaveBeenCalled();
    expect(currentSlide.textContent).toBe('November 2026');
    view.unmount();
  });
});
