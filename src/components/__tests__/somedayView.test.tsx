// @vitest-environment happy-dom
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetPrefsCache } from '../../prefs/prefs';
import { resetBottomBannerCoordinator } from '../../domain/bottomBannerCoordinator';
import { formatDate } from '../../domain/dateUtils';
import {
  MEDIA_DESKTOP,
  MEDIA_SPLIT,
  MEDIA_THREE_PANE,
  MEDIA_WIDE_DESKTOP,
} from '../../hooks/useLayoutMode';
import type { Task, TaskInput } from '../../types/task';
import { SomedayTasksView } from '../SomedayTasksView';
import { TaskCard } from '../taskCard/TaskCard';
import { SWIPE_DRAWER_WIDTH_WITH_SKIP, SWIPE_DRAWER_WIDTH_WITHOUT_SKIP } from '../taskCard/useTaskCardSwipe';
import { App } from '../../App';

const mockDbState = vi.hoisted(() => ({
  tasks: [] as Task[],
  listeners: new Set<() => void>(),
  nextId: 1,
}));

function notifyDbListeners() {
  for (const fn of mockDbState.listeners) fn();
}

vi.mock('../../db/schema', () => ({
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
vi.mock('../../db/taskSave', () => ({
  saveTask: vi.fn(async (input: TaskInput) => {
    const now = Date.now();
    if (input.id) {
      const idx = mockDbState.tasks.findIndex((t) => t.id === input.id);
      const prev = idx >= 0 ? mockDbState.tasks[idx] : undefined;
      const next: Task = {
        ...(prev ?? {
          id: input.id,
          title: input.title,
          completionHistory: [],
          createdAt: now,
          updatedAt: now,
        }),
        ...input,
        id: input.id,
        dueAt: input.someday ? null : input.dueAt ?? null,
        updatedAt: now,
      };
      if (input.someday && !next.dueAt && !next.recurrence) {
        next.someday = true;
      } else {
        delete next.someday;
      }
      if (idx >= 0) mockDbState.tasks[idx] = next;
      else mockDbState.tasks.push(next);
      notifyDbListeners();
      return next;
    }
    const id = `new-${mockDbState.nextId++}`;
    const created: Task = {
      id,
      title: input.title,
      notes: input.notes,
      dueAt: input.someday ? null : input.dueAt ?? null,
      ...(input.someday ? { someday: true } : {}),
      recurrence: input.recurrence ?? null,
      sortOrder: 1000 * mockDbState.nextId,
      completionHistory: [],
      createdAt: now,
      updatedAt: now,
      completedAt: null,
      deletedAt: null,
    };
    mockDbState.tasks.push(created);
    notifyDbListeners();
    return created;
  }),
  setTaskEndOnDate: vi.fn(async () => undefined),
  softDeleteTask: vi.fn(async () => null),
  stopRecurringTask: vi.fn(async () => null),
}));
vi.mock('../../db/taskReorder', () => ({
  reorderTasks: vi.fn(async () => undefined),
}));
vi.mock('../../db/taskCompletion', () => ({
  completeTask: vi.fn(async (id: string) => {
    const idx = mockDbState.tasks.findIndex((t) => t.id === id);
    if (idx < 0) return null;
    const now = Date.now();
    const prev = mockDbState.tasks[idx];
    const next: Task = {
      ...prev,
      dueAt: prev.dueAt ?? formatDate(new Date(now)),
      completedAt: now,
      completionHistory: [...prev.completionHistory, now],
      updatedAt: now,
    };
    delete next.someday;
    mockDbState.tasks[idx] = next;
    notifyDbListeners();
    return next;
  }),
  uncompleteTask: vi.fn(async () => null),
  undoCompleteSoonTask: vi.fn(async (id: string, opts?: { restoreSomeday?: boolean }) => {
    const idx = mockDbState.tasks.findIndex((t) => t.id === id);
    if (idx < 0) return null;
    const prev = mockDbState.tasks[idx];
    const next: Task = {
      ...prev,
      dueAt: null,
      ...(opts?.restoreSomeday ? { someday: true } : {}),
      completedAt: null,
      completionHistory: [],
      updatedAt: Date.now(),
    };
    if (!opts?.restoreSomeday) delete next.someday;
    mockDbState.tasks[idx] = next;
    notifyDbListeners();
    return next;
  }),
  logTaskCompletion: vi.fn(async () => undefined),
  removeTaskCompletion: vi.fn(async () => undefined),
  skipTaskOccurrence: vi.fn(async () => null),
  updateTaskCompletionDate: vi.fn(async () => null),
}));
vi.mock('../../db/taskMoveRecurring', () => ({
  moveRecurringOccurrenceOnly: vi.fn(async () => null),
  moveRecurringSeries: vi.fn(async () => null),
}));
vi.mock('../../db/taskSnapshot', () => ({
  restoreTaskSnapshot: vi.fn(async (snapshot: Task) => {
    const restored: Task = { ...structuredClone(snapshot), updatedAt: Date.now() };
    const idx = mockDbState.tasks.findIndex((t) => t.id === restored.id);
    if (idx >= 0) mockDbState.tasks[idx] = restored;
    else mockDbState.tasks.push(restored);
    notifyDbListeners();
    return restored;
  }),
}));
vi.mock('../../db/maintenance', () => ({
  clearAllData: vi.fn(async () => 0),
  getClearAllDataPreview: vi.fn(async () => ({
    openTasks: 0,
    completedTasks: 0,
    activeTasks: 0,
  })),
  clearSampleTasks: vi.fn(async () => 0),
  loadSampleTasks: vi.fn(async () => 0),
}));
vi.mock('../../db/sampleData', () => ({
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

vi.mock('../../hooks/useAutoSync', () => ({
  useAutoSync: () => ({
    status: { phase: 'idle', lastSyncedAt: null, lastError: null, account: null },
    syncNow: vi.fn(),
    scheduleSync: vi.fn(),
    refreshStatus: vi.fn(),
  }),
}));

vi.mock('../../pwa/shareText', () => ({
  takeSharedText: vi.fn().mockResolvedValue(''),
}));

vi.mock('../InstallPrompt', () => ({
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
    completedAt: null,
    deletedAt: null,
    ...overrides,
  };
}

function stubMatchMedia(predicate: (query: string) => boolean = () => false) {
  vi.stubGlobal(
    'matchMedia',
    vi.fn().mockImplementation((query: string) => ({
      matches: predicate(query),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }))
  );
}

function setTitleInput(container: HTMLElement, value: string) {
  const titleEl = container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Routine title"]');
  if (!titleEl) throw new Error('Title textarea not found');
  act(() => {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
    setter?.call(titleEl, value);
    titleEl.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('SomedayTasksView, TaskCard Someday actions & App integration', () => {
  const mounted: Array<() => void> = [];

  beforeEach(() => {
    mockDbState.tasks = [];
    mockDbState.listeners.clear();
    mockDbState.nextId = 1;
    localStorage.clear();
    resetPrefsCache();
    resetBottomBannerCoordinator();
    vi.restoreAllMocks();
    stubMatchMedia(() => false);
  });

  afterEach(() => {
    while (mounted.length > 0) {
      mounted.pop()?.();
    }
    document.body.replaceChildren();
    vi.restoreAllMocks();
  });

  it('SomedayTasksView renders empty state, task list with count, and action triggers', () => {
    const emptyView = mount(
      <SomedayTasksView
        tasks={[]}
        showDetails={false}
        onReorder={vi.fn()}
        onComplete={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
      />
    );
    mounted.push(emptyView.unmount);
    expect(emptyView.container.textContent).toContain('Someday');
    expect(emptyView.container.textContent).toContain('No someday tasks yet');

    const tasks = [
      makeTask('s1', 'Install solar panels', { someday: true, sortOrder: 1000 }),
      makeTask('s2', 'Plan Kyoto trip', { someday: true, sortOrder: 2000 }),
    ];
    const onMoveToSoon = vi.fn();
    const onRequestChangeDate = vi.fn();
    const listView = mount(
      <SomedayTasksView
        tasks={tasks}
        showDetails={false}
        onReorder={vi.fn()}
        onComplete={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onMoveToSoon={onMoveToSoon}
        onRequestChangeDate={onRequestChangeDate}
      />
    );
    mounted.push(listView.unmount);
    expect(listView.container.querySelector('[data-testid="someday-view"]')).not.toBeNull();
    expect(listView.container.querySelector('header')?.textContent?.trim()).toBe('Someday');
    expect(listView.container.textContent).toContain('Install solar panels');
    expect(listView.container.textContent).toContain('Plan Kyoto trip');

    const moveToSoonBtn = listView.container.querySelector<HTMLButtonElement>(
      'button[data-hover-action="move-to-soon"]'
    );
    expect(moveToSoonBtn).not.toBeNull();
    act(() => moveToSoonBtn!.click());
    expect(onMoveToSoon).toHaveBeenCalledWith(tasks[0]);

    const setDateBtn = listView.container.querySelector<HTMLButtonElement>(
      'button[data-hover-action="date"][aria-label="Set Date"]'
    );
    expect(setDateBtn).not.toBeNull();
    act(() => setDateBtn!.click());
    expect(onRequestChangeDate).toHaveBeenCalledWith(tasks[0], expect.any(Object));
  });

  it('TaskCard renders 3-button Someday tray and hover actions while keeping 2-button tray for Soon/Dated', () => {
    const somedayTask = makeTask('s1', 'Someday item', { someday: true });
    const soonTask = makeTask('u1', 'Soon item', { dueAt: null });
    const onMoveToSoon = vi.fn();

    const somedayCard = mount(
      <TaskCard
        task={somedayTask}
        onComplete={vi.fn()}
        onMoveToSoon={onMoveToSoon}
        onRequestChangeDate={vi.fn()}
        onRequestDelete={vi.fn()}
      />
    );
    mounted.push(somedayCard.unmount);

    const drawer = somedayCard.container.querySelector<HTMLElement>('[data-testid="task-action-drawer"]')!;
    expect(drawer.style.width).toBe(`${SWIPE_DRAWER_WIDTH_WITH_SKIP}px`);
    const drawerLabels = Array.from(drawer.querySelectorAll('button')).map((b) =>
      b.getAttribute('aria-label')
    );
    expect(drawerLabels).toEqual(['Move to Soon', 'Set Date', 'Delete']);

    const hoverActions = somedayCard.container.querySelector<HTMLElement>('[data-testid="task-hover-actions"]')!;
    const hoverLabels = Array.from(hoverActions.querySelectorAll('button')).map((b) =>
      b.getAttribute('aria-label')
    );
    expect(hoverLabels).toEqual(['Move to Soon', 'Set Date', 'Delete']);

    const soonCard = mount(
      <TaskCard
        task={soonTask}
        onComplete={vi.fn()}
        onMoveToSoon={onMoveToSoon}
        onRequestChangeDate={vi.fn()}
        onRequestDelete={vi.fn()}
      />
    );
    mounted.push(soonCard.unmount);

    const soonDrawer = soonCard.container.querySelector<HTMLElement>('[data-testid="task-action-drawer"]')!;
    expect(soonDrawer.style.width).toBe(`${SWIPE_DRAWER_WIDTH_WITHOUT_SKIP}px`);
    expect(
      Array.from(soonDrawer.querySelectorAll('button')).map((b) => b.getAttribute('aria-label'))
    ).toEqual(['Change Date', 'Delete']);
  });

  it('switches across all 5 top-level views via sidebar and keyboard shortcuts 1-5, and sets capture defaults', async () => {
    stubMatchMedia(
      (q) =>
        q === MEDIA_SPLIT ||
        q === MEDIA_DESKTOP ||
        q === MEDIA_WIDE_DESKTOP ||
        q === MEDIA_THREE_PANE
    );
    mockDbState.tasks = [
      makeTask('s1', 'Someday item', { someday: true }),
      makeTask('u1', 'Soon item'),
    ];

    const view = mount(<App />);
    mounted.push(view.unmount);
    await act(async () => {
      await Promise.resolve();
    });

    const sidebar = view.container.querySelector('[data-testid="desktop-sidebar"]')!;
    const navButtons = Array.from(sidebar.querySelectorAll('nav button')).map((b) =>
      b.textContent?.trim()
    );
    expect(navButtons).toEqual(['Calendar1', 'Soon2', 'Someday3', 'Recurring4', 'Custom5', 'Search/']);

    // Shortcut 2 -> Soon
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '2', bubbles: true }));
    });
    expect(view.container.querySelector('[data-testid="soon-view"]')).not.toBeNull();
    expect(view.container.querySelector('h1')?.textContent).toBe('Soon');
    expect(view.container.textContent).toContain('Soon item');
    expect(view.container.textContent).not.toContain('Someday item');

    // Open New Task on Soon -> defaults to Soon
    act(() => {
      view.container.querySelector<HTMLButtonElement>('button[aria-label="Add task"]')!.click();
    });
    expect(
      view.container.querySelector('[data-testid="quick-add-sheet"] button[aria-label="Date"]')?.textContent
    ).toContain('Soon');
    act(() => {
      view.container.querySelector<HTMLButtonElement>('[data-testid="quick-add-sheet"] button[aria-label="Close"]')!.click();
    });

    // Shortcut 3 -> Someday
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '3', bubbles: true }));
    });
    expect(view.container.querySelector('[data-testid="someday-view"]')).not.toBeNull();
    expect(view.container.textContent).toContain('Someday item');
    expect(view.container.textContent).not.toContain('Soon item');

    // Open New Task on Someday -> defaults to Someday, saves Someday task
    act(() => {
      view.container.querySelector<HTMLButtonElement>('button[aria-label="Add task"]')!.click();
    });
    expect(
      view.container.querySelector('[data-testid="quick-add-sheet"] button[aria-label="Date"]')?.textContent
    ).toContain('Someday');
    setTitleInput(view.container, 'New Someday plan');
    await act(async () => {
      view.container.querySelector<HTMLButtonElement>('button[aria-label="Create routine"]')!.click();
    });
    expect(mockDbState.tasks.some((t) => t.title === 'New Someday plan' && t.someday === true)).toBe(true);

    // Close drawer, then Shortcut 4 -> Recurring, Shortcut 1 -> Calendar (2-pane), Shortcut 5 -> Custom (3-pane)
    act(() => {
      view.container.querySelector<HTMLButtonElement>('[data-testid="quick-add-sheet"] button[aria-label="Close"]')!.click();
    });
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '4', bubbles: true }));
    });
    expect(view.container.querySelector('[data-testid="recurring-tasks-view"]')).not.toBeNull();

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '1', bubbles: true }));
    });
    expect(view.container.querySelector('[data-testid="calendar-split-pane"]')).not.toBeNull();
    expect(view.container.querySelector('[data-testid="calendar-three-pane"]')).toBeNull();

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '5', bubbles: true }));
    });
    expect(view.container.querySelector('[data-testid="calendar-three-pane"]')).not.toBeNull();
  });

  it('promotes Someday -> Soon and schedules Someday -> Dated with working Undo, completes with Undo, and edits from Search', async () => {
    const somedayTask = makeTask('s1', 'Stain back deck', { someday: true, sortOrder: 1000 });
    const datedTask = makeTask('d1', 'Dentist appointment', { dueAt: '2026-12-20' });
    mockDbState.tasks = [somedayTask, datedTask];
    localStorage.setItem('tempo_active_view', 'someday');

    const view = mount(<App />);
    mounted.push(view.unmount);
    await act(async () => {
      await Promise.resolve();
    });

    expect(view.container.querySelector('[data-testid="someday-view"]')).not.toBeNull();

    const clickUndo = async () => {
      const undoBtn = Array.from(
        view.container.querySelectorAll<HTMLButtonElement>('[data-testid="undo-toast"] button')
      ).find((b) => b.textContent?.trim() === 'Undo');
      expect(undoBtn).toBeTruthy();
      await act(async () => {
        undoBtn!.click();
      });
    };

    // 1. Move to Soon -> Undo restores to Someday
    await act(async () => {
      view.container.querySelector<HTMLButtonElement>('button[data-hover-action="move-to-soon"]')!.click();
    });
    expect(mockDbState.tasks.find((t) => t.id === 's1')?.someday).toBeUndefined();
    expect(view.container.textContent).toContain('Moved "Stain back deck" to Soon');

    await clickUndo();
    expect(mockDbState.tasks.find((t) => t.id === 's1')?.someday).toBe(true);

    // 2. Schedule via ChangeDatePicker -> Undo restores to Someday
    const dateInput = view.container.querySelector<HTMLInputElement>('[data-testid="change-date-native-input"]')!;
    act(() => {
      view.container.querySelector<HTMLButtonElement>('button[data-hover-action="date"]')!.click();
    });
    await act(async () => {
      dateInput.value = '2026-12-28';
      dateInput.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(mockDbState.tasks.find((t) => t.id === 's1')?.dueAt).toBe('2026-12-28');
    expect(mockDbState.tasks.find((t) => t.id === 's1')?.someday).toBeUndefined();
    expect(view.container.textContent).toContain('Scheduled "Stain back deck" for 2026-12-28');

    await clickUndo();
    expect(mockDbState.tasks.find((t) => t.id === 's1')?.someday).toBe(true);
    expect(mockDbState.tasks.find((t) => t.id === 's1')?.dueAt).toBeNull();

    // 3. Complete Someday task -> Undo restores to Someday
    await act(async () => {
      view.container.querySelector<HTMLButtonElement>('button[role="checkbox"]')!.click();
    });
    expect(mockDbState.tasks.find((t) => t.id === 's1')?.completedAt).toEqual(expect.any(Number));
    expect(view.container.textContent).toContain('Completed "Stain back deck"');

    await clickUndo();
    expect(mockDbState.tasks.find((t) => t.id === 's1')?.someday).toBe(true);
    expect(mockDbState.tasks.find((t) => t.id === 's1')?.completedAt).toBeNull();

    // 4. Open Search -> Someday task shows "Someday" subtitle, clicking opens editor, jumping to dated switches to Calendar
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '/', bubbles: true }));
    });
    const searchInput = view.container.querySelector<HTMLInputElement>('[data-testid="search-tasks-input"]')!;
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
      setter?.call(searchInput, 'Stain');
      searchInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(view.container.textContent).toContain('Someday');

    // Click Someday search result -> opens editor
    const resultBtn = Array.from(view.container.querySelectorAll<HTMLElement>('[role="button"]')).find((el) =>
      el.textContent?.includes('Stain back deck')
    )!;
    act(() => {
      resultBtn.click();
    });
    expect(view.container.querySelector('[data-testid="quick-add-sheet"]')).not.toBeNull();
    act(() => {
      view.container.querySelector<HTMLButtonElement>('[data-testid="quick-add-sheet"] button[aria-label="Dismiss"]')!.click();
    });

    // Search dated task and click -> jumps to Calendar view
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
      setter?.call(searchInput, 'Dentist');
      searchInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      await Promise.resolve();
    });
    const datedBtn = Array.from(view.container.querySelectorAll<HTMLElement>('[role="button"]')).find((el) =>
      el.textContent?.includes('Dentist appointment')
    )!;
    act(() => {
      datedBtn.click();
    });
    expect(view.container.querySelector('[data-testid="search-tasks-input"]')).toBeNull();
    expect(view.container.textContent).toContain('Dentist appointment');
  });
});
