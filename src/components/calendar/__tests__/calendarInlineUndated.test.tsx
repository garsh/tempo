// @vitest-environment happy-dom
import { mockDbState, notifyMockDbListeners } from '../../__tests__/mockAppDb';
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
      notifyMockDbListeners();
    });

    expect(findGroupHeader(view.container, 'Today')).not.toBeNull();
    expect(view.container.textContent).toContain('No tasks scheduled for today');
    expect(findGroupHeader(view.container, 'Recurring')).toBeNull();
    expect(findGroupHeader(view.container, 'Completed')).not.toBeNull();
    expect(view.container.textContent).toContain('Water plants');

    act(() => {
      mockDbState.tasks = [];
      notifyMockDbListeners();
    });

    expect(findGroupHeader(view.container, 'Today')).not.toBeNull();
    expect(view.container.textContent).toContain('No tasks scheduled for today');

    const todayKey = formatDate(new Date());
    act(() => {
      mockDbState.tasks = [makeTask('d-1', 'Pay rent', { dueAt: todayKey })];
      notifyMockDbListeners();
    });

    expect(findGroupHeader(view.container, 'Today')).not.toBeNull();
    expect(view.container.textContent).toContain('Pay rent');
    expect(view.container.textContent).not.toContain('No tasks scheduled for today');

    act(() => {
      mockDbState.tasks = [
        makeTask('d-1', 'Pay rent', { dueAt: todayKey, completedAt: Date.now() }),
      ];
      notifyMockDbListeners();
    });

    expect(findGroupHeader(view.container, 'Today')).not.toBeNull();
    expect(view.container.textContent).toContain('No tasks scheduled for today');
    expect(findGroupHeader(view.container, 'Completed')).not.toBeNull();
    expect(view.container.textContent).toContain('Pay rent');
  });

  it('keeps Today non-collapsible in pure Calendar view while preserving Custom view collapse state', async () => {
    const todayKey = formatDate(new Date());
    const now = Date.now();
    mockDbState.tasks = [
      makeTask('1', 'Overdue Task', { dueAt: '2026-01-01' }),
      makeTask('2', 'Today Task', { dueAt: todayKey }),
      makeTask('3', 'Completed Task', { dueAt: todayKey, completedAt: now }),
    ];

    const view = mount(<App />);
    mounted.push(view.unmount);
    await act(async () => {
      await Promise.resolve();
    });

    // Collapse Today in Custom view
    const customTodayBtn = findGroupHeader(view.container, 'Today');
    expect(customTodayBtn).not.toBeNull();
    act(() => customTodayBtn!.click());
    expect(customTodayBtn!.getAttribute('aria-expanded')).toBe('false');
    expect(view.container.textContent).not.toContain('Today Task');

    // Switch to pure Calendar view: Today is non-collapsible and its tasks are visible
    act(() => view.container.querySelector<HTMLButtonElement>('button[aria-label="Open menu"]')!.click());
    const calNavBtn = Array.from(
      view.container.querySelectorAll<HTMLButtonElement>('[data-testid="navigation-drawer"] button')
    ).find((b) => b.textContent?.trim() === 'Calendar');
    act(() => calNavBtn!.click());

    expect(findGroupHeader(view.container, 'Today')).toBeNull();
    expect(view.container.textContent).toContain('Today');
    expect(view.container.textContent).toContain('Today Task');
    expect(findGroupHeader(view.container, 'Overdue')).not.toBeNull();
    expect(findGroupHeader(view.container, 'Completed')).not.toBeNull();

    // Switching back to Custom view preserves Today's collapsed state
    act(() => view.container.querySelector<HTMLButtonElement>('button[aria-label="Open menu"]')!.click());
    const customNavBtn = Array.from(
      view.container.querySelectorAll<HTMLButtonElement>('[data-testid="navigation-drawer"] button')
    ).find((b) => b.textContent?.trim() === 'Custom');
    act(() => customNavBtn!.click());

    const restoredCustomTodayBtn = findGroupHeader(view.container, 'Today');
    expect(restoredCustomTodayBtn).not.toBeNull();
    expect(restoredCustomTodayBtn!.getAttribute('aria-expanded')).toBe('false');
    expect(view.container.textContent).not.toContain('Today Task');
  });

  it('shows upcoming approximate and annual tasks on future dates within their range in Custom view', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 10, 10, 12, 0, 0)); // Tue Nov 10, 2026

    const todayDoneMs = new Date(2026, 10, 10, 9, 0, 0).getTime();
    mockDbState.tasks = [
      // Completed today; next window is Nov 15 .. Nov 18
      makeTask('approx-next', 'Descale espresso', {
        recurrence: {
          type: 'after_completion',
          intervalValue: 5,
          maxIntervalValue: 8,
          intervalUnit: 'days',
        },
        completionHistory: [todayDoneMs],
      }),
      // Annual window Nov 12 .. Nov 25 (created today so 2025 cycle is not overdue)
      makeTask('annual-next', 'Check weather stripping', {
        recurrence: {
          type: 'annual_window',
          intervalValue: 1,
          intervalUnit: 'years',
          annualWindows: [{ startMonth: 11, startDay: 12, endMonth: 11, endDay: 25 }],
        },
        createdAt: todayDoneMs,
      }),
      // Snoozed into middle of its window (window Nov 12 .. Nov 20, snoozed until Nov 16)
      makeTask('approx-snoozed-in', 'Wash dog bed', {
        recurrence: {
          type: 'after_completion',
          intervalValue: 10,
          maxIntervalValue: 18,
          intervalUnit: 'days',
        },
        completionHistory: [new Date(2026, 10, 2, 9, 0, 0).getTime()],
        snoozedUntil: '2026-11-16',
      }),
      // Snoozed past entire window (window Nov 12 .. Nov 18, snoozed until Nov 20)
      makeTask('approx-snoozed-past', 'Vacuum vents', {
        recurrence: {
          type: 'after_completion',
          intervalValue: 10,
          maxIntervalValue: 16,
          intervalUnit: 'days',
        },
        completionHistory: [new Date(2026, 10, 2, 9, 0, 0).getTime()],
        snoozedUntil: '2026-11-20',
      }),
    ];

    const view = mount(<App />);
    mounted.push(view.unmount);
    await act(async () => {
      await Promise.resolve();
    });

    const clickDate = (dateStr: string) => {
      const btn = view.container.querySelector<HTMLButtonElement>(`button[data-date="${dateStr}"]`);
      expect(btn).not.toBeNull();
      act(() => btn!.click());
    };

    // Past date hides upcoming window tasks
    clickDate('2026-11-09');
    expect(view.container.querySelector('[data-testid="tasks-day-recurring"]')).toBeNull();

    // Future date outside all ranges (Nov 11) hides them
    clickDate('2026-11-11');
    expect(view.container.querySelector('[data-testid="tasks-day-recurring"]')).toBeNull();

    // Nov 14: inside annual window only; snoozed-in starts Nov 16; snoozed-past hidden
    clickDate('2026-11-14');
    let rec = view.container.querySelector('[data-testid="tasks-day-recurring"]');
    expect(rec?.textContent).toContain('Check weather stripping');
    expect(rec?.textContent).toContain('Due Nov 12 – Nov 25');
    expect(rec?.textContent).not.toContain('Descale espresso');
    expect(rec?.textContent).not.toContain('Wash dog bed');
    expect(rec?.textContent).not.toContain('Vacuum vents');

    // Nov 16: shows Descale espresso (unchecked despite done today!), Check weather stripping, and Wash dog bed
    clickDate('2026-11-16');
    rec = view.container.querySelector('[data-testid="tasks-day-recurring"]');
    expect(rec?.textContent).toContain('Descale espresso');
    expect(rec?.textContent).toContain('Due Nov 15 – Nov 18');
    expect(rec?.textContent).toContain('Check weather stripping');
    expect(rec?.textContent).toContain('Wash dog bed');
    expect(rec?.textContent).toContain('Due Nov 16 – Nov 20');
    expect(rec?.textContent).not.toContain('Vacuum vents');

    const espressoCheckbox = rec?.querySelector<HTMLButtonElement>(
      'button[role="checkbox"][aria-label*="Descale espresso"]'
    );
    expect(espressoCheckbox?.getAttribute('aria-checked')).toBe('false');

    // Radial progress rings reflect the selected future date's position within each range
    const getRing = (titleSubstring: string) => {
      const card = Array.from(rec?.querySelectorAll<HTMLElement>('[data-testid="task-card"]') ?? []).find(
        (el) => el.textContent?.includes(titleSubstring)
      );
      return card?.querySelector('[data-testid="radial-progress-ring"]');
    };
    // Descale espresso: window Nov 15–18, selected Nov 16 -> 1/3 = 0.33, in_window
    expect(getRing('Descale espresso')?.getAttribute('data-stage')).toBe('in_window');
    expect(getRing('Descale espresso')?.getAttribute('data-fill')).toBe('0.33');
    // Check weather stripping: window Nov 12–25, selected Nov 16 -> 4/13 = 0.31, in_window
    expect(getRing('Check weather stripping')?.getAttribute('data-stage')).toBe('in_window');
    expect(getRing('Check weather stripping')?.getAttribute('data-fill')).toBe('0.31');
    // Wash dog bed: natural window Nov 12–20 (snoozed until Nov 16), selected Nov 16 -> 4/8 = 0.50, in_window
    expect(getRing('Wash dog bed')?.getAttribute('data-stage')).toBe('in_window');
    expect(getRing('Wash dog bed')?.getAttribute('data-fill')).toBe('0.50');

    // Nov 18 (last day of Descale espresso's Nov 15–18 window) -> full amber ring
    clickDate('2026-11-18');
    rec = view.container.querySelector('[data-testid="tasks-day-recurring"]');
    expect(getRing('Descale espresso')?.getAttribute('data-stage')).toBe('at_or_past_max');
    expect(getRing('Descale espresso')?.getAttribute('data-fill')).toBe('1.00');
    // Check weather stripping advances to 6/13 = 0.46
    expect(getRing('Check weather stripping')?.getAttribute('data-fill')).toBe('0.46');

    // Toggling Recurring OFF hides them on future dates
    act(() => view.container.querySelector<HTMLButtonElement>('button[aria-label="More options"]')!.click());
    act(() => findMenuItem(view.container, 'Recurring')!.click());
    act(() => view.container.querySelector<HTMLElement>('[data-testid="overflow-menu-layer"]')?.click());
    expect(view.container.querySelector('[data-testid="tasks-day-recurring"]')).toBeNull();

    // Turn Recurring back ON and switch to pure Calendar view -> hidden
    act(() => view.container.querySelector<HTMLButtonElement>('button[aria-label="More options"]')!.click());
    act(() => findMenuItem(view.container, 'Recurring')!.click());
    act(() => view.container.querySelector<HTMLElement>('[data-testid="overflow-menu-layer"]')?.click());
    expect(view.container.querySelector('[data-testid="tasks-day-recurring"]')).not.toBeNull();

    act(() => view.container.querySelector<HTMLButtonElement>('button[aria-label="Open menu"]')!.click());
    const calNavBtn = Array.from(
      view.container.querySelectorAll<HTMLButtonElement>('[data-testid="navigation-drawer"] button')
    ).find((b) => b.textContent?.trim() === 'Calendar');
    act(() => calNavBtn!.click());
    expect(view.container.querySelector('[data-testid="tasks-day-recurring"]')).toBeNull();
  });
});
