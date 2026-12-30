// @vitest-environment happy-dom
import { act, memo, useEffect, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Task } from '../../types/task';
import { ReorderableTaskList, type RowDragProps } from '../ReorderableTaskList';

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

describe('ReorderableTaskList drag DOM', () => {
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

  it('ReorderableTaskList updates dragged row DOM transform imperatively without re-rendering siblings and keeps callback identities stable', () => {
    vi.useFakeTimers();
    const renderCounts: Record<string, number> = { a: 0, b: 0, c: 0 };
    const capturedCallbacks = new Map<string, { attachRow: RowDragProps['attachRow']; onDown: RowDragProps['onRowPointerDown'] }>();

    const MemoRow = memo(function MemoRow({
      task,
      attachRow,
      onRowPointerDown,
      isDragging,
      dragOffsetY,
    }: {
      task: Task;
      attachRow: RowDragProps['attachRow'];
      onRowPointerDown: RowDragProps['onRowPointerDown'];
      isDragging: boolean;
      dragOffsetY: number;
    }) {
      useEffect(() => {
        renderCounts[task.id] += 1;
        capturedCallbacks.set(task.id, { attachRow, onDown: onRowPointerDown });
      });
      return (
        <div
          data-row={task.id}
          ref={attachRow}
          onPointerDown={onRowPointerDown}
          style={isDragging ? { transform: `translateY(${dragOffsetY}px)` } : undefined}
        >
          {task.title}
        </div>
      );
    });

    const tasks = [
      makeTask('a', 'Task A'),
      makeTask('b', 'Task B'),
      makeTask('c', 'Task C'),
    ];
    const onReorder = vi.fn();
    const renderRow = (task: Task, dragProps: RowDragProps) => (
      <MemoRow
        key={task.id}
        task={task}
        attachRow={dragProps.attachRow}
        onRowPointerDown={dragProps.onRowPointerDown}
        isDragging={dragProps.isDragging}
        dragOffsetY={dragProps.dragOffsetY}
      />
    );

    const view = mount(
      <div data-testid="scrollport" style={{ overflowY: 'auto' }}>
        <ReorderableTaskList tasks={tasks} enabled={true} onReorder={onReorder} renderRow={renderRow} />
      </div>
    );
    mounted.push(view.unmount);

    const port = view.container.querySelector<HTMLElement>('[data-testid="scrollport"]')!;
    Object.defineProperty(port, 'clientHeight', { configurable: true, value: 80 });
    Object.defineProperty(port, 'scrollHeight', { configurable: true, value: 400 });

    const rowA = view.container.querySelector<HTMLElement>('[data-row="a"]')!;
    const rowB = view.container.querySelector<HTMLElement>('[data-row="b"]')!;
    const rowC = view.container.querySelector<HTMLElement>('[data-row="c"]')!;
    rowA.getBoundingClientRect = () => ({ top: 0, bottom: 50, height: 50, left: 0, right: 300, width: 300 } as DOMRect);
    rowB.getBoundingClientRect = () => ({ top: 50, bottom: 100, height: 50, left: 0, right: 300, width: 300 } as DOMRect);
    rowC.getBoundingClientRect = () => ({ top: 100, bottom: 150, height: 50, left: 0, right: 300, width: 300 } as DOMRect);

    const initialRefA = capturedCallbacks.get('a')!.attachRow;
    const initialDownA = capturedCallbacks.get('a')!.onDown;
    view.rerender(
      <div data-testid="scrollport" style={{ overflowY: 'auto' }}>
        <ReorderableTaskList tasks={tasks} enabled={true} onReorder={onReorder} renderRow={renderRow} />
      </div>
    );
    expect(capturedCallbacks.get('a')!.attachRow).toBe(initialRefA);
    expect(capturedCallbacks.get('a')!.onDown).toBe(initialDownA);

    act(() => {
      rowA.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 1, clientX: 10, clientY: 25, bubbles: true }));
      vi.advanceTimersByTime(350);
    });

    // Cross into downward tracking (targetIndex 0 -> 1 on first pixel), then verify subsequent
    // pixel moves update DOM transform imperatively without triggering React re-renders.
    act(() => {
      window.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, clientX: 10, clientY: 27, bubbles: true }));
    });
    const countsAfterSlotSet = { ...renderCounts };
    act(() => {
      window.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, clientX: 10, clientY: 32, bubbles: true }));
      window.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, clientX: 10, clientY: 38, bubbles: true }));
    });
    expect(rowA.style.transform).toBe('translateY(13px)');
    expect(renderCounts).toEqual(countsAfterSlotSet);

    act(() => {
      window.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, clientX: 10, clientY: 38, bubbles: true }));
    });
  });

  it('cancels the prior click-suppression timer when a new drag starts back-to-back', () => {
    vi.useFakeTimers();
    const tasks = [makeTask('a', 'Task A', { sortOrder: 1000 }), makeTask('b', 'Task B', { sortOrder: 2000 })];
    const view = mount(
      <ReorderableTaskList
        tasks={tasks}
        enabled={true}
        onReorder={vi.fn()}
        renderRow={(t, dragProps) => (
          <div key={t.id} data-row={t.id} ref={dragProps.attachRow} onPointerDown={dragProps.onRowPointerDown} onClickCapture={dragProps.onRowClickCapture}>
            {t.title}
          </div>
        )}
      />
    );
    const rowA = view.container.querySelector<HTMLElement>('[data-row="a"]')!;
    const rowB = view.container.querySelector<HTMLElement>('[data-row="b"]')!;
    rowA.getBoundingClientRect = () => ({ top: 0, bottom: 50, height: 50, left: 0, right: 300, width: 300 } as DOMRect);
    rowB.getBoundingClientRect = () => ({ top: 50, bottom: 100, height: 50, left: 0, right: 300, width: 300 } as DOMRect);

    // First drag cancelled so a 150ms suppress-click timer is queued.
    act(() => {
      rowA.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 1, clientX: 10, clientY: 25, bubbles: true }));
      vi.advanceTimersByTime(350);
      window.dispatchEvent(new PointerEvent('pointercancel', { pointerId: 1, bubbles: true }));
    });

    // Immediately start a second drag before 150ms expires and cancel it later.
    act(() => {
      vi.advanceTimersByTime(100);
      rowA.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 2, clientX: 10, clientY: 25, bubbles: true }));
      vi.advanceTimersByTime(350);
    });

    // Even past the original 150ms window, clicks remain suppressed during the active second drag.
    const click = new MouseEvent('click', { bubbles: true, cancelable: true });
    act(() => {
      rowA.dispatchEvent(click);
    });
    expect(click.defaultPrevented).toBe(true);

    act(() => {
      window.dispatchEvent(new PointerEvent('pointerup', { pointerId: 2, clientX: 10, clientY: 25, bubbles: true }));
    });
    view.unmount();
  });

});
