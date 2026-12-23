// @vitest-environment happy-dom
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CalendarMonthView } from '../calendar/CalendarMonthView';
import { DeleteConfirmDialog } from '../dialogs/DeleteConfirmDialog';
import { QuickAddSheet } from '../quickAdd/QuickAddSheet';
import type { Task } from '../../types/task';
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


  describe('DeleteConfirmDialog', () => {
    it('shows Stop Repeating (Keep History) and Delete Everything for recurring tasks with history', () => {
      const task = makeTask('rec-hist', 'Mop kitchen', {
        recurrence: {
          type: 'after_completion',
          intervalValue: 7,
          maxIntervalValue: 10,
          intervalUnit: 'days',
        },
        completionHistory: [new Date(2026, 4, 10, 12, 0).getTime()],
      });
      const onClose = vi.fn();
      const onConfirm = vi.fn();
      const onStopRepeating = vi.fn();

      const view = mount(
        <DeleteConfirmDialog
          isOpen={true}
          task={task}
          onClose={onClose}
          onConfirm={onConfirm}
          onStopRepeating={onStopRepeating}
        />
      );

      const buttons = Array.from(view.container.querySelectorAll('button')).map((b) => b.textContent?.trim());
      expect(buttons).toContain('Stop Repeating (Keep History)');
      expect(buttons).toContain('Delete Everything');

      const stopBtn = Array.from(view.container.querySelectorAll('button')).find(
        (b) => b.textContent?.trim() === 'Stop Repeating (Keep History)'
      );
      act(() => {
        stopBtn!.click();
      });

      expect(onClose).toHaveBeenCalledTimes(1);
      expect(onStopRepeating).toHaveBeenCalledWith(task);
      expect(onConfirm).not.toHaveBeenCalled();
      view.unmount();
    });

    it('shows Delete All Occurrences for recurring tasks without history and Delete for one-off tasks', () => {
      const recurringNoHist = makeTask('rec-empty', 'Empty Repeat', {
        dueAt: '2026-05-20',
        recurrence: {
          type: 'fixed_interval',
          intervalValue: 1,
          intervalUnit: 'weeks',
        },
        completionHistory: [],
      });

      const viewRec = mount(
        <DeleteConfirmDialog
          isOpen={true}
          task={recurringNoHist}
          onClose={vi.fn()}
          onConfirm={vi.fn()}
          onStopRepeating={vi.fn()}
        />
      );
      expect(viewRec.container.textContent).toContain('Delete All Occurrences');
      expect(viewRec.container.textContent).not.toContain('Stop Repeating (Keep History)');
      viewRec.unmount();

      const oneOff = makeTask('one-off', 'Buy lightbulb');
      const viewOne = mount(
        <DeleteConfirmDialog
          isOpen={true}
          task={oneOff}
          onClose={vi.fn()}
          onConfirm={vi.fn()}
        />
      );
      const confirmBtn = Array.from(viewOne.container.querySelectorAll('button')).find(
        (b) => b.textContent?.trim() === 'Delete'
      );
      expect(confirmBtn).toBeTruthy();
      viewOne.unmount();
    });

    it('counts duplicate same-day completion timestamps as a single past completion (Bug B)', () => {
      const task = makeTask('rec-dup-day', 'Daily pills', {
        dueAt: '2026-05-10',
        recurrence: {
          type: 'fixed_interval',
          intervalValue: 1,
          intervalUnit: 'days',
        },
        completionHistory: [
          new Date(2026, 4, 10, 9, 0).getTime(),
          new Date(2026, 4, 10, 18, 0).getTime(),
        ],
      });

      const view = mount(
        <DeleteConfirmDialog
          isOpen={true}
          task={task}
          onClose={vi.fn()}
          onConfirm={vi.fn()}
          onStopRepeating={vi.fn()}
        />
      );

      expect(view.container.textContent).toContain('1 past completion');
      expect(view.container.textContent).not.toContain('2 past completions');
      view.unmount();
    });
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

  describe('CalendarMonthView', () => {
    it("keeps today's date distinctly highlighted when another day is selected", () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date(2026, 4, 20, 12, 0));

      const view = mount(
        <CalendarMonthView
          tasks={[]}
          year={2026}
          monthIndex={4}
          selectedDateStr="2026-05-15"
          expanded={true}
          onToggleExpanded={vi.fn()}
          onMonthChange={vi.fn()}
          onSelectDate={vi.fn()}
        />
      );

      const todayBtn = view.container.querySelector<HTMLButtonElement>('button[data-date="2026-05-20"]');
      const selectedBtn = view.container.querySelector<HTMLButtonElement>('button[data-date="2026-05-15"]');

      expect(todayBtn).toBeTruthy();
      expect(selectedBtn).toBeTruthy();
      expect(todayBtn!.getAttribute('aria-current')).toBe('date');
      expect(selectedBtn!.getAttribute('aria-current')).toBeNull();

      const todayNumeral = todayBtn!.querySelector('span');
      const selectedNumeral = selectedBtn!.querySelector('span');

      expect(todayNumeral!.className).toContain('bg-accent-soft');
      expect(todayNumeral!.className).toContain('ring-1');
      expect(todayNumeral!.className).toContain('text-accent');
      expect(todayNumeral!.className).not.toContain('bg-accent text-white');

      expect(selectedNumeral!.className).toContain('bg-accent');
      expect(selectedNumeral!.className).toContain('text-white');

      view.unmount();
    });
  });
