// @vitest-environment happy-dom
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReorderableTaskList } from '../ReorderableTaskList';
import { TaskCard } from '../taskCard/TaskCard';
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

beforeEach(() => {
  localStorage.clear();
  resetPrefsCache();
});

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});


describe('ReorderableTaskList touch scroll', () => {
  function renderList(
    onReorder = vi.fn(),
    onDragActiveChange?: (active: boolean) => void,
    scrollable = false
  ) {
    const tasks = [
      task({ id: 'a', title: 'A', dueAt: null }),
      task({ id: 'b', title: 'B', dueAt: null }),
      task({ id: 'c', title: 'C', dueAt: null }),
    ];
    const list = (
      <ReorderableTaskList
        tasks={tasks}
        enabled
        onReorder={onReorder}
        onDragActiveChange={onDragActiveChange}
        renderRow={(item, drag) => (
          <div
            data-row={item.id}
            ref={drag.attachRow}
            onPointerDown={drag.onRowPointerDown}
            onClickCapture={drag.onRowClickCapture}
          >
            {item.title}
          </div>
        )}
      />
    );
    const view = mount(
      scrollable ? (
        <div data-testid="scrollport" style={{ overflowY: 'auto' }}>
          {list}
        </div>
      ) : (
        list
      )
    );
    if (scrollable) {
      const port = view.container.querySelector<HTMLElement>('[data-testid="scrollport"]');
      if (!port) throw new Error('scrollport not found');
      Object.defineProperty(port, 'clientHeight', { configurable: true, value: 120 });
      Object.defineProperty(port, 'scrollHeight', { configurable: true, value: 480 });
    }
    return view;
  }

  it('does not cancel a scroll while no row is being reordered', () => {
    const view = renderList();
    const move = dispatchTouch(window.document.body, 'touchmove', 20, 80);
    expect(move.defaultPrevented).toBe(false);
    view.unmount();
  });

  it('cancels scrolling once a long-press reorder is active, and reports the new order', () => {
    vi.useFakeTimers();
    const onReorder = vi.fn();
    const view = renderList(onReorder, undefined, true);
    const row = view.container.querySelector<HTMLElement>('[data-row="a"]');
    if (!row) throw new Error('row not found');

    act(() => {
      row.dispatchEvent(pointer('pointerdown', 10, 10, 1));
    });
    act(() => {
      vi.advanceTimersByTime(350);
    });

    const move = dispatchTouch(window.document.body, 'touchmove', 10, 200);
    expect(move.defaultPrevented).toBe(true);

    act(() => {
      window.dispatchEvent(pointer('pointermove', 10, 200, 1));
      window.dispatchEvent(pointer('pointerup', 10, 200, 0));
    });
    expect(onReorder).toHaveBeenCalledWith(['b', 'c', 'a']);
    view.unmount();
  });

  it('notifies onDragActiveChange when long-press activates and clears after drop', () => {
    vi.useFakeTimers();
    const onDragActiveChange = vi.fn();
    const view = renderList(vi.fn(), onDragActiveChange, true);
    const row = view.container.querySelector<HTMLElement>('[data-row="a"]');
    if (!row) throw new Error('row not found');

    act(() => {
      row.dispatchEvent(pointer('pointerdown', 10, 10, 1));
    });
    expect(onDragActiveChange).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(350);
    });
    expect(onDragActiveChange).toHaveBeenCalledWith(true);

    act(() => {
      window.dispatchEvent(pointer('pointerup', 10, 10, 0));
    });
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(onDragActiveChange).toHaveBeenCalledWith(false);
    view.unmount();
  });

  it('does not pick up a row when a scrollable list is dragged before the long press', () => {
    vi.useFakeTimers();
    const onDragActiveChange = vi.fn();
    const view = renderList(vi.fn(), onDragActiveChange, true);
    const row = view.container.querySelector<HTMLElement>('[data-row="a"]');
    if (!row) throw new Error('row not found');

    act(() => {
      row.dispatchEvent(pointer('pointerdown', 10, 10, 1));
      window.dispatchEvent(pointer('pointermove', 10, 80, 1));
      vi.advanceTimersByTime(350);
    });
    expect(onDragActiveChange).not.toHaveBeenCalled();
    view.unmount();
  });

  it('requires a long press even when the list cannot scroll, and a tap still clicks', () => {
    vi.useFakeTimers();
    const onReorder = vi.fn();
    const onDragActiveChange = vi.fn();
    const view = renderList(onReorder, onDragActiveChange);
    const row = view.container.querySelector<HTMLElement>('[data-row="a"]');
    if (!row) throw new Error('row not found');

    const tap = new MouseEvent('click', { bubbles: true, cancelable: true });
    act(() => {
      row.dispatchEvent(pointer('pointerdown', 10, 10, 1));
      window.dispatchEvent(pointer('pointerup', 12, 11, 0));
      row.dispatchEvent(tap);
    });
    expect(onDragActiveChange).not.toHaveBeenCalled();
    expect(tap.defaultPrevented).toBe(false);

    // Horizontal move does not start reorder
    act(() => {
      row.dispatchEvent(pointer('pointerdown', 30, 10, 1));
      window.dispatchEvent(pointer('pointermove', 70, 12, 1));
      vi.advanceTimersByTime(350);
    });
    expect(onDragActiveChange).not.toHaveBeenCalled();

    // Vertical move before long press does not start reorder
    act(() => {
      row.dispatchEvent(pointer('pointerdown', 10, 10, 1));
      window.dispatchEvent(pointer('pointermove', 10, 40, 1));
      vi.advanceTimersByTime(350);
    });
    expect(onDragActiveChange).not.toHaveBeenCalled();

    // Holding still for 350ms starts reorder
    act(() => {
      row.dispatchEvent(pointer('pointerdown', 10, 10, 1));
      vi.advanceTimersByTime(350);
    });
    expect(onDragActiveChange).toHaveBeenCalledWith(true);
    const move = dispatchTouch(window.document.body, 'touchmove', 10, 200);
    expect(move.defaultPrevented).toBe(true);

    const draggedClick = new MouseEvent('click', { bubbles: true, cancelable: true });
    act(() => {
      row.dispatchEvent(draggedClick);
      window.dispatchEvent(pointer('pointermove', 10, 200, 1));
      window.dispatchEvent(pointer('pointerup', 10, 200, 0));
    });
    expect(draggedClick.defaultPrevented).toBe(true);
    expect(onReorder).toHaveBeenCalledWith(['b', 'c', 'a']);
    view.unmount();
  });

  it('clears optimistic pendingOrderIds after timeout if DB tasks do not adopt the dragged order', () => {
    vi.useFakeTimers();
    const onReorder = vi.fn();
    const view = renderList(onReorder, undefined, false);
    const row = view.container.querySelector<HTMLElement>('[data-row="a"]');
    if (!row) throw new Error('row not found');

    const getRowIds = () =>
      Array.from(view.container.querySelectorAll<HTMLElement>('[data-row]')).map(
        (el) => el.dataset.row
      );

    act(() => {
      row.dispatchEvent(pointer('pointerdown', 10, 10, 1));
      vi.advanceTimersByTime(350);
      window.dispatchEvent(pointer('pointermove', 10, 40, 1));
      window.dispatchEvent(pointer('pointermove', 10, 200, 1));
      window.dispatchEvent(pointer('pointerup', 10, 200, 0));
    });

    expect(onReorder).toHaveBeenCalledWith(['b', 'c', 'a']);
    // After settle animation (165ms), UI optimistically holds dragged order while waiting for DB update
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(getRowIds()).toEqual(['b', 'c', 'a']);

    // Once timeout expires (1500ms) without tasks updating, UI reconciles back to `tasks` prop
    act(() => {
      vi.advanceTimersByTime(1400);
    });
    expect(getRowIds()).toEqual(['a', 'b', 'c']);
    view.unmount();
  });

  it('keeps pan-y touch action on both short and scrollable lists', () => {
    const tasks = [
      task({ id: 'a', title: 'A', dueAt: null }),
      task({ id: 'b', title: 'B', dueAt: null }),
    ];
    const short = mount(
      <ReorderableTaskList
        tasks={tasks}
        enabled
        onReorder={vi.fn()}
        renderRow={(item, drag) => (
          <TaskCard task={item} onComplete={vi.fn()} {...drag} />
        )}
      />
    );
    expect(
      short.container.querySelector<HTMLElement>('[data-testid="task-card-body"]')?.style.touchAction
    ).toBe('pan-y');
    short.unmount();

    const scrolling = mount(
      <div data-testid="scrollport" style={{ overflowY: 'auto' }}>
        <ReorderableTaskList
          tasks={tasks}
          enabled
          onReorder={vi.fn()}
          renderRow={(item, drag) => (
            <TaskCard task={item} onComplete={vi.fn()} {...drag} />
          )}
        />
      </div>
    );
    const port = scrolling.container.querySelector<HTMLElement>('[data-testid="scrollport"]');
    if (!port) throw new Error('scrollport not found');
    Object.defineProperty(port, 'clientHeight', { configurable: true, value: 80 });
    Object.defineProperty(port, 'scrollHeight', { configurable: true, value: 400 });
    act(() => {
      window.dispatchEvent(new Event('resize'));
    });
    expect(
      scrolling.container.querySelector<HTMLElement>('[data-testid="task-card-body"]')?.style.touchAction
    ).toBe('pan-y');
    scrolling.unmount();
  });

  it('starts reorder immediately on mouse pointerdown on the drag handle', () => {
    vi.useFakeTimers();
    const onDragActiveChange = vi.fn();
    const view = mount(
      <ReorderableTaskList
        tasks={[
          task({ id: 'a', title: 'A', dueAt: null }),
          task({ id: 'b', title: 'B', dueAt: null }),
        ]}
        enabled
        onReorder={vi.fn()}
        onDragActiveChange={onDragActiveChange}
        renderRow={(item, drag) => <TaskCard task={item} onComplete={vi.fn()} {...drag} />}
      />
    );
    const handle = view.container.querySelector<HTMLElement>('[data-drag-handle="true"]');
    if (!handle) throw new Error('drag handle not found');

    act(() => {
      handle.dispatchEvent(
        new PointerEvent('pointerdown', {
          bubbles: true,
          cancelable: true,
          pointerType: 'mouse',
          button: 0,
          buttons: 1,
          clientX: 10,
          clientY: 10,
          pointerId: 1,
        })
      );
    });
    expect(onDragActiveChange).toHaveBeenCalledWith(true);

    act(() => {
      window.dispatchEvent(pointer('pointerup', 10, 10, 0));
      vi.advanceTimersByTime(200);
    });
    view.unmount();
  });

  it('passes reorderEnabled via dragProps and keeps select-none without hover-pointer:select-text on reorderable TaskCards', () => {
    const twoTasks = [
      task({ id: 'a', title: 'A', dueAt: null }),
      task({ id: 'b', title: 'B', dueAt: null }),
    ];
    const enabledView = mount(
      <ReorderableTaskList
        tasks={twoTasks}
        enabled
        onReorder={vi.fn()}
        renderRow={(item, drag) => <TaskCard task={item} onComplete={vi.fn()} {...drag} />}
      />
    );
    const card = enabledView.container.querySelector<HTMLElement>('[data-testid="task-card"]');
    expect(card?.className).toContain('select-none');
    expect(card?.className).not.toContain('hover-pointer:select-text');
    expect(enabledView.container.querySelector('[data-drag-handle="true"]')).not.toBeNull();
    enabledView.unmount();

    const singleView = mount(
      <ReorderableTaskList
        tasks={[twoTasks[0]]}
        enabled
        onReorder={vi.fn()}
        renderRow={(item, drag) => <TaskCard task={item} onComplete={vi.fn()} {...drag} />}
      />
    );
    const singleCard = singleView.container.querySelector<HTMLElement>('[data-testid="task-card"]');
    expect(singleCard?.className).not.toContain('select-none');
    expect(singleView.container.querySelector('[data-drag-handle="true"]')).toBeNull();
    singleView.unmount();

    const disabledView = mount(
      <ReorderableTaskList
        tasks={twoTasks}
        enabled={false}
        onReorder={vi.fn()}
        renderRow={(item, drag) => <TaskCard task={item} onComplete={vi.fn()} {...drag} />}
      />
    );
    const disabledCard = disabledView.container.querySelector<HTMLElement>('[data-testid="task-card"]');
    expect(disabledCard?.className).not.toContain('select-none');
    disabledView.unmount();
  });

  it('suppresses contextmenu during pending long-press and active drag, but not on idle right-click', () => {
    vi.useFakeTimers();
    const view = mount(
      <ReorderableTaskList
        tasks={[
          task({ id: 'a', title: 'A', dueAt: null }),
          task({ id: 'b', title: 'B', dueAt: null }),
        ]}
        enabled
        onReorder={vi.fn()}
        renderRow={(item, drag) => <TaskCard task={item} onComplete={vi.fn()} {...drag} />}
      />
    );
    const row = view.container.querySelector<HTMLElement>('[data-testid="task-card"]');
    if (!row) throw new Error('row not found');

    const idleCtx = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 });
    row.dispatchEvent(idleCtx);
    expect(idleCtx.defaultPrevented).toBe(false);

    act(() => {
      row.dispatchEvent(pointer('pointerdown', 10, 10, 1));
    });
    const pendingCtx = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    row.dispatchEvent(pendingCtx);
    expect(pendingCtx.defaultPrevented).toBe(true);

    act(() => {
      vi.advanceTimersByTime(350);
    });
    const activeCtx = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    row.dispatchEvent(activeCtx);
    expect(activeCtx.defaultPrevented).toBe(true);

    act(() => {
      window.dispatchEvent(pointer('pointerup', 10, 10, 0));
      vi.advanceTimersByTime(250);
    });
    view.unmount();
  });

  it('suppresses document selectstart during pending press and active drag, and not when idle', () => {
    vi.useFakeTimers();
    const view = mount(
      <ReorderableTaskList
        tasks={[
          task({ id: 'a', title: 'A', dueAt: null }),
          task({ id: 'b', title: 'B', dueAt: null }),
        ]}
        enabled
        onReorder={vi.fn()}
        renderRow={(item, drag) => <TaskCard task={item} onComplete={vi.fn()} {...drag} />}
      />
    );
    const row = view.container.querySelector<HTMLElement>('[data-testid="task-card"]');
    if (!row) throw new Error('row not found');

    const idleSelect = new Event('selectstart', { bubbles: true, cancelable: true });
    document.dispatchEvent(idleSelect);
    expect(idleSelect.defaultPrevented).toBe(false);

    act(() => {
      row.dispatchEvent(pointer('pointerdown', 10, 10, 1));
    });
    const pendingSelect = new Event('selectstart', { bubbles: true, cancelable: true });
    document.dispatchEvent(pendingSelect);
    expect(pendingSelect.defaultPrevented).toBe(true);

    act(() => {
      vi.advanceTimersByTime(350);
    });
    const activeSelect = new Event('selectstart', { bubbles: true, cancelable: true });
    document.dispatchEvent(activeSelect);
    expect(activeSelect.defaultPrevented).toBe(true);

    act(() => {
      window.dispatchEvent(pointer('pointerup', 10, 10, 0));
      vi.advanceTimersByTime(200);
    });
    const postSelect = new Event('selectstart', { bubbles: true, cancelable: true });
    document.dispatchEvent(postSelect);
    expect(postSelect.defaultPrevented).toBe(false);

    view.unmount();
  });

  it('clears any existing text selection and marks container select-none when drag begins', () => {
    vi.useFakeTimers();
    const removeAllRanges = vi.fn();
    const getSelectionSpy = vi.spyOn(window, 'getSelection').mockReturnValue({
      removeAllRanges,
    } as unknown as Selection);

    const view = mount(
      <ReorderableTaskList
        tasks={[
          task({ id: 'a', title: 'A', dueAt: null }),
          task({ id: 'b', title: 'B', dueAt: null }),
        ]}
        enabled
        onReorder={vi.fn()}
        renderRow={(item, drag) => <TaskCard task={item} onComplete={vi.fn()} {...drag} />}
      />
    );
    const row = view.container.querySelector<HTMLElement>('[data-testid="task-card"]');
    if (!row) throw new Error('row not found');
    const listContainer = row.parentElement!;
    expect(listContainer.className).not.toContain('select-none');

    act(() => {
      row.dispatchEvent(pointer('pointerdown', 10, 10, 1));
      vi.advanceTimersByTime(350);
    });
    expect(removeAllRanges).toHaveBeenCalledTimes(1);
    expect(listContainer.className).toContain('select-none');

    act(() => {
      window.dispatchEvent(pointer('pointerup', 10, 10, 0));
      vi.advanceTimersByTime(200);
    });
    expect(listContainer.className).not.toContain('select-none');

    getSelectionSpy.mockRestore();
    view.unmount();
  });
});

