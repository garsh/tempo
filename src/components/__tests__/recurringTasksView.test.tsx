// @vitest-environment happy-dom
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RecurringTasksView } from '../RecurringTasksView';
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


  describe('RecurringTasksView', () => {
    it('renders empty state when there are no active recurring tasks', () => {
      const view = mount(
        <RecurringTasksView
          tasks={[]}
          showDetails={false}
          onClose={vi.fn()}
          onComplete={vi.fn()}
          onEdit={vi.fn()}
          onDelete={vi.fn()}
        />
      );
      const container = view.container.querySelector('[data-testid="recurring-tasks-view"]')!;
      expect(container.textContent).toContain('No active recurring tasks');
      expect(container.querySelectorAll('section')).toHaveLength(0);
      view.unmount();
    });

    it('renders active approximate (including before_min) and fixed tasks in a unified flat list ordered by closeness to due while excluding stopped/finished series', () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date(2026, 4, 20, 12, 0)); // 2026-05-20

      // Opens in 4 days (May 24)
      const beforeMinApprox = makeTask('approx-before', 'Flush water heater', {
        recurrence: {
          type: 'after_completion',
          intervalValue: 5,
          maxIntervalValue: 8,
          intervalUnit: 'days',
        },
        completionHistory: [new Date(2026, 4, 19, 10, 0).getTime()],
      });

      const stoppedApprox = makeTask('approx-stopped', 'Seasonal gutter check', {
        recurrence: {
          type: 'after_completion',
          intervalValue: 2,
          maxIntervalValue: 3,
          intervalUnit: 'weeks',
          endOnDate: '2026-05-10',
        },
        completionHistory: [new Date(2026, 4, 10, 10, 0).getTime()],
      });

      // Due in 2 days (May 22)
      const activeFixed = makeTask('fixed-active', 'Take out trash', {
        dueAt: '2026-05-22',
        startDate: '2026-05-01',
        recurrence: {
          type: 'fixed_interval',
          intervalValue: 1,
          intervalUnit: 'weeks',
          weekdays: [5],
        },
      });

      const finishedFixed = makeTask('fixed-done', 'Old vitamin course', {
        dueAt: '2026-05-01',
        startDate: '2026-05-01',
        recurrence: {
          type: 'fixed_interval',
          intervalValue: 1,
          intervalUnit: 'days',
          endOnDate: '2026-05-05',
        },
        completionHistory: [
          new Date(2026, 4, 1, 12, 0).getTime(),
          new Date(2026, 4, 2, 12, 0).getTime(),
          new Date(2026, 4, 3, 12, 0).getTime(),
          new Date(2026, 4, 4, 12, 0).getTime(),
          new Date(2026, 4, 5, 12, 0).getTime(),
        ],
      });

      const view = mount(
        <RecurringTasksView
          tasks={[beforeMinApprox, stoppedApprox, activeFixed, finishedFixed]}
          showDetails={false}
          onClose={vi.fn()}
          onComplete={vi.fn()}
          onEdit={vi.fn()}
          onDelete={vi.fn()}
        />
      );

      const list = view.container.querySelector('[data-testid="recurring-tasks-view"]')!;
      expect(list.querySelectorAll('section')).toHaveLength(0);

      const titles = Array.from(list.querySelectorAll('[data-testid="task-title"]')).map(
        (el) => el.textContent
      );
      expect(titles).toEqual(['Take out trash', 'Flush water heater']);
      expect(list.textContent).not.toContain('Seasonal gutter check');
      expect(list.textContent).not.toContain('Old vitamin course');
      expect(list.textContent).toContain('Every Fri');
      expect(list.textContent).toContain(
        'Last done yesterday · Opens in 4 days · every 5–8 days'
      );
      view.unmount();
    });

    it('orders mixed overdue, due-today, in-window, not_done_yet, and upcoming series (C3 + D2) and preserves per-type actions', () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date(2026, 10, 22, 12, 0)); // 2026-11-22

      const overdueFixed = makeTask('fixed-over', 'Daily pills', {
        dueAt: '2026-11-20',
        startDate: '2026-11-01',
        recurrence: { type: 'fixed_interval', intervalValue: 1, intervalUnit: 'days' },
      });
      const dueTodayApprox = makeTask('approx-today', 'Exact max chore', {
        recurrence: {
          type: 'after_completion',
          intervalValue: 3,
          maxIntervalValue: 5,
          intervalUnit: 'days',
        },
        completionHistory: [new Date(2026, 10, 17, 10, 0).getTime()],
      });
      const inWinApprox = makeTask('approx-inwin', 'Descaling cycle', {
        recurrence: {
          type: 'after_completion',
          intervalValue: 3,
          maxIntervalValue: 5,
          intervalUnit: 'days',
        },
        completionHistory: [new Date(2026, 10, 18, 10, 0).getTime()],
      });
      const notDoneApprox = makeTask('approx-notdone', 'Brand new routine', {
        recurrence: {
          type: 'after_completion',
          intervalValue: 3,
          maxIntervalValue: 5,
          intervalUnit: 'days',
        },
      });
      const upcomingFixed1d = makeTask('fixed-1d', 'Trash tomorrow', {
        dueAt: '2026-11-23',
        startDate: '2026-11-02',
        recurrence: { type: 'fixed_interval', intervalValue: 1, intervalUnit: 'weeks' },
        completionHistory: [new Date(2026, 10, 16, 10, 0).getTime()],
      });
      const upcomingApprox2d = makeTask('approx-2d', 'Water ferns', {
        recurrence: {
          type: 'after_completion',
          intervalValue: 3,
          maxIntervalValue: 5,
          intervalUnit: 'days',
        },
        completionHistory: [new Date(2026, 10, 21, 10, 0).getTime()],
      });
      const upcomingAnnual60d = makeTask('annual-60d', 'Drain tank', {
        createdAt: new Date(2025, 11, 1).getTime(),
        recurrence: {
          type: 'annual_window',
          intervalValue: 1,
          intervalUnit: 'years',
          annualWindows: [{ startMonth: 1, startDay: 21, endMonth: 2, endDay: 20 }],
        },
        completionHistory: [new Date(2026, 1, 1, 10, 0).getTime()],
      });

      const onEdit = vi.fn();
      const onRequestLogDate = vi.fn();
      const onRequestChangeDate = vi.fn();
      const onRequestSkipOccurrence = vi.fn();
      const onRequestDelete = vi.fn();

      const view = mount(
        <RecurringTasksView
          tasks={[
            upcomingAnnual60d,
            notDoneApprox,
            upcomingApprox2d,
            overdueFixed,
            upcomingFixed1d,
            inWinApprox,
            dueTodayApprox,
          ]}
          showDetails={false}
          onClose={vi.fn()}
          onComplete={vi.fn()}
          onEdit={onEdit}
          onDelete={vi.fn()}
          onRequestLogDate={onRequestLogDate}
          onRequestChangeDate={onRequestChangeDate}
          onRequestSkipOccurrence={onRequestSkipOccurrence}
          onRequestDelete={onRequestDelete}
        />
      );

      const list = view.container.querySelector('[data-testid="recurring-tasks-view"]')!;
      const titles = Array.from(list.querySelectorAll('[data-testid="task-title"]')).map(
        (el) => el.textContent
      );
      expect(titles).toEqual([
        'Daily pills',
        'Exact max chore',
        'Descaling cycle',
        'Brand new routine',
        'Trash tomorrow',
        'Water ferns',
        'Drain tank',
      ]);

      expect(list.textContent).toContain('Last day of window · every 3–5 days');
      expect(list.textContent).toContain('1 day left · every 3–5 days');
      expect(list.textContent).toContain('Not done yet · every 3–5 days');
      expect(list.textContent).toContain('Opens in 2 days · every 3–5 days');
      expect(list.textContent).toContain('Starts Jan 21, 2027 (in 2 months) · Jan 21 – Feb 20');

      const rows = Array.from(list.children) as HTMLElement[];
      // Window row click calls onEdit(raw) and has Log Date action
      const waterFernsRow = rows[5];
      act(() => {
        waterFernsRow.click();
      });
      expect(onEdit).toHaveBeenLastCalledWith(upcomingApprox2d);
      const logBtn = waterFernsRow.querySelector<HTMLButtonElement>('button[aria-label="Log Date"]');
      expect(logBtn).toBeTruthy();
      act(() => {
        logBtn!.click();
      });
      expect(onRequestLogDate).toHaveBeenCalledTimes(1);
      expect(onRequestLogDate.mock.calls[0][0].id).toBe('approx-2d');

      // Fixed row click calls onEdit(projected) and delete passes raw task
      const trashRow = rows[4];
      act(() => {
        trashRow.click();
      });
      expect(onEdit.mock.calls[1][0].id).toBe('fixed-1d');
      expect(onEdit.mock.calls[1][0].dueAt).toBe('2026-11-23');

      const changeBtn = trashRow.querySelector<HTMLButtonElement>('button[aria-label="Change Date"]');
      const skipBtn = trashRow.querySelector<HTMLButtonElement>('button[aria-label="Skip Occurrence"]');
      const deleteBtn = trashRow.querySelector<HTMLButtonElement>('button[aria-label="Delete"]');
      expect(changeBtn).toBeTruthy();
      expect(skipBtn).toBeTruthy();
      expect(skipBtn!.disabled).toBe(false);
      act(() => {
        changeBtn!.click();
        skipBtn!.click();
        deleteBtn!.click();
      });
      expect(onRequestChangeDate).toHaveBeenCalledTimes(1);
      expect(onRequestSkipOccurrence).toHaveBeenCalledTimes(1);
      expect(onRequestDelete).toHaveBeenCalledWith(upcomingFixed1d);

      view.unmount();
    });

    it('Due filter includes overdue/today fixed and open/past-max window routines while excluding snoozed and future ones', () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date(2026, 10, 22, 12, 0)); // 2026-11-22

      const overdueFixed = makeTask('fixed-over', 'Overdue Fixed', {
        dueAt: '2026-11-20',
        startDate: '2026-11-01',
        recurrence: { type: 'fixed_interval', intervalValue: 1, intervalUnit: 'days' },
      });
      const todayFixed = makeTask('fixed-today', 'Today Fixed', {
        dueAt: '2026-11-22',
        startDate: '2026-11-22',
        recurrence: { type: 'fixed_interval', intervalValue: 1, intervalUnit: 'weeks' },
      });
      const futureFixed = makeTask('fixed-future', 'Future Fixed', {
        dueAt: '2026-11-25',
        startDate: '2026-11-25',
        recurrence: { type: 'fixed_interval', intervalValue: 1, intervalUnit: 'weeks' },
      });
      const snoozedFixed = makeTask('fixed-snoozed', 'Snoozed Fixed', {
        dueAt: '2026-11-20',
        startDate: '2026-11-01',
        snoozedUntil: '2026-11-24',
        recurrence: { type: 'fixed_interval', intervalValue: 1, intervalUnit: 'days' },
      });
      const inWindowApprox = makeTask('approx-open', 'Open Approx', {
        recurrence: { type: 'after_completion', intervalValue: 3, maxIntervalValue: 5, intervalUnit: 'days' },
        completionHistory: [new Date(2026, 10, 18, 10, 0).getTime()],
      });
      const beforeMinApprox = makeTask('approx-wait', 'Waiting Approx', {
        recurrence: { type: 'after_completion', intervalValue: 3, maxIntervalValue: 5, intervalUnit: 'days' },
        completionHistory: [new Date(2026, 10, 21, 10, 0).getTime()],
      });
      const snoozedApprox = makeTask('approx-snoozed', 'Snoozed Approx', {
        snoozedUntil: '2026-11-24',
        recurrence: { type: 'after_completion', intervalValue: 3, maxIntervalValue: 5, intervalUnit: 'days' },
      });
      const openAnnual = makeTask('annual-open', 'Open Yearly', {
        createdAt: new Date(2025, 0, 1).getTime(),
        recurrence: {
          type: 'annual_window',
          intervalValue: 1,
          intervalUnit: 'years',
          annualWindows: [{ startMonth: 11, startDay: 15, endMonth: 11, endDay: 30 }],
        },
      });

      const view = mount(
        <RecurringTasksView
          tasks={[
            overdueFixed,
            todayFixed,
            futureFixed,
            snoozedFixed,
            inWindowApprox,
            beforeMinApprox,
            snoozedApprox,
            openAnnual,
          ]}
          showDetails={false}
          onClose={vi.fn()}
          onComplete={vi.fn()}
          onEdit={vi.fn()}
          onDelete={vi.fn()}
        />
      );

      const dueBtn = Array.from(
        view.container.querySelectorAll<HTMLButtonElement>('div[aria-label="Filter recurring tasks"] button')
      ).find((b) => b.textContent?.trim() === 'Due');
      expect(dueBtn).toBeTruthy();
      act(() => {
        dueBtn!.click();
      });

      const titles = Array.from(
        view.container.querySelectorAll('[data-testid="recurring-tasks-view"] [data-testid="task-title"]')
      ).map((el) => el.textContent);
      expect(titles).toEqual(['Overdue Fixed', 'Today Fixed', 'Open Approx', 'Open Yearly']);
      view.unmount();

      // Empty state when no routines are currently due
      const emptyDueView = mount(
        <RecurringTasksView
          tasks={[futureFixed, beforeMinApprox]}
          showDetails={false}
          onClose={vi.fn()}
          onComplete={vi.fn()}
          onEdit={vi.fn()}
          onDelete={vi.fn()}
        />
      );
      const dueBtn2 = Array.from(
        emptyDueView.container.querySelectorAll<HTMLButtonElement>('div[aria-label="Filter recurring tasks"] button')
      ).find((b) => b.textContent?.trim() === 'Due');
      act(() => {
        dueBtn2!.click();
      });
      expect(emptyDueView.container.textContent).toContain('No recurring tasks currently due');
      emptyDueView.unmount();
    });

    it('surfaces yesterday overdue occurrence when today is skipped, completed, or endOnDate is today', () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date(2026, 10, 22, 12, 0)); // 2026-11-22

      const todaySkipped = makeTask('vit-skip', 'Vitamins skipped today', {
        startDate: '2026-11-20',
        dueAt: '2026-11-20',
        recurrence: { type: 'fixed_interval', intervalValue: 1, intervalUnit: 'days' },
        completionHistory: [new Date(2026, 10, 20, 9, 0).getTime()],
        skippedDates: ['2026-11-22'],
      });
      const todayDone = makeTask('vit-done', 'Vitamins done today', {
        startDate: '2026-11-20',
        dueAt: '2026-11-20',
        recurrence: { type: 'fixed_interval', intervalValue: 1, intervalUnit: 'days' },
        completionHistory: [
          new Date(2026, 10, 20, 9, 0).getTime(),
          new Date(2026, 10, 22, 9, 0).getTime(),
        ],
      });
      const endTodaySkipped = makeTask('vit-end-skip', 'Vitamins ending today', {
        startDate: '2026-11-20',
        dueAt: '2026-11-20',
        recurrence: {
          type: 'fixed_interval',
          intervalValue: 1,
          intervalUnit: 'days',
          endOnDate: '2026-11-22',
        },
        completionHistory: [new Date(2026, 10, 20, 9, 0).getTime()],
        skippedDates: ['2026-11-22'],
      });

      const onEdit = vi.fn();
      const view = mount(
        <RecurringTasksView
          tasks={[todaySkipped, todayDone, endTodaySkipped]}
          showDetails={false}
          onClose={vi.fn()}
          onComplete={vi.fn()}
          onEdit={onEdit}
          onDelete={vi.fn()}
        />
      );

      const list = view.container.querySelector('[data-testid="recurring-tasks-view"]')!;
      expect(list.textContent).toContain('Vitamins skipped today');
      expect(list.textContent).toContain('Vitamins done today');
      expect(list.textContent).toContain('Vitamins ending today');
      expect(list.textContent).toContain('1 day overdue');

      // All three appear under the Due filter
      const dueBtn = Array.from(
        view.container.querySelectorAll<HTMLButtonElement>('div[aria-label="Filter recurring tasks"] button')
      ).find((b) => b.textContent?.trim() === 'Due');
      act(() => {
        dueBtn!.click();
      });
      const titles = Array.from(list.querySelectorAll('[data-testid="task-title"]')).map(
        (el) => el.textContent
      );
      expect(titles).toEqual([
        'Vitamins done today',
        'Vitamins ending today',
        'Vitamins skipped today',
      ]);

      // Clicking a row projects yesterday's overdue date
      act(() => {
        (list.children[0] as HTMLElement).click();
      });
      expect(onEdit).toHaveBeenCalledWith(expect.objectContaining({ dueAt: '2026-11-21' }));
      view.unmount();

      // When both yesterday and today are open, Recurring stays on today
      const bothOpen = makeTask('vit-both-open', 'Vitamins both open', {
        startDate: '2026-11-20',
        dueAt: '2026-11-20',
        recurrence: { type: 'fixed_interval', intervalValue: 1, intervalUnit: 'days' },
        completionHistory: [new Date(2026, 10, 20, 9, 0).getTime()],
      });
      const onEditBothOpen = vi.fn();
      const bothOpenView = mount(
        <RecurringTasksView
          tasks={[bothOpen]}
          showDetails={false}
          onClose={vi.fn()}
          onComplete={vi.fn()}
          onEdit={onEditBothOpen}
          onDelete={vi.fn()}
        />
      );
      const bothOpenList = bothOpenView.container.querySelector('[data-testid="recurring-tasks-view"]')!;
      expect(bothOpenList.textContent).not.toContain('overdue');
      act(() => {
        (bothOpenList.children[0] as HTMLElement).click();
      });
      expect(onEditBothOpen).toHaveBeenCalledWith(expect.objectContaining({ dueAt: '2026-11-22' }));
      bothOpenView.unmount();
    });
  });

