// @vitest-environment happy-dom
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CalendarMonthView } from '../calendar/CalendarMonthView';
import { formatDate } from '../../domain/dateUtils';
import { type Task } from '../../types/task';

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

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: `task-${Math.random().toString(36).slice(2, 7)}`,
    title: 'Test Task',
    dueAt: null,
    completionHistory: [],
    createdAt: Date.now(),
    updatedAt: Date.now(),
    ...overrides,
  };
}

describe('Calendar Overdue Display', () => {
  const mounted: Array<() => void> = [];

  afterEach(() => {
    while (mounted.length > 0) {
      mounted.pop()!();
    }
  });

  describe('CalendarMonthView Indicators', () => {
    it('renders red horizontal bar for past date with uncompleted task and blue horizontal bar for future date', () => {
      const now = new Date();
      const pastDate = new Date(now.getFullYear(), now.getMonth(), 1); // 1st of current month
      const pastStr = formatDate(pastDate);
      const futureDate = new Date(now.getFullYear(), now.getMonth(), 28);
      const futureStr = formatDate(futureDate);
      const todayStr = formatDate(now);

      // Only test if pastStr < todayStr and futureStr > todayStr
      const tasks: Task[] = [
        makeTask({ id: 't-past', title: 'Past Task', dueAt: pastStr }),
        makeTask({ id: 't-future', title: 'Future Task', dueAt: futureStr }),
      ];

      const { container, unmount } = mount(
        <CalendarMonthView
          tasks={tasks}
          year={now.getFullYear()}
          monthIndex={now.getMonth()}
          selectedDateStr={todayStr}
          expanded={true}
          onToggleExpanded={vi.fn()}
          onMonthChange={vi.fn()}
          onSelectDate={vi.fn()}
        />
      );
      mounted.push(unmount);

      const pastButton = container.querySelector(`button[data-date="${pastStr}"]`);
      const futureButton = container.querySelector(`button[data-date="${futureStr}"]`);

      expect(pastButton).toBeDefined();
      expect(futureButton).toBeDefined();

      if (pastStr < todayStr) {
        const pastBar = pastButton?.querySelector('span[aria-hidden="true"]');
        expect(pastBar?.className).toContain('w-3');
        expect(pastBar?.className).toContain('h-0.5');
        expect(pastBar?.className).toContain('bg-overdue');
      }

      if (futureStr > todayStr) {
        const futureBar = futureButton?.querySelector('span[aria-hidden="true"]');
        expect(futureBar?.className).toContain('w-3');
        expect(futureBar?.className).toContain('h-0.5');
        expect(futureBar?.className).toContain('bg-accent');
      }
    });

    it('uses contrasting bar colors when a date with open tasks is selected', () => {
      vi.useFakeTimers();
      try {
        vi.setSystemTime(new Date(2026, 10, 15, 12, 0, 0));
        const pastStr = '2026-11-10';
        const futureStr = '2026-11-20';
        const tasks: Task[] = [
          makeTask({ id: 't-past', title: 'Past Task', dueAt: pastStr }),
          makeTask({ id: 't-future', title: 'Future Task', dueAt: futureStr }),
        ];

        const futureSelected = mount(
          <CalendarMonthView
            tasks={tasks}
            year={2026}
            monthIndex={10}
            selectedDateStr={futureStr}
            expanded={true}
            onToggleExpanded={vi.fn()}
            onMonthChange={vi.fn()}
            onSelectDate={vi.fn()}
          />
        );
        mounted.push(futureSelected.unmount);

        const futureBar = futureSelected.container
          .querySelector(`button[data-date="${futureStr}"]`)
          ?.querySelector('span[aria-hidden="true"]');
        expect(futureBar?.className).toContain('bg-white/90');
        expect(futureBar?.className).not.toContain('bg-accent');

        const pastSelected = mount(
          <CalendarMonthView
            tasks={tasks}
            year={2026}
            monthIndex={10}
            selectedDateStr={pastStr}
            expanded={true}
            onToggleExpanded={vi.fn()}
            onMonthChange={vi.fn()}
            onSelectDate={vi.fn()}
          />
        );
        mounted.push(pastSelected.unmount);

        const pastBar = pastSelected.container
          .querySelector(`button[data-date="${pastStr}"]`)
          ?.querySelector('span[aria-hidden="true"]');
        expect(pastBar?.className).toContain('bg-red-200');
      } finally {
        vi.useRealTimers();
      }
    });
  });
});
