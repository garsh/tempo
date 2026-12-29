// @vitest-environment happy-dom
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Task } from '../../../types/task';
import { QuickAddSheet } from '../QuickAddSheet';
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

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

  describe('QuickAddSheet', () => {
    it('shows Soon chip when opened with explicit defaultDueAt={null}', () => {
      const view = mount(
        <QuickAddSheet
          isOpen={true}
          defaultDueAt={null}
          onSave={vi.fn()}
          onClose={vi.fn()}
        />
      );
      const dateBtn = view.container.querySelector<HTMLButtonElement>('button[aria-label="Date"]');
      expect(dateBtn).toBeTruthy();
      expect(dateBtn!.textContent).toContain('Soon');
      view.unmount();
    });

    it('renders Completion History panel for existing window task and calls onRemoveCompletionTimestamp', () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date(2026, 4, 20, 12, 0));

      const tsMay12 = new Date(2026, 4, 12, 12, 0, 0).getTime();
      const existingWindowTask = makeTask('edit-win', 'Change HVAC filter', {
        recurrence: {
          type: 'after_completion',
          intervalValue: 2,
          maxIntervalValue: 3,
          intervalUnit: 'months',
        },
        completionHistory: [tsMay12],
      });

      const onLogCompletionDate = vi.fn();
      const onRemoveCompletionTimestamp = vi.fn();

      const view = mount(
        <QuickAddSheet
          isOpen={true}
          initialTask={existingWindowTask}
          onSave={vi.fn()}
          onClose={vi.fn()}
          onLogCompletionDate={onLogCompletionDate}
          onRemoveCompletionTimestamp={onRemoveCompletionTimestamp}
        />
      );

      const repeatBtn = view.container.querySelector<HTMLButtonElement>('button[aria-label="Repeat"]');
      expect(repeatBtn).toBeTruthy();
      expect(repeatBtn!.textContent).toContain('Approx');
      const lastDoneBtn = view.container.querySelector<HTMLButtonElement>('button[aria-label="Last done"]');
      expect(lastDoneBtn).toBeTruthy();
      expect(lastDoneBtn!.textContent).toContain('Last done:');

      const panel = view.container.querySelector('[data-testid="completion-history-panel"]');
      expect(panel).toBeTruthy();
      expect(panel!.textContent).toContain('Done 1 time');

      const logInput = panel!.querySelector<HTMLInputElement>('input[aria-label="Log past completion date"]');
      expect(logInput).toBeTruthy();

      const removeBtn = panel!.querySelector<HTMLButtonElement>('button[aria-label="Remove completion on 2026-05-12"]');
      expect(removeBtn).toBeTruthy();

      act(() => {
        removeBtn!.click();
      });

      expect(onRemoveCompletionTimestamp).toHaveBeenCalledWith('edit-win', tsMay12);
      view.unmount();
    });
  });
