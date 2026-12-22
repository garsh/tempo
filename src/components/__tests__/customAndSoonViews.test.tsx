// @vitest-environment happy-dom
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CustomOffCalendarView } from '../CustomView';
import { SoonView } from '../soon/SoonView';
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


  describe('SoonView & CustomOffCalendarView', () => {
    it('SoonView renders empty state when there are no undated one-time tasks', () => {
      const view = mount(
        <SoonView
          soonTasks={[]}
          showDetails={false}
          onReorderSoon={vi.fn()}
          onSelect={vi.fn()}
          onComplete={vi.fn()}
          onEdit={vi.fn()}
          onDelete={vi.fn()}
        />
      );
      expect(view.container.textContent).toContain('No soon tasks');
      view.unmount();
    });

    it('SoonView renders flat undated one-time tasks with no One-Time or Recurring headers', () => {
      const oneTime = makeTask('o-1', 'Donate old monitor');

      const view = mount(
        <SoonView
          soonTasks={[oneTime]}
          showDetails={false}
          onReorderSoon={vi.fn()}
          onSelect={vi.fn()}
          onComplete={vi.fn()}
          onEdit={vi.fn()}
          onDelete={vi.fn()}
        />
      );

      expect(view.container.querySelector('section[aria-label="One-Time"]')).toBeNull();
      expect(view.container.querySelector('section[aria-label="Recurring"]')).toBeNull();
      expect(view.container.textContent).not.toContain('One-Time');
      expect(view.container.textContent).toContain('Donate old monitor');
      view.unmount();
    });

    it('CustomOffCalendarView renders Overdue, Recurring, Soon, and Completed sections', () => {
      const overdue = makeTask('ov-1', 'Overdue bill', { dueAt: '2026-05-01' });
      const periodic = makeTask('p-1', 'Clean kettle', {
        recurrence: {
          type: 'after_completion',
          intervalValue: 2,
          maxIntervalValue: 4,
          intervalUnit: 'weeks',
        },
      });
      const oneTime = makeTask('o-1', 'Donate old monitor');
      const completed = makeTask('c-1', 'Done today', {
        dueAt: '2026-05-20',
        completedAt: Date.now(),
        completionHistory: [Date.now()],
      });

      const view = mount(
        <CustomOffCalendarView
          overdueTasks={[overdue]}
          recurringTasks={[periodic]}
          soonTasks={[oneTime]}
          completedTasks={[completed]}
          todayDateStr="2026-05-20"
          showDetails={false}
          collapsedGroups={{}}
          onToggleGroup={vi.fn()}
          onReorderSoon={vi.fn()}
          onSelect={vi.fn()}
          onComplete={vi.fn()}
          onEdit={vi.fn()}
          onDelete={vi.fn()}
        />
      );

      expect(view.container.querySelector('section[aria-label="Overdue"]')).toBeTruthy();
      expect(view.container.querySelector('section[aria-label="Recurring"]')).toBeTruthy();
      expect(view.container.querySelector('section[aria-label="Soon"]')).toBeTruthy();
      expect(view.container.querySelector('section[aria-label="Completed"]')).toBeTruthy();
      expect(view.container.querySelector('section[aria-label="One-Time"]')).toBeNull();
      expect(view.container.querySelector('[data-testid="radial-progress-ring"]')).toBeTruthy();
      expect(view.container.textContent).not.toContain('Not done yet');
      expect(view.container.textContent).toContain('Overdue bill');
      expect(view.container.textContent).toContain('Clean kettle');
      expect(view.container.textContent).toContain('Donate old monitor');
      expect(view.container.textContent).toContain('Done today');
      view.unmount();
    });
  });

