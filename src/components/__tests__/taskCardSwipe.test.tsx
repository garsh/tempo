// @vitest-environment happy-dom
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TaskCard } from '../taskCard/TaskCard';
import { SWIPE_DRAWER_WIDTH_WITHOUT_SKIP, SWIPE_DRAWER_WIDTH_WITH_SKIP } from '../taskCard/useTaskCardSwipe';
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

function dispatchTouch(
  el: Element,
  type: 'touchstart' | 'touchmove' | 'touchend',
  x: number,
  y: number
): TouchEvent {
  const point = new Touch({
    identifier: 1,
    target: el,
    clientX: x,
    clientY: y,
    pageX: x,
    pageY: y,
    screenX: x,
    screenY: y,
    radiusX: 0,
    radiusY: 0,
    rotationAngle: 0,
    force: 1,
  });
  const event = new TouchEvent(type, {
    bubbles: true,
    cancelable: true,
    touches: type === 'touchend' ? [] : [point],
    changedTouches: [point],
    targetTouches: type === 'touchend' ? [] : [point],
  });
  el.dispatchEvent(event);
  return event;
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

function cardBody(container: HTMLElement): HTMLElement {
  const el = container.querySelector<HTMLElement>('[data-testid="task-card-body"]');
  if (!el) throw new Error('card body not found');
  return el;
}

function expectRowStaysPut(body: HTMLElement) {
  expect(body.style.transform || '').toBe('');
}

function actionDrawer(container: HTMLElement): HTMLElement {
  const el = container.querySelector<HTMLElement>('[data-testid="task-action-drawer"]');
  if (!el) throw new Error('action drawer not found');
  return el;
}

function isDrawerHidden(drawer: HTMLElement): boolean {
  if (drawer.style.visibility === 'visible') return false;
  return drawer.style.visibility === 'hidden' || drawer.classList.contains('invisible');
}

beforeEach(() => {
  localStorage.clear();
  resetPrefsCache();
});

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});


