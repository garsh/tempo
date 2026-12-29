// @vitest-environment happy-dom
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Task } from '../../../types/task';
import { TaskCard } from '../TaskCard';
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
describe('TaskCard keyboard', () => {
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

  it('TaskCard Enter/Space triggers select only from the title/body button and not from checkbox or action buttons', () => {
    const onSelect = vi.fn();
    const recurring = makeTask('r-1', 'Take trash out', {
      dueAt: '2026-11-23',
      recurrence: {
        type: 'fixed_interval',
        intervalValue: 1,
        intervalUnit: 'weeks',
        weekdays: [1],
      },
    });

    const view = mount(
      <TaskCard
        task={recurring}
        occurrenceDateStr="2026-11-23"
        onComplete={vi.fn()}
        onSelect={onSelect}
        onRequestSkipOccurrence={vi.fn()}
        onRequestDelete={vi.fn()}
      />
    );
    mounted.push(view.unmount);

    const card = view.container.querySelector<HTMLElement>('[data-testid="task-card"]')!;
    const bodyBtn = card.querySelector<HTMLElement>('[role="button"][tabindex="0"]')!;
    const checkbox = card.querySelector<HTMLButtonElement>('button[title="Complete this occurrence"]')!;
    const skipBtn = card.querySelector<HTMLButtonElement>('button[aria-label="Skip Occurrence"]')!;
    const deleteBtn = card.querySelector<HTMLButtonElement>('button[aria-label="Delete"]')!;

    act(() => {
      checkbox.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      checkbox.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }));
      skipBtn.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      deleteBtn.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }));
    });
    expect(onSelect).not.toHaveBeenCalled();

    act(() => {
      bodyBtn.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      bodyBtn.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }));
    });
    expect(onSelect).toHaveBeenCalledTimes(2);
  });

});
