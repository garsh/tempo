// @vitest-environment happy-dom
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PREFS_STORAGE_KEY, resetPrefsCache } from '../../../prefs/prefs';
import {
  CALENDAR_COLLAPSED_SECTIONS_STORAGE_KEY,
  CALENDAR_COMPLETED_COLLAPSED_STORAGE_KEY,
} from '../calendarStorage';
import { resetBottomBannerCoordinator } from '../../../domain/bottomBannerCoordinator';
import { formatDate } from '../../../domain/dateUtils';
import {
  MEDIA_COMPACT_LANDSCAPE,
  MEDIA_DESKTOP,
  MEDIA_SPLIT,
  MEDIA_THREE_PANE,
  MEDIA_WIDE_DESKTOP,
} from '../../../hooks/useLayoutMode';
import type { RecurrenceRule, Task } from '../../../types/task';
import { App } from '../../../App';

const mockDbState = vi.hoisted(() => ({
  tasks: [] as Task[],
  listeners: new Set<() => void>(),
}));

function notifyDbListeners() {
  for (const fn of mockDbState.listeners) fn();
}

vi.mock('../../../db/schema', () => ({
  db: {
    tasks: {
      toArray: vi.fn(async () => [...mockDbState.tasks]),
      get: vi.fn(async (id: string) => mockDbState.tasks.find((t) => t.id === id)),
      put: vi.fn(async (task: Task) => {
        const idx = mockDbState.tasks.findIndex((t) => t.id === task.id);
        if (idx >= 0) mockDbState.tasks[idx] = task;
        else mockDbState.tasks.push(task);
        notifyDbListeners();
      }),
    },
  },
  initDatabase: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../../../db/taskSave', () => ({
  saveTask: vi.fn(async () => undefined),
  setTaskEndOnDate: vi.fn(async () => undefined),
  softDeleteTask: vi.fn(async () => undefined),
  stopRecurringTask: vi.fn(async () => null),
}));
vi.mock('../../../db/taskReorder', () => ({
  reorderTasks: vi.fn(async () => undefined),
}));
vi.mock('../../../db/taskCompletion', () => ({
  completeTask: vi.fn(async () => null),
  uncompleteTask: vi.fn(async () => null),
  undoCompleteSoonTask: vi.fn(async () => null),
  logTaskCompletion: vi.fn(async () => undefined),
  removeTaskCompletion: vi.fn(async () => undefined),
  skipTaskOccurrence: vi.fn(async () => null),
  unskipTaskOccurrence: vi.fn(async () => null),
  updateTaskCompletionDate: vi.fn(async () => null),
}));
vi.mock('../../../db/taskMoveRecurring', () => ({
  moveRecurringOccurrenceOnly: vi.fn(async () => null),
  moveRecurringSeries: vi.fn(async () => null),
}));
vi.mock('../../../db/taskSnapshot', () => ({
  restoreTaskSnapshot: vi.fn(async () => undefined),
  restoreTaskSnapshots: vi.fn(async () => undefined),
}));
vi.mock('../../../db/maintenance', () => ({
  clearAllData: vi.fn(async () => 0),
  getClearAllDataPreview: vi.fn(async () => ({
    openTasks: 0,
    completedTasks: 0,
    activeTasks: 0,
  })),
  clearSampleTasks: vi.fn(async () => 0),
  loadSampleTasks: vi.fn(async () => 0),
}));
vi.mock('../../../db/sampleData', () => ({
  isSampleId: vi.fn(() => false),
}));

vi.mock('dexie-react-hooks', async () => {
  const React = await import('react');
  return {
    useLiveQuery: () => {
      const [tasks, setTasks] = React.useState<Task[]>(() => [...mockDbState.tasks]);
      React.useEffect(() => {
        const update = () => setTasks([...mockDbState.tasks]);
        mockDbState.listeners.add(update);
        update();
        return () => {
          mockDbState.listeners.delete(update);
        };
      }, []);
      return tasks;
    },
  };
});

vi.mock('../../../hooks/useAutoSync', () => ({
  useAutoSync: () => ({
    status: { phase: 'idle', lastSyncedAt: null, lastError: null, account: null },
    syncNow: vi.fn(),
    scheduleSync: vi.fn(),
    refreshStatus: vi.fn(),
  }),
}));

