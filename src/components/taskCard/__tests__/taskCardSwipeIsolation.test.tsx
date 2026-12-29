// @vitest-environment happy-dom
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Task } from '../../../types/task';
import { completionTimestampForDate } from '../../../domain/dateUtils';
import { TaskCard } from '../TaskCard';
import { SWIPE_DRAWER_WIDTH_WITH_SKIP } from '../useTaskCardSwipe';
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

function makeTask(id: string, title: string, overrides: Partial<Task> = {}): Task {
  return {
    id,
    title,
    dueAt: null,
    recurrence: null,
    completionHistory: [],
    createdAt: 1000,
    updatedAt: 1000,
    ...overrides,
  };
}

function dispatchTouch(target: EventTarget, type: string, clientX: number, clientY: number) {
  const evt = new Event(type, { bubbles: true, cancelable: true }) as Event & {
    touches: Array<{ clientX: number; clientY: number }>;
    changedTouches: Array<{ clientX: number; clientY: number }>;
  };
  const pt = [{ clientX, clientY }];
  Object.defineProperty(evt, 'touches', { value: type === 'touchend' ? [] : pt });
  Object.defineProperty(evt, 'changedTouches', { value: pt });
  act(() => {
    target.dispatchEvent(evt);
  });
  return evt;
}
describe('TaskCard swipe isolation', () => {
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

  it('isolates swipe exclusion by card instance, releases mouse drags on window, and disables Skip on completed occurrences', () => {
    const shared = makeTask('dup-1', 'Duplicate row task', {
      dueAt: '2026-11-23',
      recurrence: {
        type: 'fixed_interval',
        intervalValue: 1,
        intervalUnit: 'weeks',
        weekdays: [1],
      },
    });

    const completedTs = completionTimestampForDate('2026-11-23');
    const view = mount(
      <div>
        <TaskCard task={shared} occurrenceDateStr="2026-11-23" onComplete={vi.fn()} />
        <TaskCard
          task={{
            ...shared,
            completedAt: completedTs,
            completionHistory: [completedTs],
          }}
          occurrenceDateStr="2026-11-23"
          onComplete={vi.fn()}
          onUncomplete={vi.fn()}
          onRequestSkipOccurrence={vi.fn()}
        />
      </div>
    );
    mounted.push(view.unmount);

    const bodies = Array.from(view.container.querySelectorAll<HTMLElement>('[data-testid="task-card-body"]'));
    const drawers = Array.from(
      view.container.querySelectorAll<HTMLElement>('[data-testid="task-action-drawer"]')
    );
    expect(bodies).toHaveLength(2);
    expect(drawers).toHaveLength(2);

    // Swipe open card 1 via touch. The row stays put; the tray covers the right side.
    dispatchTouch(bodies[0], 'touchstart', 180, 40);
    dispatchTouch(bodies[0], 'touchmove', 100, 42);
    dispatchTouch(bodies[0], 'touchend', 100, 42);
    expect(bodies[0].style.transform || '').toBe('');
    expect(drawers[0].style.transform).toBe('translateX(0px)');

    // Second card is completed: Skip button is disabled with clear explanation
    const cards = Array.from(view.container.querySelectorAll<HTMLElement>('[data-testid="task-card"]'));
    const completedSkip = cards[1].querySelector<HTMLButtonElement>('button[aria-label="Skip Occurrence"]')!;
    expect(completedSkip.disabled).toBe(true);
    expect(completedSkip.getAttribute('aria-description')).toContain('Already completed for this date');

    // Mouse swipe on an editable third instance tracks via window pointermove/pointerup even off-element
    const editableView = mount(
      <TaskCard task={shared} occurrenceDateStr="2026-11-23" onComplete={vi.fn()} />
    );
    mounted.push(editableView.unmount);
    const row3 = editableView.container.querySelector<HTMLElement>('[data-testid="task-card-body"]')!;
    const drawer3 = editableView.container.querySelector<HTMLElement>('[data-testid="task-action-drawer"]')!;

    act(() => {
      row3.dispatchEvent(
        new PointerEvent('pointerdown', {
          pointerType: 'mouse',
          button: 0,
          buttons: 1,
          clientX: 180,
          clientY: 40,
          bubbles: true,
        })
      );
    });
    act(() => {
      window.dispatchEvent(
        new PointerEvent('pointermove', {
          pointerType: 'mouse',
          buttons: 1,
          clientX: 100,
          clientY: 42,
          bubbles: true,
        })
      );
    });
    expect(row3.style.transform || '').toBe('');
    expect(drawer3.style.transform).toBe(`translateX(${SWIPE_DRAWER_WIDTH_WITH_SKIP - 80}px)`);
    // Because each card registers its own useId() key, opening another card closes card 1 even with identical task.id
    act(() => {
      window.dispatchEvent(
        new PointerEvent('pointerup', {
          pointerType: 'mouse',
          button: 0,
          buttons: 0,
          clientX: 100,
          clientY: 42,
          bubbles: true,
        })
      );
    });
    expect(row3.style.transform || '').toBe('');
    expect(drawer3.style.transform).toBe('translateX(0px)');
    expect(drawers[0].style.transform).toBe(`translateX(${SWIPE_DRAWER_WIDTH_WITH_SKIP}px)`);

    // Mouse pointermove with buttons === 0 clears stuck drag cleanly
    act(() => {
      row3.dispatchEvent(
        new PointerEvent('pointerdown', {
          pointerType: 'mouse',
          button: 0,
          buttons: 1,
          clientX: 60,
          clientY: 40,
          bubbles: true,
        })
      );
      window.dispatchEvent(
        new PointerEvent('pointermove', {
          pointerType: 'mouse',
          buttons: 0,
          clientX: 180,
          clientY: 40,
          bubbles: true,
        })
      );
    });
    const card3 = editableView.container.querySelector<HTMLElement>('[data-testid="task-card"]')!;
    expect(card3.getAttribute('data-dragging')).toBeNull();
  });

});
