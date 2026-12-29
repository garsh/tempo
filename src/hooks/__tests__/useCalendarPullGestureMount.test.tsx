// @vitest-environment happy-dom
import { act, type ReactElement, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CalendarMonthHandle } from '../../components/calendar/CalendarMonthView';
import { useCalendarPullGesture } from '../useCalendarPullGesture';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function mount(ui: ReactElement) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  act(() => {
    root.render(ui);
  });
  return {
    container,
    rerender(next: ReactElement) {
      act(() => {
        root.render(next);
      });
    },
    unmount() {
      act(() => root.unmount());
      container.remove();
    },
  };
}
describe('useCalendarPullGesture mounted', () => {
  const mounted: Array<() => void> = [];

  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    while (mounted.length > 0) {
      mounted.pop()!();
    }
    document.body.replaceChildren();
  });

  it('useCalendarPullGesture ignores non-primary mouse buttons', () => {
    const setCalExpanded = vi.fn();

    function PullHarness() {
      const calAreaRef = useRef<HTMLDivElement | null>(null);
      const calScrollRef = useRef<HTMLDivElement | null>(null);
      const monthViewRef = useRef<CalendarMonthHandle | null>(null);
      const { areaPointerProps } = useCalendarPullGesture({
        calAreaRef,
        calScrollRef,
        monthViewRef,
        calExpanded: false,
        setCalExpanded,
        active: true,
      });
      return (
        <div ref={calAreaRef} data-testid="pull-area" {...areaPointerProps}>
          <div ref={calScrollRef} />
        </div>
      );
    }

    const view = mount(<PullHarness />);
    mounted.push(view.unmount);

    const area = view.container.querySelector<HTMLElement>('[data-testid="pull-area"]')!;
    act(() => {
      area.dispatchEvent(
        new PointerEvent('pointerdown', {
          pointerType: 'mouse',
          button: 2,
          buttons: 2,
          clientY: 10,
          bubbles: true,
        })
      );
      window.dispatchEvent(
        new PointerEvent('pointermove', {
          pointerType: 'mouse',
          buttons: 2,
          clientY: 140,
          bubbles: true,
        })
      );
      window.dispatchEvent(
        new PointerEvent('pointerup', {
          pointerType: 'mouse',
          button: 2,
          buttons: 0,
          clientY: 140,
          bubbles: true,
        })
      );
    });
    expect(setCalExpanded).not.toHaveBeenCalled();
  });

});