describe('TaskCard swipe', () => {
  const closedDrawer = `translateX(${SWIPE_DRAWER_WIDTH_WITHOUT_SKIP}px)`;

  it('leaves the card closed when the finger moves vertically', () => {
    const onSelect = vi.fn();
    const view = mount(
      <TaskCard task={task({ id: 'a', title: 'Dishes' })} onComplete={vi.fn()} onSelect={onSelect} />
    );
    const row = cardBody(view.container);
    const drawer = actionDrawer(view.container);
    const move = dispatchTouch(row, 'touchstart', 100, 40);
    expect(move.defaultPrevented).toBe(false);
    const vertical = dispatchTouch(row, 'touchmove', 100, 80);
    dispatchTouch(row, 'touchend', 100, 80);

    expect(vertical.defaultPrevented).toBe(false);
    expectRowStaysPut(row);
    expect(drawer.style.transform).toBe(closedDrawer);
    view.unmount();
  });

  it('opens the action drawer over a stationary row after a left swipe past the threshold', () => {
    const view = mount(
      <TaskCard task={task({ id: 'a', title: 'Dishes' })} onComplete={vi.fn()} onSelect={vi.fn()} />
    );
    const row = cardBody(view.container);
    const drawer = actionDrawer(view.container);
    expect(view.container.querySelector('button[aria-label="Skip Occurrence"]')).toBeNull();
    expect(drawer.style.width).toBe(`${SWIPE_DRAWER_WIDTH_WITHOUT_SKIP}px`);
    dispatchTouch(row, 'touchstart', 180, 40);
    const horizontal = dispatchTouch(row, 'touchmove', 100, 42);
    expect(horizontal.defaultPrevented).toBe(false);
    expect(row.style.touchAction).toBe('pan-y');
    expectRowStaysPut(row);
    expect(drawer.style.transform).toBe('translateX(32px)');
    dispatchTouch(row, 'touchend', 100, 42);
    expectRowStaysPut(row);
    expect(drawer.style.transform).toBe('translateX(0px)');
    view.unmount();
  });

  it('snaps shut when a left swipe stops short of the threshold', () => {
    const view = mount(
      <TaskCard task={task({ id: 'a', title: 'Dishes' })} onComplete={vi.fn()} onSelect={vi.fn()} />
    );
    const row = cardBody(view.container);
    const drawer = actionDrawer(view.container);
    dispatchTouch(row, 'touchstart', 80, 40);
    dispatchTouch(row, 'touchmove', 50, 40);
    dispatchTouch(row, 'touchend', 50, 40);
    expectRowStaysPut(row);
    expect(drawer.style.transform).toBe(closedDrawer);
    view.unmount();
  });

  it('keeps the action drawer hidden and foreground opaque while touching and vertically scrolling a completed task', () => {
    const view = mount(
      <TaskCard
        task={task({ id: 'done-1', title: 'Completed chore', completedAt: 1700000000000 })}
        onComplete={vi.fn()}
        onSelect={vi.fn()}
      />
    );
    const row = cardBody(view.container);
    const drawer = actionDrawer(view.container);

    expect(row.classList.contains('opacity-60')).toBe(false);
    expect(row.classList.contains('opacity-50')).toBe(false);
    expect(row.classList.contains('hover:bg-hover')).toBe(false);
    const titleWrapper = view.container.querySelector('[data-testid="task-title"]')?.closest('.flex-1');
    expect(titleWrapper?.classList.contains('opacity-60')).toBe(true);

    expect(isDrawerHidden(drawer)).toBe(true);
    dispatchTouch(row, 'touchstart', 100, 120);
    expect(isDrawerHidden(drawer)).toBe(true);
    dispatchTouch(row, 'touchmove', 100, 40);
    expect(isDrawerHidden(drawer)).toBe(true);
    expectRowStaysPut(row);
    expect(drawer.style.transform).toBe(closedDrawer);
    act(() => {
      dispatchTouch(row, 'touchend', 100, 40);
    });
    expect(isDrawerHidden(drawer)).toBe(true);
    expectRowStaysPut(row);
    expect(drawer.style.transform).toBe(closedDrawer);
    view.unmount();
  });

  it('keeps the action drawer hidden during a right swipe on a closed card', () => {
    const view = mount(
      <TaskCard task={task({ id: 'a', title: 'Dishes' })} onComplete={vi.fn()} onSelect={vi.fn()} />
    );
    const row = cardBody(view.container);
    const drawer = actionDrawer(view.container);

    expect(isDrawerHidden(drawer)).toBe(true);
    dispatchTouch(row, 'touchstart', 100, 40);
    expect(isDrawerHidden(drawer)).toBe(true);
    dispatchTouch(row, 'touchmove', 160, 40);
    expect(isDrawerHidden(drawer)).toBe(true);
    expectRowStaysPut(row);
    expect(drawer.style.transform).toBe(closedDrawer);
    act(() => {
      dispatchTouch(row, 'touchend', 160, 40);
    });
    expect(isDrawerHidden(drawer)).toBe(true);
    expectRowStaysPut(row);
    expect(drawer.style.transform).toBe(closedDrawer);
    view.unmount();
  });

  it('reveals the action drawer only once a left swipe starts and toggles pointerEvents properly', () => {
    const view = mount(
      <TaskCard task={task({ id: 'a', title: 'Dishes' })} onComplete={vi.fn()} onSelect={vi.fn()} />
    );
    const row = cardBody(view.container);
    const drawer = actionDrawer(view.container);

    dispatchTouch(row, 'touchstart', 180, 40);
    expect(isDrawerHidden(drawer)).toBe(true);
    dispatchTouch(row, 'touchmove', 150, 40);
    expect(drawer.style.visibility).toBe('visible');
    expect(drawer.style.pointerEvents).toBe('none');
    expectRowStaysPut(row);
    expect(drawer.style.transform).toBe('translateX(82px)');
    act(() => {
      dispatchTouch(row, 'touchend', 150, 40);
    });
    expect(drawer.style.transform).toBe(closedDrawer);
    expect(isDrawerHidden(drawer)).toBe(true);
    expect(drawer.style.pointerEvents).toBe('none');

    dispatchTouch(row, 'touchstart', 180, 40);
    expect(isDrawerHidden(drawer)).toBe(true);
    dispatchTouch(row, 'touchmove', 100, 40);
    expect(drawer.style.visibility).toBe('visible');
    expect(drawer.style.pointerEvents).toBe('none');
    act(() => {
      dispatchTouch(row, 'touchend', 100, 40);
    });
    expectRowStaysPut(row);
    expect(drawer.style.transform).toBe('translateX(0px)');
    expect(drawer.style.visibility).toBe('visible');
    expect(drawer.style.pointerEvents).toBe('auto');
    view.unmount();
  });

  it('keeps the drawer hidden on mouse press and snaps shut on pointercancel', () => {
    const view = mount(
      <TaskCard task={task({ id: 'a', title: 'Dishes' })} onComplete={vi.fn()} onSelect={vi.fn()} />
    );
    const row = cardBody(view.container);
    const drawer = actionDrawer(view.container);

    act(() => {
      row.dispatchEvent(pointer('pointerdown', 180, 40, 1));
    });
    expect(isDrawerHidden(drawer)).toBe(true);
    act(() => {
      row.dispatchEvent(pointer('pointerup', 180, 40, 0));
    });
    expect(isDrawerHidden(drawer)).toBe(true);

    act(() => {
      row.dispatchEvent(pointer('pointerdown', 180, 40, 1));
    });
    act(() => {
      row.dispatchEvent(pointer('pointermove', 140, 40, 1));
    });
    expect(drawer.style.visibility).toBe('visible');
    expectRowStaysPut(row);
    expect(drawer.style.transform).toBe('translateX(72px)');
    act(() => {
      row.dispatchEvent(pointer('pointercancel', 140, 40, 0));
    });
    expect(drawer.style.transform).toBe(closedDrawer);
    expect(isDrawerHidden(drawer)).toBe(true);
    view.unmount();
  });

  it('keeps a Skip slot only on recurring tasks', () => {
    const plain = mount(
      <TaskCard task={task({ id: 'plain', title: 'Dishes' })} onComplete={vi.fn()} />
    );
    expect(plain.container.querySelector('button[aria-label="Skip Occurrence"]')).toBeNull();
    expect(actionDrawer(plain.container).style.width).toBe(`${SWIPE_DRAWER_WIDTH_WITHOUT_SKIP}px`);
    plain.unmount();

    const recurring = mount(
      <TaskCard
        task={task({
          id: 'rec',
          title: 'Trash',
          recurrence: {
            type: 'fixed_interval',
            intervalValue: 1,
            intervalUnit: 'weeks',
            weekdays: [1],
          },
        })}
        onComplete={vi.fn()}
        onRequestSkipOccurrence={vi.fn()}
      />
    );
    const body = cardBody(recurring.container);
    const drawer = actionDrawer(recurring.container);
    expect(recurring.container.querySelector('button[aria-label="Skip Occurrence"]')).not.toBeNull();
    expect(drawer.style.width).toBe(`${SWIPE_DRAWER_WIDTH_WITH_SKIP}px`);
    dispatchTouch(body, 'touchstart', 200, 40);
    dispatchTouch(body, 'touchmove', 40, 42);
    dispatchTouch(body, 'touchend', 40, 42);
    expectRowStaysPut(body);
    expect(drawer.style.transform).toBe('translateX(0px)');
    expect(recurring.container.querySelector('[data-testid="task-title"]')?.textContent).toBe('Trash');
    recurring.unmount();
  });
});

