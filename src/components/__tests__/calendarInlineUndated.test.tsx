// @vitest-environment happy-dom
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PREFS_STORAGE_KEY, resetPrefsCache } from '../../prefs/prefs';
import {
  CALENDAR_COLLAPSED_SECTIONS_STORAGE_KEY,
  CALENDAR_COMPLETED_COLLAPSED_STORAGE_KEY,
} from '../../domain/calendarUi';
import { resetBottomBannerCoordinator } from '../../domain/bottomBannerCoordinator';
import { formatDate } from '../../domain/recurrence';
import {
  MEDIA_COMPACT_LANDSCAPE,
  MEDIA_DESKTOP,
  MEDIA_SPLIT,
  MEDIA_WIDE_DESKTOP,
} from '../../hooks/useLayoutMode';
import type { RecurrenceRule, Task } from '../../types/task';
import { App } from '../../App';

const mockDbState = vi.hoisted(() => ({
  tasks: [] as Task[],
  listeners: new Set<() => void>(),
}));

function notifyDbListeners() {
  for (const fn of mockDbState.listeners) fn();
}

vi.mock('../../db/db', () => ({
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
  saveTask: vi.fn(async () => undefined),
  reorderTasks: vi.fn(async () => undefined),
  completeTask: vi.fn(async () => null),
  uncompleteTask: vi.fn(async () => null),
  undoCompleteUndatedTask: vi.fn(async () => null),
  logTaskCompletion: vi.fn(async () => undefined),
  removeTaskCompletion: vi.fn(async () => undefined),
  moveRecurringOccurrenceOnly: vi.fn(async () => null),
  moveRecurringSeries: vi.fn(async () => null),
  restoreTaskSnapshot: vi.fn(async () => undefined),
  setTaskEndOnDate: vi.fn(async () => undefined),
  skipTaskOccurrence: vi.fn(async () => null),
  softDeleteTask: vi.fn(async () => undefined),
  stopRecurringTask: vi.fn(async () => null),
  clearAllData: vi.fn(async () => 0),
  getClearAllDataPreview: vi.fn(async () => ({
    openTasks: 0,
    completedTasks: 0,
    activeTasks: 0,
  })),
  clearSampleTasks: vi.fn(async () => 0),
  isSampleId: vi.fn(() => false),
  loadSampleTasks: vi.fn(async () => 0),
  repairAndDeduplicateDatabase: vi.fn(async () => ({
    deduplicatedTasks: 0,
    purgedTombstones: 0,
  })),
  findImportedCompletedTaskIds: vi.fn(() => []),
  getStorageCleanupPreview: vi.fn(async () => ({
    importedCompletedTasks: 0,
    tombstonedTasks: 0,
    activeRemainingTasks: 0,
  })),
  cleanupImportedAndTombstones: vi.fn(async () => ({
    removedImportedCompleted: 0,
    purgedTasks: 0,
    needsSync: false,
  })),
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

vi.mock('../../hooks/useAutoSync', () => ({
  useAutoSync: () => ({
    status: { phase: 'idle', lastSyncedAt: null, lastError: null, autoSyncEnabled: false, account: null },
    syncNow: vi.fn(),
    scheduleSync: vi.fn(),
    refreshStatus: vi.fn(),
  }),
}));

vi.mock('../../pwa/shareText', () => ({
  takeSharedText: vi.fn().mockResolvedValue(''),
  shareTextFromParts: vi.fn().mockReturnValue(''),
}));

vi.mock('../InstallPrompt', () => ({
  InstallPrompt: () => null,
}));

vi.mock('../PwaUpdatePrompt', () => ({
  triggerAppUpdate: vi.fn(),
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

describe('inline undated tasks in non-wide Calendar views', () => {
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

  it('toggles "Undated" and "Dated" via OverflowMenu, enforces at-least-one guard, and persists across remount', async () => {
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

    const datedOption = findMenuItem(view.container, 'Dated');
    const undatedOption = findMenuItem(view.container, 'Undated');
    expect(datedOption?.getAttribute('aria-checked')).toBe('true');
    expect(undatedOption?.getAttribute('aria-checked')).toBe('true');

    // Uncheck Undated -> only Dated remains, so Dated becomes disabled
    act(() => undatedOption!.click());

    let savedPrefs = JSON.parse(localStorage.getItem(PREFS_STORAGE_KEY) ?? '{}');
    expect(savedPrefs.showUndated).toBe(false);
    expect(savedPrefs.showDated).toBe(true);
    expect(view.container.querySelector('[data-testid="calendar-inline-undated"]')).toBeNull();
    expect(view.container.textContent).toContain('Today Task');
    expect(view.container.textContent).not.toContain('Undated One-Time Task');
    expect(view.container.textContent).not.toContain('Periodic Task');
    expect(findMenuItem(view.container, 'Dated')?.disabled).toBe(true);

    // Re-check Undated, then uncheck Dated -> Undated-only mode
    act(() => findMenuItem(view.container, 'Undated')!.click());
    expect(findMenuItem(view.container, 'Dated')?.disabled).toBe(false);
    act(() => findMenuItem(view.container, 'Dated')!.click());

    savedPrefs = JSON.parse(localStorage.getItem(PREFS_STORAGE_KEY) ?? '{}');
    expect(savedPrefs.showDated).toBe(false);
    expect(savedPrefs.showUndated).toBe(true);
    expect(view.container.querySelector('[data-testid="tasks-view"]')).not.toBeNull();
    expect(view.container.textContent).not.toContain('Today Task');
    expect(view.container.textContent).toContain('Undated One-Time Task');
    expect(view.container.textContent).toContain('Periodic Task');
    expect(findMenuItem(view.container, 'Undated')?.disabled).toBe(true);
    expect(findMenuItem(view.container, 'Completed')).toBeNull();
    expect(findMenuItem(view.container, 'Overdue')).toBeNull();

    view.unmount();
    resetPrefsCache();

    const view2 = mount(<App />);
    mounted.push(view2.unmount);
    await act(async () => {
      await Promise.resolve();
    });

    expect(view2.container.querySelector('[data-testid="tasks-view"]')).not.toBeNull();
    expect(view2.container.textContent).toContain('Undated One-Time Task');
    expect(view2.container.textContent).not.toContain('Today Task');

    const overflowMenuButton2 = view2.container.querySelector<HTMLButtonElement>('button[aria-label="More options"]');
    expect(overflowMenuButton2).not.toBeNull();
    act(() => overflowMenuButton2!.click());

    const datedOption2 = findMenuItem(view2.container, 'Dated');
    expect(datedOption2?.getAttribute('aria-checked')).toBe('false');
    act(() => datedOption2!.click());

    expect(view2.container.querySelector('[data-testid="calendar-inline-undated"]')).not.toBeNull();
    expect(view2.container.textContent).toContain('Today Task');
    expect(JSON.parse(localStorage.getItem(PREFS_STORAGE_KEY) ?? '{}').showDated).toBe(true);
  });

  it('renders Choice 1 DOM order: Overdue -> Today -> Recurring -> One-Time -> Completed', async () => {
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

  it('collapses each Calendar section, persists across remount, and keeps Undated-only view independent', async () => {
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
      ['One-Time', 'Undated One-Time Task'],
      ['Completed', 'Completed Task'],
    ];

    for (const [headerLabel, taskTitle] of sections) {
      const btn = findGroupHeader(view.container, headerLabel);
      expect(btn).not.toBeNull();
      expect(btn!.getAttribute('aria-expanded')).toBe('true');
      act(() => btn!.click());
      expect(btn!.getAttribute('aria-expanded')).toBe('false');
      expect(view.container.textContent).not.toContain(taskTitle);
    }

    expect(JSON.parse(localStorage.getItem(CALENDAR_COLLAPSED_SECTIONS_STORAGE_KEY) ?? '{}')).toEqual({
      'cal-overdue': true,
      'cal-day': true,
      'cal-undated-periodic': true,
      'cal-undated-onetime': true,
    });
    expect(localStorage.getItem(CALENDAR_COMPLETED_COLLAPSED_STORAGE_KEY)).toBe('true');

    // Toggling Dated off switches to standalone TasksView whose groups stay expanded independently
    act(() => view.container.querySelector<HTMLButtonElement>('button[aria-label="More options"]')!.click());
    act(() => findMenuItem(view.container, 'Dated')!.click());

    expect(view.container.textContent).toContain('Periodic Task');
    expect(view.container.textContent).toContain('Undated One-Time Task');

    act(() => findMenuItem(view.container, 'Dated')!.click());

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
    const oneTimeBtn = findGroupHeader(view.container, 'One-Time');
    expect(oneTimeBtn?.textContent).toBe('One-Time');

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
      expect(findMenuItem(view.container, 'Dated')?.getAttribute('aria-checked')).toBe('true');
      expect(findMenuItem(view.container, 'Undated')?.getAttribute('aria-checked')).toBe('true');

      view.unmount();
    }

    vi.restoreAllMocks();
    stubMatchMedia((q) => q === MEDIA_SPLIT || q === MEDIA_DESKTOP || q === MEDIA_WIDE_DESKTOP);

    const wideView = mount(<App />);
    mounted.push(wideView.unmount);
    await act(async () => {
      await Promise.resolve();
    });

    const selectedDayPane = wideView.container.querySelector('section[aria-label="Selected day tasks"]');
    expect(selectedDayPane).not.toBeNull();
    expect(selectedDayPane!.querySelector('[data-testid="calendar-inline-undated"]')).toBeNull();
    expect(wideView.container.querySelector('section[aria-label="Undated tasks"]')).not.toBeNull();

    const moreBtn = wideView.container.querySelector<HTMLButtonElement>('button[aria-label="More options"]');
    expect(moreBtn).not.toBeNull();
    act(() => moreBtn!.click());
    expect(findMenuItem(wideView.container, 'Dated')?.getAttribute('aria-checked')).toBe('true');
    const wideUndatedToggle = findMenuItem(wideView.container, 'Undated');
    expect(wideUndatedToggle?.getAttribute('aria-checked')).toBe('true');

    // Toggling Undated off on wide-desktop hides the 3rd pane -> 2-pane calendar
    act(() => wideUndatedToggle!.click());
    expect(wideView.container.querySelector('[data-testid="calendar-three-pane"]')).toBeNull();
    expect(wideView.container.querySelector('[data-testid="calendar-split-pane"]')).not.toBeNull();
    expect(wideView.container.textContent).not.toContain('Undated One-Time Task');

    // Re-enable Undated, then disable Dated -> full TasksView
    act(() => findMenuItem(wideView.container, 'Undated')!.click());
    act(() => findMenuItem(wideView.container, 'Dated')!.click());
    expect(wideView.container.querySelector('[data-testid="tasks-view"]')).not.toBeNull();
    expect(wideView.container.textContent).not.toContain('Today Task');
    expect(wideView.container.textContent).toContain('Undated One-Time Task');
  });
});
