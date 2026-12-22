// @vitest-environment happy-dom
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SnoozeChoiceMenu } from '../menu/SnoozeChoiceMenu';
import { TaskCard } from '../taskCard/TaskCard';
import { SWIPE_DRAWER_WIDTH_WITH_SNOOZE } from '../taskCard/useTaskCardSwipe';
import { NavigationDrawer } from '../shell/NavigationDrawer';
import { DesktopSidebar } from '../shell/DesktopSidebar';
import { RecurringTasksView } from '../RecurringTasksView';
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
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 11, 10, 12, 0));
});

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe('Snooze UI Components', () => {
  describe('SnoozeChoiceMenu', () => {
    it('renders Tomorrow, 1 week, 2 weeks, Select date… and hides Unsnooze when not snoozed', () => {
      const onSelectDate = vi.fn();
      const onClose = vi.fn();

      const view = mount(
        <SnoozeChoiceMenu
          open={true}
          todayStr="2026-12-10"
          onSelectDate={onSelectDate}
          onClose={onClose}
        />
      );

      expect(view.container.textContent).toContain('Tomorrow');
      expect(view.container.textContent).toContain('1 week');
      expect(view.container.textContent).toContain('2 weeks');
      expect(view.container.textContent).toContain('Select date…');
      expect(view.container.textContent).not.toContain('Unsnooze');

      const oneWeekBtn = Array.from(view.container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('1 week')
      )!;
      act(() => {
        oneWeekBtn.click();
      });

      expect(onSelectDate).toHaveBeenCalledWith('2026-12-17');
      expect(onClose).toHaveBeenCalled();
      view.unmount();
    });

    it('filters out presets earlier than minDate', () => {
      const view = mount(
        <SnoozeChoiceMenu
          open={true}
          todayStr="2026-12-10"
          minDate="2026-12-18"
          onSelectDate={vi.fn()}
          onClose={vi.fn()}
        />
      );

      expect(view.container.textContent).not.toContain('Tomorrow');
      expect(view.container.textContent).not.toContain('1 week');
      expect(view.container.textContent).toContain('2 weeks');
      view.unmount();
    });

    it('shows headerLabel and Unsnooze when actively snoozed', () => {
      const onUnsnooze = vi.fn();
      const onClose = vi.fn();

      const view = mount(
        <SnoozeChoiceMenu
          open={true}
          todayStr="2026-12-10"
          headerLabel="Snooze 4 routines until"
          currentSnoozedUntil="2026-12-20"
          onSelectDate={vi.fn()}
          onClose={onClose}
          onUnsnooze={onUnsnooze}
        />
      );

      expect(view.container.textContent).toContain('Snooze 4 routines until');
      const unsnoozeBtn = Array.from(view.container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Unsnooze')
      )!;
      expect(unsnoozeBtn).toBeTruthy();

      act(() => {
        unsnoozeBtn.click();
      });

      expect(onUnsnooze).toHaveBeenCalled();
      expect(onClose).toHaveBeenCalled();
      view.unmount();
    });
  });

  describe('TaskCard', () => {
    it('renders Log Date and Snooze (without Skip Occurrence) for uncompleted after_completion task', () => {
      const onRequestLogDate = vi.fn();
      const onRequestSnooze = vi.fn();

      const view = mount(
        <TaskCard
          task={makeTask('task1', 'Water plants', {
            recurrence: {
              type: 'after_completion',
              intervalValue: 5,
              maxIntervalValue: 7,
              intervalUnit: 'days',
            },
          })}
          onComplete={vi.fn()}
          onRequestLogDate={onRequestLogDate}
          onRequestSnooze={onRequestSnooze}
        />
      );

      expect(view.container.querySelector('[aria-label="Log Date"]')).toBeTruthy();
      expect(view.container.querySelector('[aria-label="Skip Occurrence"]')).toBeNull();
      const snoozeBtn = view.container.querySelector<HTMLButtonElement>(
        '[data-hover-action="snooze"]'
      )!;
      expect(snoozeBtn).toBeTruthy();

      act(() => {
        snoozeBtn.click();
      });
      expect(onRequestSnooze).toHaveBeenCalledTimes(1);
      view.unmount();
    });

    it('renders Change Date and Snoozed alongside disabled Skip and Delete for snoozed uncompleted fixed_interval task', () => {
      const onRequestChangeDate = vi.fn();
      const onRequestSnooze = vi.fn();
      const onRequestSkipOccurrence = vi.fn();

      const view = mount(
        <TaskCard
          task={makeTask('task2', 'Daily vitamins', {
            dueAt: '2026-12-10',
            startDate: '2026-12-01',
            snoozedFrom: '2026-12-10',
            snoozedUntil: '2026-12-20',
            recurrence: { type: 'fixed_interval', intervalValue: 1, intervalUnit: 'days' },
          })}
          onComplete={vi.fn()}
          onRequestChangeDate={onRequestChangeDate}
          onRequestSnooze={onRequestSnooze}
          onRequestSkipOccurrence={onRequestSkipOccurrence}
        />
      );

      const drawer = view.container.querySelector<HTMLElement>('[data-testid="task-action-drawer"]')!;
      expect(drawer.style.width).toBe(`${SWIPE_DRAWER_WIDTH_WITH_SNOOZE}px`);
      expect(
        Array.from(drawer.querySelectorAll('button')).map((b) => b.getAttribute('aria-label'))
      ).toEqual(['Change Date', 'Snoozed', 'Skip Occurrence', 'Delete']);
      const skipSwipeBtn = Array.from(drawer.querySelectorAll('button')).find((b) =>
        b.getAttribute('aria-label')?.includes('Skip Occurrence')
      )!;
      expect(skipSwipeBtn.disabled).toBe(true);

      const dateHoverBtn = view.container.querySelector<HTMLButtonElement>(
        '[data-hover-action="date"]'
      )!;
      const snoozeHoverBtn = view.container.querySelector<HTMLButtonElement>(
        '[data-hover-action="snooze"]'
      )!;
      expect(dateHoverBtn).toBeTruthy();
      expect(snoozeHoverBtn).toBeTruthy();

      act(() => {
        dateHoverBtn.click();
        snoozeHoverBtn.click();
      });
      expect(onRequestChangeDate).toHaveBeenCalledTimes(1);
      expect(onRequestSnooze).toHaveBeenCalledTimes(1);
      view.unmount();
    });

    it('renders Change Date, Snooze, enabled Skip, and Delete for unsnoozed uncompleted fixed_interval task', () => {
      const onRequestChangeDate = vi.fn();
      const onRequestSnooze = vi.fn();
      const onRequestSkipOccurrence = vi.fn();

      const view = mount(
        <TaskCard
          task={makeTask('task2b', 'Weekly trash', {
            dueAt: '2026-12-14',
            startDate: '2026-12-07',
            recurrence: { type: 'fixed_interval', intervalValue: 1, intervalUnit: 'weeks' },
          })}
          onComplete={vi.fn()}
          onRequestChangeDate={onRequestChangeDate}
          onRequestSnooze={onRequestSnooze}
          onRequestSkipOccurrence={onRequestSkipOccurrence}
        />
      );

      const drawer = view.container.querySelector<HTMLElement>('[data-testid="task-action-drawer"]')!;
      expect(drawer.style.width).toBe(`${SWIPE_DRAWER_WIDTH_WITH_SNOOZE}px`);
      expect(
        Array.from(drawer.querySelectorAll('button')).map((b) => b.getAttribute('aria-label'))
      ).toEqual(['Change Date', 'Snooze', 'Skip Occurrence', 'Delete']);

      const skipSwipeBtn = drawer.querySelector<HTMLButtonElement>(
        'button[aria-label="Skip Occurrence"]'
      )!;
      expect(skipSwipeBtn.disabled).toBe(false);

      const changeDateSwipeBtn = drawer.querySelector<HTMLButtonElement>(
        'button[aria-label="Change Date"]'
      )!;
      act(() => {
        changeDateSwipeBtn.click();
      });
      expect(onRequestChangeDate).toHaveBeenCalledTimes(1);
      view.unmount();
    });

    it('retains Change Date for one-time and completed fixed tasks', () => {
      const onRequestChangeDate = vi.fn();
      const onRequestSnooze = vi.fn();

      const viewOneTime = mount(
        <TaskCard
          task={makeTask('task3', 'Buy milk', { dueAt: '2026-12-10' })}
          onComplete={vi.fn()}
          onRequestChangeDate={onRequestChangeDate}
          onRequestSnooze={onRequestSnooze}
        />
      );
      expect(viewOneTime.container.querySelector('[data-hover-action="date"]')).toBeTruthy();
      expect(viewOneTime.container.querySelector('[data-hover-action="snooze"]')).toBeNull();
      viewOneTime.unmount();

      const viewCompletedFixed = mount(
        <TaskCard
          task={makeTask('task4', 'Completed daily', {
            dueAt: '2026-12-10',
            completedAt: new Date(2026, 11, 10, 9, 0).getTime(),
            recurrence: { type: 'fixed_interval', intervalValue: 1, intervalUnit: 'days' },
          })}
          onComplete={vi.fn()}
          onRequestChangeDate={onRequestChangeDate}
          onRequestSnooze={onRequestSnooze}
        />
      );
      expect(viewCompletedFixed.container.querySelector('[data-hover-action="date"]')).toBeTruthy();
      expect(viewCompletedFixed.container.querySelector('[data-hover-action="snooze"]')).toBeNull();
      viewCompletedFixed.unmount();
    });
  });

  describe('NavigationDrawer and DesktopSidebar', () => {
    it('renders Unsnooze all above Sync Now (and below Shortcuts on desktop) only when snoozedCount > 0', () => {
      const onUnsnoozeAll = vi.fn();

      const emptyDrawer = mount(
        <NavigationDrawer
          open={true}
          activeNav="calendar"
          syncPhase="idle"
          snoozedCount={0}
          onClose={vi.fn()}
          onSelectCalendar={vi.fn()}
          onSelectSoon={vi.fn()}
          onSelectSomeday={vi.fn()}
          onSelectRecurring={vi.fn()}
          onSelectSearch={vi.fn()}
          onUnsnoozeAll={onUnsnoozeAll}
          onSyncNow={vi.fn()}
          onUpdateApp={vi.fn()}
          onOpenSettings={vi.fn()}
        />
      );
      expect(emptyDrawer.container.querySelector('[data-testid="drawer-unsnooze-all"]')).toBeNull();
      emptyDrawer.unmount();

      const drawer = mount(
        <NavigationDrawer
          open={true}
          activeNav="calendar"
          syncPhase="idle"
          snoozedCount={3}
          onClose={vi.fn()}
          onSelectCalendar={vi.fn()}
          onSelectSoon={vi.fn()}
          onSelectSomeday={vi.fn()}
          onSelectRecurring={vi.fn()}
          onSelectSearch={vi.fn()}
          onUnsnoozeAll={onUnsnoozeAll}
          onSyncNow={vi.fn()}
          onUpdateApp={vi.fn()}
          onOpenSettings={vi.fn()}
        />
      );
      const drawerBtn = drawer.container.querySelector<HTMLButtonElement>(
        '[data-testid="drawer-unsnooze-all"]'
      )!;
      expect(drawerBtn.textContent).toContain('Unsnooze all (3)');
      expect(drawerBtn.nextElementSibling?.textContent).toContain('Sync Now');
      act(() => {
        drawerBtn.click();
      });
      expect(onUnsnoozeAll).toHaveBeenCalledTimes(1);
      drawer.unmount();

      const sidebar = mount(
        <DesktopSidebar
          wide={true}
          activeNav="calendar"
          syncPhase="idle"
          snoozedCount={3}
          onSelectCalendar={vi.fn()}
          onSelectSoon={vi.fn()}
          onSelectSomeday={vi.fn()}
          onSelectRecurring={vi.fn()}
          onSelectSearch={vi.fn()}
          onOpenShortcuts={vi.fn()}
          onUnsnoozeAll={onUnsnoozeAll}
          onSyncNow={vi.fn()}
          onUpdateApp={vi.fn()}
          onOpenSettings={vi.fn()}
        />
      );
      const sidebarBtn = sidebar.container.querySelector<HTMLButtonElement>(
        '[data-testid="sidebar-unsnooze-all"]'
      )!;
      expect(sidebarBtn.textContent).toContain('Unsnooze all (3)');
      expect(sidebarBtn.previousElementSibling?.textContent).toContain('Shortcuts');
      expect(sidebarBtn.nextElementSibling?.textContent).toContain('Sync Now');
      act(() => {
        sidebarBtn.click();
      });
      expect(onUnsnoozeAll).toHaveBeenCalledTimes(2);
      sidebar.unmount();
    });
  });

  describe('RecurringTasksView', () => {
    it('renders Snooze all, conditional Snoozed (N) filter pill, and Unsnooze all banner', () => {
      const onSnoozeAllRecurring = vi.fn();
      const onUnsnoozeAll = vi.fn();

      const tasks: Task[] = [
        makeTask('r-1', 'Plants', {
          snoozedUntil: '2026-12-20',
          recurrence: {
            type: 'after_completion',
            intervalValue: 5,
            maxIntervalValue: 7,
            intervalUnit: 'days',
          },
        }),
        makeTask('r-2', 'Vitamins', {
          dueAt: '2026-12-10',
          startDate: '2026-12-01',
          recurrence: { type: 'fixed_interval', intervalValue: 1, intervalUnit: 'days' },
        }),
      ];

      const view = mount(
        <RecurringTasksView
          tasks={tasks}
          showDetails={false}
          onComplete={vi.fn()}
          onEdit={vi.fn()}
          onDelete={vi.fn()}
          onSnoozeAllRecurring={onSnoozeAllRecurring}
          onUnsnoozeAll={onUnsnoozeAll}
        />
      );

      expect(view.container.textContent).toContain('Snoozed (1)');
      const banner = view.container.querySelector('[data-testid="recurring-snoozed-banner"]')!;
      expect(banner.textContent).toContain('1 routine snoozed');
      const bannerUnsnoozeBtn = Array.from(banner.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Unsnooze all')
      )!;
      act(() => {
        bannerUnsnoozeBtn.click();
      });
      expect(onUnsnoozeAll).toHaveBeenCalledTimes(1);

      const snoozeAllBtn = view.container.querySelector<HTMLButtonElement>(
        '[data-testid="snooze-all-recurring-btn"]'
      )!;
      act(() => {
        snoozeAllBtn.click();
      });
      const twoWeeksBtn = Array.from(view.container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('2 weeks')
      )!;
      act(() => {
        twoWeeksBtn.click();
      });
      expect(onSnoozeAllRecurring).toHaveBeenCalledWith('2026-12-24');
      view.unmount();
    });
  });

  describe('QuickAddSheet', () => {
    it('renders Snooze banner and RepeatPanel Snooze row when editing snoozed task, and saves snoozedUntil: null on Unsnooze', async () => {
      const onSave = vi.fn().mockResolvedValue(true);

      const view = mount(
        <QuickAddSheet
          isOpen={true}
          initialTask={makeTask('q-1', 'Water plants', {
            snoozedUntil: '2026-12-20',
            recurrence: {
              type: 'after_completion',
              intervalValue: 5,
              maxIntervalValue: 7,
              intervalUnit: 'days',
            },
          })}
          onSave={onSave}
          onClose={vi.fn()}
        />
      );

      const banner = view.container.querySelector('[data-testid="quick-add-snooze-banner"]')!;
      expect(banner.textContent).toContain('Snoozed until Dec 20');
      expect(view.container.querySelector('[data-testid="repeat-panel-snooze-btn"]')).toBeTruthy();

      const unsnoozeBtn = Array.from(banner.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Unsnooze')
      )!;
      act(() => {
        unsnoozeBtn.click();
      });

      const saveBtn = view.container.querySelector<HTMLButtonElement>(
        '[aria-label="Save routine"]'
      )!;
      await act(async () => {
        saveBtn.click();
      });

      expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ snoozedUntil: null }));
      view.unmount();
    });
  });
});