describe('TaskCard click movement suppression', () => {
  const closedDrawer = `translateX(${SWIPE_DRAWER_WIDTH_WITHOUT_SKIP}px)`;

  function dispatchClick(el: Element) {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  }

  function dispatchDoubleClick(el: Element) {
    el.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
  }

  it('ignores click and double click after dragging vertically to another task and back, even when held over 300ms', () => {
    vi.useFakeTimers();
    const onSelectA = vi.fn();
    const onEditA = vi.fn();
    const onSelectB = vi.fn();
    const view = mount(
      <div>
        <TaskCard
          task={task({ id: 'a', title: 'Task A' })}
          onComplete={vi.fn()}
          onSelect={onSelectA}
          onEdit={onEditA}
        />
        <TaskCard
          task={task({ id: 'b', title: 'Task B' })}
          onComplete={vi.fn()}
          onSelect={onSelectB}
        />
      </div>
    );
    const cards = Array.from(view.container.querySelectorAll<HTMLElement>('[data-testid="task-card"]'));
    const bodies = Array.from(view.container.querySelectorAll<HTMLElement>('[data-testid="task-card-body"]'));
    const drawerA = cards[0].querySelector<HTMLElement>('[data-testid="task-action-drawer"]')!;

    act(() => {
      bodies[0].dispatchEvent(pointer('pointerdown', 100, 40, 1));
      bodies[1].dispatchEvent(pointer('pointermove', 100, 100, 1));
      vi.advanceTimersByTime(400);
      bodies[0].dispatchEvent(pointer('pointermove', 100, 40, 1));
      bodies[0].dispatchEvent(pointer('pointerup', 100, 40, 0));
      dispatchClick(bodies[0]);
      dispatchDoubleClick(bodies[0]);
    });

    expect(onSelectA).not.toHaveBeenCalled();
    expect(onEditA).not.toHaveBeenCalled();
    expect(onSelectB).not.toHaveBeenCalled();
    expect(drawerA.style.transform).toBe(closedDrawer);
    expect(isDrawerHidden(drawerA)).toBe(true);
    view.unmount();
  });

  it('ignores click after leaving Task A across a short border distance onto Task B and returning', () => {
    const onSelectA = vi.fn();
    const view = mount(
      <div>
        <TaskCard
          task={task({ id: 'a', title: 'Task A' })}
          onComplete={vi.fn()}
          onSelect={onSelectA}
        />
        <TaskCard
          task={task({ id: 'b', title: 'Task B' })}
          onComplete={vi.fn()}
          onSelect={vi.fn()}
        />
      </div>
    );
    const cards = Array.from(view.container.querySelectorAll<HTMLElement>('[data-testid="task-card"]'));
    const bodies = Array.from(view.container.querySelectorAll<HTMLElement>('[data-testid="task-card-body"]'));

    act(() => {
      bodies[0].dispatchEvent(pointer('pointerdown', 100, 40, 1));
      cards[0].dispatchEvent(
        new PointerEvent('pointerleave', {
          bubbles: false,
          cancelable: false,
          clientX: 100,
          clientY: 42,
          pointerId: 1,
          pointerType: 'mouse',
          button: 0,
          buttons: 1,
        })
      );
      bodies[1].dispatchEvent(pointer('pointermove', 100, 42, 1));
      bodies[0].dispatchEvent(pointer('pointermove', 100, 40, 1));
      bodies[0].dispatchEvent(pointer('pointerup', 100, 40, 0));
      dispatchClick(bodies[0]);
    });

    expect(onSelectA).not.toHaveBeenCalled();
    view.unmount();
  });

  it('ignores click and double click after moving diagonally past slop and returning to the start point', () => {
    const onSelect = vi.fn();
    const onEdit = vi.fn();
    const view = mount(
      <TaskCard
        task={task({ id: 'a', title: 'Task A' })}
        onComplete={vi.fn()}
        onSelect={onSelect}
        onEdit={onEdit}
      />
    );
    const body = cardBody(view.container);

    act(() => {
      body.dispatchEvent(pointer('pointerdown', 100, 40, 1));
      body.dispatchEvent(pointer('pointermove', 106, 46, 1));
      body.dispatchEvent(pointer('pointermove', 100, 40, 1));
      body.dispatchEvent(pointer('pointerup', 100, 40, 0));
      dispatchClick(body);
      dispatchDoubleClick(body);
    });

    expect(onSelect).not.toHaveBeenCalled();
    expect(onEdit).not.toHaveBeenCalled();
    view.unmount();
  });

  it('allows normal stationary clicks and micro-jitter within slop inside the card', () => {
    const onSelect = vi.fn();
    const view = mount(
      <TaskCard
        task={task({ id: 'a', title: 'Task A' })}
        onComplete={vi.fn()}
        onSelect={onSelect}
      />
    );
    const body = cardBody(view.container);

    act(() => {
      body.dispatchEvent(pointer('pointerdown', 100, 40, 1));
      body.dispatchEvent(pointer('pointerup', 100, 40, 0));
      dispatchClick(body);
    });
    expect(onSelect).toHaveBeenCalledTimes(1);

    act(() => {
      body.dispatchEvent(pointer('pointerdown', 100, 40, 1));
      body.dispatchEvent(pointer('pointermove', 103, 42, 1));
      body.dispatchEvent(pointer('pointerup', 102, 41, 0));
      dispatchClick(body);
    });
    expect(onSelect).toHaveBeenCalledTimes(2);
    view.unmount();
  });

  it('allows a fresh clean click immediately after a suppressed moved press', () => {
    vi.useFakeTimers();
    const onSelect = vi.fn();
    const view = mount(
      <TaskCard
        task={task({ id: 'a', title: 'Task A' })}
        onComplete={vi.fn()}
        onSelect={onSelect}
      />
    );
    const body = cardBody(view.container);

    act(() => {
      body.dispatchEvent(pointer('pointerdown', 100, 40, 1));
      body.dispatchEvent(pointer('pointermove', 100, 80, 1));
      body.dispatchEvent(pointer('pointermove', 100, 40, 1));
      body.dispatchEvent(pointer('pointerup', 100, 40, 0));
      dispatchClick(body);
    });
    expect(onSelect).not.toHaveBeenCalled();

    // Fresh click within the 220ms suppression window should still activate
    act(() => {
      vi.advanceTimersByTime(50);
      body.dispatchEvent(pointer('pointerdown', 100, 40, 1));
      body.dispatchEvent(pointer('pointerup', 100, 40, 0));
      dispatchClick(body);
    });
    expect(onSelect).toHaveBeenCalledTimes(1);
    view.unmount();
  });

  it('ignores click after a touch press moves vertically away and back', () => {
    const onSelect = vi.fn();
    const view = mount(
      <TaskCard
        task={task({ id: 'a', title: 'Task A' })}
        onComplete={vi.fn()}
        onSelect={onSelect}
      />
    );
    const body = cardBody(view.container);

    act(() => {
      dispatchTouch(body, 'touchstart', 100, 40);
      dispatchTouch(body, 'touchmove', 100, 90);
      dispatchTouch(body, 'touchmove', 100, 40);
      dispatchTouch(body, 'touchend', 100, 40);
      dispatchClick(body);
    });

    expect(onSelect).not.toHaveBeenCalled();
    view.unmount();
  });
});