vi.mock('../../../pwa/shareText', () => ({
  takeSharedText: vi.fn().mockResolvedValue(''),
}));

vi.mock('../../InstallPrompt', () => ({
  InstallPrompt: () => null,
}));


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

function stubMatchMedia(predicate: (query: string) => boolean) {
  return vi.spyOn(window, 'matchMedia').mockImplementation(
    (query: string) =>
      ({
        matches: predicate(query),
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }) as unknown as MediaQueryList
  );
}

function findMenuItem(container: HTMLElement, text: string): HTMLButtonElement | null {
  return (
    Array.from(
      container.querySelectorAll<HTMLButtonElement>('button[role="menuitem"], button[role="menuitemcheckbox"]')
    ).find((btn) => btn.textContent?.includes(text)) ?? null
  );
}

function findGroupHeader(container: HTMLElement, label: string): HTMLButtonElement | null {
  return (
    Array.from(container.querySelectorAll<HTMLButtonElement>('button[aria-expanded]')).find((btn) =>
      btn.textContent?.startsWith(label)
    ) ?? null
  );
}

const WINDOW_RECURRENCE: RecurrenceRule = {
  type: 'after_completion',
  intervalValue: 2,
  maxIntervalValue: 3,
  intervalUnit: 'weeks',
};

describe('Tasks and Calendar visibility toggles & inline sections', () => {
  const mounted: Array<() => void> = [];

  beforeEach(() => {
    localStorage.clear();
    resetPrefsCache();
    resetBottomBannerCoordinator();
    mockDbState.tasks = [];
    mockDbState.listeners.clear();
    stubMatchMedia(() => false);
  });

  afterEach(() => {
    while (mounted.length > 0) {
      mounted.pop()!();
    }
    vi.useRealTimers();
    vi.restoreAllMocks();
    localStorage.clear();
    resetPrefsCache();
    resetBottomBannerCoordinator();
    document.body.replaceChildren();
  });

  it('defaults to showing both Dated and Undated inline on mobile portrait', async () => {
    const todayKey = formatDate(new Date());
    mockDbState.tasks = [
      makeTask('1', 'Today Task', { dueAt: todayKey }),
      makeTask('2', 'Undated One-Time Task'),
      makeTask('3', 'Periodic Task', { recurrence: WINDOW_RECURRENCE }),
    ];

    const view = mount(<App />);
    mounted.push(view.unmount);
    await act(async () => {
      await Promise.resolve();
    });

    expect(view.container.querySelector('[data-testid="calendar-inline-undated"]')).not.toBeNull();
    expect(view.container.textContent).toContain('Today Task');
    expect(view.container.textContent).toContain('Undated One-Time Task');
    expect(view.container.textContent).toContain('Periodic Task');
  });

  it('toggles "Soon" via OverflowMenu on Tasks without hiding Calendar and persists across remount', async () => {
    const todayKey = formatDate(new Date());
    mockDbState.tasks = [
      makeTask('1', 'Today Task', { dueAt: todayKey }),
      makeTask('2', 'Undated One-Time Task'),
      makeTask('3', 'Periodic Task', { recurrence: WINDOW_RECURRENCE }),
    ];

    const view = mount(<App />);
    mounted.push(view.unmount);
    await act(async () => {
      await Promise.resolve();
    });

    const overflowMenuButton = view.container.querySelector<HTMLButtonElement>('button[aria-label="More options"]');
    expect(overflowMenuButton).not.toBeNull();
    act(() => overflowMenuButton!.click());

    expect(findMenuItem(view.container, 'Calendar')?.getAttribute('aria-checked')).toBe('true');
    expect(findMenuItem(view.container, 'Recurring')?.getAttribute('aria-checked')).toBe('true');
    const soonOption = findMenuItem(view.container, 'Soon');
    expect(soonOption?.getAttribute('aria-checked')).toBe('true');
    expect(soonOption?.disabled).toBe(false);

    // Uncheck Soon -> Tasks keeps Dated & Recurring tasks, hides inline Soon tasks
    act(() => soonOption!.click());

    const savedPrefs = JSON.parse(localStorage.getItem(PREFS_STORAGE_KEY) ?? '{}');
    expect(savedPrefs.showUndated).toBe(false);
    expect(view.container.querySelector('[data-testid="calendar-inline-undated"]')).toBeNull();
    expect(view.container.textContent).toContain('Today Task');
    expect(view.container.textContent).not.toContain('Undated One-Time Task');
    expect(view.container.textContent).toContain('Periodic Task');
    expect(findMenuItem(view.container, 'Completed')).not.toBeNull();
    expect(findMenuItem(view.container, 'Overdue')).not.toBeNull();

    view.unmount();
    resetPrefsCache();

    const view2 = mount(<App />);
    mounted.push(view2.unmount);
    await act(async () => {
      await Promise.resolve();
    });

    expect(view2.container.querySelector('[data-testid="calendar-inline-undated"]')).toBeNull();
    expect(view2.container.textContent).toContain('Today Task');
    expect(view2.container.textContent).not.toContain('Undated One-Time Task');

    const overflowMenuButton2 = view2.container.querySelector<HTMLButtonElement>('button[aria-label="More options"]');
    expect(overflowMenuButton2).not.toBeNull();
    act(() => overflowMenuButton2!.click());

    const soonOption2 = findMenuItem(view2.container, 'Soon');
    expect(soonOption2?.getAttribute('aria-checked')).toBe('false');
    act(() => soonOption2!.click());

    expect(view2.container.querySelector('[data-testid="calendar-inline-undated"]')).not.toBeNull();
    expect(view2.container.textContent).toContain('Undated One-Time Task');
    expect(JSON.parse(localStorage.getItem(PREFS_STORAGE_KEY) ?? '{}').showUndated).toBe(true);
  });

  it('renders Choice 1 DOM order in Tasks: Overdue -> Today -> Recurring -> Soon -> Completed', async () => {
    const todayKey = formatDate(new Date());
    const now = Date.now();
    mockDbState.tasks = [
      makeTask('1', 'Overdue Task', { dueAt: '2023-01-01' }),
      makeTask('2', 'Today Task', { dueAt: todayKey }),
      makeTask('3', 'Recurring Task', { recurrence: WINDOW_RECURRENCE }),
      makeTask('4', 'One-Time Task'),
      makeTask('5', 'Completed Task', {
        dueAt: todayKey,
        completedAt: now,
        completionHistory: [now],
      }),
    ];

    const view = mount(<App />);
    mounted.push(view.unmount);
    await act(async () => {
      await Promise.resolve();
    });

    const containerText = view.container.textContent ?? '';
    expect(containerText).toContain('Overdue Task');
    expect(containerText).toContain('Today Task');
    expect(containerText).toContain('Recurring Task');
    expect(containerText).toContain('One-Time Task');
    expect(containerText).toContain('Completed Task');
    expect(containerText.indexOf('Overdue Task')).toBeLessThan(containerText.indexOf('Today Task'));
    expect(containerText.indexOf('Today Task')).toBeLessThan(containerText.indexOf('Recurring Task'));
    expect(containerText.indexOf('Recurring Task')).toBeLessThan(containerText.indexOf('One-Time Task'));
    expect(containerText.indexOf('One-Time Task')).toBeLessThan(containerText.indexOf('Completed Task'));
  });

  it('collapses each Tasks section, persists across remount, and keeps Soon view independent', async () => {
    const todayKey = formatDate(new Date());
    const now = Date.now();
    mockDbState.tasks = [
      makeTask('1', 'Overdue Task', { dueAt: '2023-01-01' }),
      makeTask('2', 'Today Task', { dueAt: todayKey }),
      makeTask('3', 'Periodic Task', { recurrence: WINDOW_RECURRENCE }),
      makeTask('4', 'Undated One-Time Task'),
      makeTask('5', 'Completed Task', {
        dueAt: todayKey,
        completedAt: now,
        completionHistory: [now],
      }),
    ];

    const view = mount(<App />);
    mounted.push(view.unmount);
    await act(async () => {
      await Promise.resolve();
    });

    const sections: Array<[string, string]> = [
      ['Overdue', 'Overdue Task'],
      ['Today', 'Today Task'],
      ['Recurring', 'Periodic Task'],
      ['Soon', 'Undated One-Time Task'],
      ['Completed', 'Completed Task'],
    ];

    for (const [headerLabel, taskTitle] of sections) {
      const btn = findGroupHeader(view.container, headerLabel);
      expect(btn).not.toBeNull();
      expect(btn!.getAttribute('aria-expanded')).toBe('true');
      expect(btn!.querySelector('[data-testid="task-group-count"]')).toBeNull();
      act(() => btn!.click());
      expect(btn!.getAttribute('aria-expanded')).toBe('false');
      expect(btn!.querySelector('[data-testid="task-group-count"]')?.textContent).toBe('1');
      expect(view.container.textContent).not.toContain(taskTitle);
    }

    expect(JSON.parse(localStorage.getItem(CALENDAR_COLLAPSED_SECTIONS_STORAGE_KEY) ?? '{}')).toEqual({
      'cal-overdue': true,
      'cal-day': true,
      'cal-undated-periodic': true,
      'cal-undated-onetime': true,
    });
    expect(localStorage.getItem(CALENDAR_COMPLETED_COLLAPSED_STORAGE_KEY)).toBe('true');

    // Switching to pure Soon view renders only undated one-time tasks (no Periodic Task, no One-Time header)
    act(() => view.container.querySelector<HTMLButtonElement>('button[aria-label="Open menu"]')!.click());
    const soonNavBtn = Array.from(
      view.container.querySelectorAll<HTMLButtonElement>('[data-testid="navigation-drawer"] button')
    ).find((b) => b.textContent?.trim() === 'Soon');
    expect(soonNavBtn).toBeTruthy();
    act(() => soonNavBtn!.click());

    expect(view.container.querySelector('[data-testid="soon-view"]')).not.toBeNull();
    expect(view.container.textContent).not.toContain('Periodic Task');
    expect(view.container.querySelector('section[aria-label="One-Time"]')).toBeNull();
    expect(findGroupHeader(view.container, 'One-Time')).toBeNull();
    expect(view.container.textContent).toContain('Undated One-Time Task');

    act(() => view.container.querySelector<HTMLButtonElement>('button[aria-label="Open menu"]')!.click());
    const tasksNavBtn = Array.from(
      view.container.querySelectorAll<HTMLButtonElement>('[data-testid="navigation-drawer"] button')
    ).find((b) => b.textContent?.trim() === 'Custom');
    act(() => tasksNavBtn!.click());

    view.unmount();

    const view2 = mount(<App />);
    mounted.push(view2.unmount);
    await act(async () => {
      await Promise.resolve();
    });

    for (const [headerLabel, taskTitle] of sections) {
      const btn = findGroupHeader(view2.container, headerLabel);
      expect(btn).not.toBeNull();
      expect(btn!.getAttribute('aria-expanded')).toBe('false');
      expect(view2.container.textContent).not.toContain(taskTitle);
    }
  });

  it('shows collapsible Today heading without count and undated tasks when selected day is empty', async () => {
    mockDbState.tasks = [
      makeTask('1', 'Undated One-Time Task'),
      makeTask('2', 'Periodic Task', { recurrence: WINDOW_RECURRENCE }),
    ];

    const view = mount(<App />);
    mounted.push(view.unmount);
    await act(async () => {
      await Promise.resolve();
    });

    const todayBtn = findGroupHeader(view.container, 'Today');
    expect(todayBtn).not.toBeNull();
    expect(todayBtn!.textContent).toBe('Today');
    expect(todayBtn!.getAttribute('aria-expanded')).toBe('true');

    const recurringBtn = findGroupHeader(view.container, 'Recurring');
    expect(recurringBtn?.textContent).toBe('Recurring');
    const soonBtn = findGroupHeader(view.container, 'Soon');
    expect(soonBtn?.textContent).toBe('Soon');
    expect(findGroupHeader(view.container, 'One-Time')).toBeNull();

    const emptyMsg = Array.from(view.container.querySelectorAll('p')).find((p) =>
      p.textContent?.includes('No tasks scheduled for today')
    );
    expect(emptyMsg).not.toBeUndefined();
    const checkboxSpacer = emptyMsg?.querySelector('span[aria-hidden="true"]');
    expect(checkboxSpacer?.className).toContain('w-[21px]');
    expect(view.container.querySelector('[data-testid="calendar-inline-undated"]')).not.toBeNull();
    expect(view.container.textContent).toContain('Undated One-Time Task');
    expect(view.container.textContent).toContain('Periodic Task');

    act(() => todayBtn!.click());
    expect(todayBtn!.getAttribute('aria-expanded')).toBe('false');
    expect(view.container.textContent).not.toContain('No tasks scheduled for today');
    expect(JSON.parse(localStorage.getItem(CALENDAR_COLLAPSED_SECTIONS_STORAGE_KEY) ?? '{}')).toEqual({
      'cal-day': true,
    });
  });

  it('supports Dated and Undated across all non-wide tiers and toggles 3rd pane on wide-desktop', async () => {
    const todayKey = formatDate(new Date());
    mockDbState.tasks = [
      makeTask('1', 'Today Task', { dueAt: todayKey }),
      makeTask('2', 'Undated One-Time Task'),
      makeTask('3', 'Periodic Task', { recurrence: WINDOW_RECURRENCE }),
    ];

    const nonWideTiers: Array<[string, (q: string) => boolean]> = [
      ['compact-landscape', (q) => q === MEDIA_SPLIT || q === MEDIA_COMPACT_LANDSCAPE],
      ['medium-split', (q) => q === MEDIA_SPLIT],
      ['desktop', (q) => q === MEDIA_SPLIT || q === MEDIA_DESKTOP],
      ['wide-desktop-1280', (q) => q === MEDIA_SPLIT || q === MEDIA_DESKTOP || q === MEDIA_WIDE_DESKTOP],
    ];

    for (const [, predicate] of nonWideTiers) {
      vi.restoreAllMocks();
      stubMatchMedia(predicate);

      const view = mount(<App />);
      mounted.push(view.unmount);
      await act(async () => {
        await Promise.resolve();
      });

      expect(view.container.querySelector('[data-testid="calendar-inline-undated"]')).not.toBeNull();
      expect(view.container.textContent).toContain('Undated One-Time Task');
      expect(view.container.textContent).toContain('Periodic Task');

      const moreBtn = view.container.querySelector<HTMLButtonElement>('button[aria-label="More options"]');
      expect(moreBtn).not.toBeNull();
      act(() => moreBtn!.click());
      expect(findMenuItem(view.container, 'Soon')?.getAttribute('aria-checked')).toBe('true');

      view.unmount();
    }

    vi.restoreAllMocks();
    stubMatchMedia(
      (q) =>
        q === MEDIA_SPLIT ||
        q === MEDIA_DESKTOP ||
        q === MEDIA_WIDE_DESKTOP ||
        q === MEDIA_THREE_PANE
    );

    const wideView = mount(<App />);
    mounted.push(wideView.unmount);
    await act(async () => {
      await Promise.resolve();
    });

    const selectedDayPane = wideView.container.querySelector('section[aria-label="Selected day tasks"]');
    expect(selectedDayPane).not.toBeNull();
    expect(selectedDayPane!.querySelector('[data-testid="calendar-inline-undated"]')).toBeNull();
    expect(wideView.container.querySelector('section[aria-label="Soon tasks"]')).not.toBeNull();

    const moreBtn = wideView.container.querySelector<HTMLButtonElement>('button[aria-label="More options"]');
    expect(moreBtn).not.toBeNull();
    act(() => moreBtn!.click());
    const wideSoonToggle = findMenuItem(wideView.container, 'Soon');
    expect(wideSoonToggle?.getAttribute('aria-checked')).toBe('true');

    // Toggling Soon off on wide-desktop hides the 3rd pane -> 2-pane calendar
    act(() => wideSoonToggle!.click());
    expect(wideView.container.querySelector('[data-testid="calendar-three-pane"]')).toBeNull();
    expect(wideView.container.querySelector('[data-testid="calendar-split-pane"]')).not.toBeNull();
    expect(wideView.container.textContent).not.toContain('Undated One-Time Task');

    // Re-enable Soon -> 3-pane Tasks returns; switching to Soon nav shows standalone pure SoonView
    act(() => findMenuItem(wideView.container, 'Soon')!.click());
    expect(wideView.container.querySelector('[data-testid="calendar-three-pane"]')).not.toBeNull();
    const soonNavBtn = Array.from(
      wideView.container.querySelectorAll<HTMLButtonElement>('[data-testid="desktop-sidebar"] button')
    ).find((b) => b.textContent?.includes('Soon'));
    expect(soonNavBtn).toBeTruthy();
    act(() => soonNavBtn!.click());
    expect(wideView.container.querySelector('[data-testid="soon-view"]')).not.toBeNull();
    expect(wideView.container.textContent).not.toContain('Today Task');
    expect(wideView.container.textContent).not.toContain('Periodic Task');
    expect(wideView.container.textContent).toContain('Undated One-Time Task');
  });

  it('keeps pure Calendar dated-only and supports toggling Calendar OFF in Tasks with Overdue + Today Completed', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 10, 18, 12, 0));
    const todayKey = formatDate(new Date());
    const now = Date.now();
    mockDbState.tasks = [
      makeTask('1', 'Dated Overdue Task', { dueAt: '2026-11-16' }),
      makeTask('2', 'Today Task', { dueAt: todayKey }),
      makeTask('3', 'Overdue Approx Task', {
        recurrence: {
          type: 'after_completion',
          intervalValue: 2,
          maxIntervalValue: 4,
          intervalUnit: 'days',
        },
        completionHistory: [new Date(2026, 10, 10, 10, 0).getTime()],
      }),
      makeTask('4', 'Open Approx Task', { recurrence: WINDOW_RECURRENCE }),
      makeTask('5', 'Undated One-Time Task'),
      makeTask('6', 'Done Earlier Today', {
        dueAt: todayKey,
        completedAt: now,
        completionHistory: [now],
      }),
    ];

    const view = mount(<App />);
    mounted.push(view.unmount);
    await act(async () => {
      await Promise.resolve();
    });

    // In Tasks view on Today: overdue approx appears under Overdue (not duplicated in Recurring), open approx under Recurring
    const overdueSection = view.container.querySelector('[data-testid="tasks-day-recurring"]');
    expect(overdueSection?.textContent).toContain('Open Approx Task');
    expect(overdueSection?.textContent).not.toContain('Overdue Approx Task');
    expect(view.container.textContent).toContain('Overdue Approx Task');

    // Selecting tomorrow hides Overdue and Recurring in Tasks view while keeping Soon
    const tomorrowBtn = view.container.querySelector<HTMLButtonElement>('button[data-date="2026-11-19"]');
    expect(tomorrowBtn).not.toBeNull();
    act(() => tomorrowBtn!.click());
    expect(view.container.querySelector('[data-testid="tasks-day-recurring"]')).toBeNull();
    expect(view.container.textContent).not.toContain('Open Approx Task');
    expect(view.container.textContent).toContain('Undated One-Time Task');

    // Return to Today, then toggle Calendar OFF in Tasks -> CustomOffCalendarView shows Overdue (dated + approx), Recurring, Soon, Completed
    const todayBtn = view.container.querySelector<HTMLButtonElement>('button[data-date="2026-11-18"]');
    act(() => todayBtn!.click());
    const moreBtn = view.container.querySelector<HTMLButtonElement>('button[aria-label="More options"]');
    act(() => moreBtn!.click());
    act(() => findMenuItem(view.container, 'Calendar')!.click());
    act(() => view.container.querySelector<HTMLElement>('[data-testid="overflow-menu-layer"]')?.click());

    expect(view.container.querySelector('[data-testid="tasks-off-calendar-view"]')).not.toBeNull();
    expect(view.container.querySelector('h1')?.textContent).toBe('Custom');
    expect(view.container.textContent).toContain('Dated Overdue Task');
    expect(view.container.textContent).toContain('Overdue Approx Task');
    expect(view.container.textContent).toContain('Open Approx Task');
    expect(view.container.textContent).toContain('Undated One-Time Task');
    expect(view.container.textContent).toContain('Done Earlier Today');
    expect(view.container.textContent).not.toContain('Today Task');

    // Switch to pure Calendar -> shows only dated items (no Open Approx, Overdue Approx, or Undated One-Time)
    act(() => view.container.querySelector<HTMLButtonElement>('button[aria-label="Open menu"]')!.click());
    const calNavBtn = Array.from(
      view.container.querySelectorAll<HTMLButtonElement>('[data-testid="navigation-drawer"] button')
    ).find((b) => b.textContent?.trim() === 'Calendar');
    act(() => calNavBtn!.click());

    expect(view.container.textContent).toContain('Dated Overdue Task');
    expect(view.container.textContent).toContain('Today Task');
    expect(view.container.textContent).toContain('Done Earlier Today');
    expect(view.container.textContent).not.toContain('Overdue Approx Task');
    expect(view.container.textContent).not.toContain('Open Approx Task');
    expect(view.container.textContent).not.toContain('Undated One-Time Task');

    // Pure Calendar overflow menu only has Details, Completed, Overdue (no Calendar, Recurring, or Soon toggles)
    act(() => view.container.querySelector<HTMLButtonElement>('button[aria-label="More options"]')!.click());
    expect(findMenuItem(view.container, 'Calendar')).toBeNull();
    expect(findMenuItem(view.container, 'Recurring')).toBeNull();
    expect(findMenuItem(view.container, 'Soon')).toBeNull();
    expect(findMenuItem(view.container, 'Overdue')).not.toBeNull();
    expect(findMenuItem(view.container, 'Completed')).not.toBeNull();
  });

  it('keeps Today section and "No tasks scheduled for today" visible after completing the only recurring task or when Today has no uncompleted tasks', async () => {
    mockDbState.tasks = [makeTask('r-1', 'Water plants', { recurrence: WINDOW_RECURRENCE })];

    const view = mount(<App />);
    mounted.push(view.unmount);
    await act(async () => {
      await Promise.resolve();
    });

    expect(findGroupHeader(view.container, 'Today')).not.toBeNull();
    expect(view.container.textContent).toContain('No tasks scheduled for today');
    expect(findGroupHeader(view.container, 'Recurring')).not.toBeNull();
    expect(view.container.textContent).toContain('Water plants');

    act(() => {
      mockDbState.tasks = [
        makeTask('r-1', 'Water plants', {
          recurrence: WINDOW_RECURRENCE,
          completionHistory: [Date.now()],
        }),
      ];
      notifyDbListeners();
    });

    expect(findGroupHeader(view.container, 'Today')).not.toBeNull();
    expect(view.container.textContent).toContain('No tasks scheduled for today');
    expect(findGroupHeader(view.container, 'Recurring')).toBeNull();
    expect(findGroupHeader(view.container, 'Completed')).not.toBeNull();
    expect(view.container.textContent).toContain('Water plants');

    act(() => {
      mockDbState.tasks = [];
      notifyDbListeners();
    });

    expect(findGroupHeader(view.container, 'Today')).not.toBeNull();
    expect(view.container.textContent).toContain('No tasks scheduled for today');

    const todayKey = formatDate(new Date());
    act(() => {
      mockDbState.tasks = [makeTask('d-1', 'Pay rent', { dueAt: todayKey })];
      notifyDbListeners();
    });

    expect(findGroupHeader(view.container, 'Today')).not.toBeNull();
    expect(view.container.textContent).toContain('Pay rent');
    expect(view.container.textContent).not.toContain('No tasks scheduled for today');

    act(() => {
      mockDbState.tasks = [
        makeTask('d-1', 'Pay rent', { dueAt: todayKey, completedAt: Date.now() }),
      ];
      notifyDbListeners();
    });

    expect(findGroupHeader(view.container, 'Today')).not.toBeNull();
    expect(view.container.textContent).toContain('No tasks scheduled for today');
    expect(findGroupHeader(view.container, 'Completed')).not.toBeNull();
    expect(view.container.textContent).toContain('Pay rent');
  });
});
