// @vitest-environment happy-dom
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CALENDAR_COMPLETED_COLLAPSED_STORAGE_KEY } from '../../domain/calendarUi';
import { resetBottomBannerCoordinator } from '../../domain/bottomBannerCoordinator';
import { PREFS_STORAGE_KEY, resetPrefsCache } from '../../prefs/prefs';
import { formatDate } from '../../domain/recurrence';
import type { Task } from '../../types/task';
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

function findCompletedHeader(container: HTMLElement): HTMLButtonElement | null {
  return (
    Array.from(container.querySelectorAll<HTMLButtonElement>('button[aria-expanded]')).find((btn) =>
      btn.textContent?.includes('Completed')
    ) ?? null
  );
}

function findMenuItem(container: HTMLElement, text: string): HTMLButtonElement | null {
  return (
    Array.from(
      container.querySelectorAll<HTMLButtonElement>('button[role="menuitem"], button[role="menuitemcheckbox"]')
    ).find((btn) => btn.textContent?.includes(text)) ?? null
  );
}

describe('completed tasks visibility persistence across refreshes/reopens', () => {
  const mounted: Array<() => void> = [];

  beforeEach(() => {
    localStorage.clear();
    resetPrefsCache();
    resetBottomBannerCoordinator();
    mockDbState.tasks = [];
    mockDbState.listeners.clear();
    stubMatchMedia((q) => q === '(min-width: 768px)');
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

  it('collapses the "Completed" TaskGroupHeader button and persists across restarts', async () => {
    const todayKey = formatDate(new Date());
    const now = Date.now();
    mockDbState.tasks = [
      makeTask('1', 'Completed chore', { completedAt: now, dueAt: todayKey, sortOrder: 0, createdAt: now, updatedAt: now }),
      makeTask('2', 'Active chore', { dueAt: todayKey, sortOrder: 1, createdAt: now, updatedAt: now }),
    ];

    const view1 = mount(<App />);
    mounted.push(view1.unmount);
    await act(async () => { await Promise.resolve(); });

    const completedHeader = findCompletedHeader(view1.container);
    expect(completedHeader).not.toBeNull();
    expect(completedHeader?.getAttribute('aria-expanded')).toBe('true');
    expect(view1.container.textContent).toContain('Completed chore');

    act(() => completedHeader!.click());

    expect(localStorage.getItem(CALENDAR_COMPLETED_COLLAPSED_STORAGE_KEY)).toBe('true');
    expect(view1.container.textContent).not.toContain('Completed chore');

    view1.unmount();

    const view2 = mount(<App />);
    mounted.push(view2.unmount);
    await act(async () => { await Promise.resolve(); });

    const completedHeader2 = findCompletedHeader(view2.container);
    expect(completedHeader2).not.toBeNull();
    expect(completedHeader2?.getAttribute('aria-expanded')).toBe('false');
    expect(view2.container.textContent).not.toContain('Completed chore');
  });

  it('expands the "Completed" TaskGroupHeader button and persists across restarts', async () => {
    localStorage.setItem(CALENDAR_COMPLETED_COLLAPSED_STORAGE_KEY, 'true');
    const todayKey = formatDate(new Date());
    const now = Date.now();
    mockDbState.tasks = [
      makeTask('1', 'Completed chore', { completedAt: now, dueAt: todayKey, sortOrder: 0, createdAt: now, updatedAt: now }),
      makeTask('2', 'Active chore', { dueAt: todayKey, sortOrder: 1, createdAt: now, updatedAt: now }),
    ];

    const view1 = mount(<App />);
    mounted.push(view1.unmount);
    await act(async () => { await Promise.resolve(); });

    const completedHeader = findCompletedHeader(view1.container);
    expect(completedHeader).not.toBeNull();
    expect(completedHeader?.getAttribute('aria-expanded')).toBe('false');
    expect(view1.container.textContent).not.toContain('Completed chore');

    act(() => completedHeader!.click());

    expect(localStorage.getItem(CALENDAR_COMPLETED_COLLAPSED_STORAGE_KEY)).toBe('false');
    expect(view1.container.textContent).toContain('Completed chore');

    view1.unmount();

    const view2 = mount(<App />);
    mounted.push(view2.unmount);
    await act(async () => { await Promise.resolve(); });

    const completedHeader2 = findCompletedHeader(view2.container);
    expect(completedHeader2).not.toBeNull();
    expect(completedHeader2?.getAttribute('aria-expanded')).toBe('true');
    expect(view2.container.textContent).toContain('Completed chore');
  });

  it('hides completed tasks via OverflowMenu and persists the preference across restarts', async () => {
    const todayKey = formatDate(new Date());
    const now = Date.now();
    mockDbState.tasks = [
      makeTask('1', 'Completed chore', { completedAt: now, dueAt: todayKey, sortOrder: 0, createdAt: now, updatedAt: now }),
      makeTask('2', 'Active chore', { dueAt: todayKey, sortOrder: 1, createdAt: now, updatedAt: now }),
    ];

    const view1 = mount(<App />);
    mounted.push(view1.unmount);
    await act(async () => { await Promise.resolve(); });

    const overflowMenuButton = view1.container.querySelector<HTMLButtonElement>('button[aria-label="More options"]');
    expect(overflowMenuButton).not.toBeNull();
    act(() => overflowMenuButton!.click());

    const completedOption = findMenuItem(view1.container, 'Completed');
    expect(completedOption).not.toBeNull();
    expect(completedOption?.getAttribute('aria-checked')).toBe('true');
    act(() => completedOption!.click());

    expect(view1.container.querySelector('[data-testid="overflow-menu-layer"]')).not.toBeNull();
    expect(findMenuItem(view1.container, 'Completed')?.getAttribute('aria-checked')).toBe('false');

    const savedPrefs = JSON.parse(localStorage.getItem(PREFS_STORAGE_KEY) ?? '{}') as { hideCompleted?: boolean };
    expect(savedPrefs.hideCompleted).toBe(true);
    expect(view1.container.textContent).not.toContain('Completed chore');
    expect(findCompletedHeader(view1.container)).toBeNull();

    view1.unmount();
    resetPrefsCache();

    const view2 = mount(<App />);
    mounted.push(view2.unmount);
    await act(async () => { await Promise.resolve(); });

    expect(view2.container.textContent).not.toContain('Completed chore');
    expect(findCompletedHeader(view2.container)).toBeNull();

    const overflowMenuButton2 = view2.container.querySelector<HTMLButtonElement>('button[aria-label="More options"]');
    expect(overflowMenuButton2).not.toBeNull();
    act(() => overflowMenuButton2!.click());
    const completedOption2 = findMenuItem(view2.container, 'Completed');
    expect(completedOption2).not.toBeNull();
    expect(completedOption2?.getAttribute('aria-checked')).toBe('false');
  });
});
