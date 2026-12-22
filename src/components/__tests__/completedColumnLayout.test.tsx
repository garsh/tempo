// @vitest-environment happy-dom
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { addDays, formatDate } from '../../domain/dateUtils';
import { saveStoredActiveView, saveStoredCalendarSelectedDate } from '../calendar/calendarStorage';
import type { Task } from '../../types/task';
import { App } from '../../App';
import { TaskColumnLayout } from '../../components/shell/TaskColumnLayout';
import { CustomOffCalendarView } from '../../components/CustomView';
import { resetPrefsCache, updatePrefs } from '../../prefs/prefs';

const mockDbState = vi.hoisted(() => ({
  tasks: [] as Task[],
  listeners: new Set<() => void>(),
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
  saveTask: vi.fn(async () => undefined),
  setTaskEndOnDate: vi.fn(async () => undefined),
  softDeleteTask: vi.fn(async () => undefined),
  stopRecurringTask: vi.fn(async () => null),
}));
vi.mock('../../db/taskReorder', () => ({
  reorderTasks: vi.fn(async () => undefined),
}));
vi.mock('../../db/taskCompletion', () => ({
  completeTask: vi.fn(async () => null),
  uncompleteTask: vi.fn(async () => null),
  undoCompleteSoonTask: vi.fn(async () => null),
  logTaskCompletion: vi.fn(async () => undefined),
  removeTaskCompletion: vi.fn(async () => undefined),
  skipTaskOccurrence: vi.fn(async () => null),
  unskipTaskOccurrence: vi.fn(async () => null),
  updateTaskCompletionDate: vi.fn(async () => null),
}));
vi.mock('../../db/taskMoveRecurring', () => ({
  moveRecurringOccurrenceOnly: vi.fn(async () => null),
  moveRecurringSeries: vi.fn(async () => null),
}));
vi.mock('../../db/taskSnapshot', () => ({
  restoreTaskSnapshot: vi.fn(async () => undefined),
  restoreTaskSnapshots: vi.fn(async () => undefined),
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
    ...overrides,
  };
}

describe('TaskColumnLayout', () => {
  beforeEach(() => {
    localStorage.clear();
    resetPrefsCache();
    mockDbState.tasks = [];
    mockDbState.listeners.clear();
  });

  it('renders children inside a space-y-2 wrapper with no split when completed is absent', () => {
    const { container, unmount } = mount(
      <TaskColumnLayout hasPrimaryContent={true} completed={null} className="max-w-3xl mx-auto">
        <span>Upper</span>
      </TaskColumnLayout>
    );
    expect(container.querySelector('[data-completed-split="true"]')).toBeNull();
    const wrapper = container.firstElementChild;
    expect(wrapper?.classList.contains('max-w-3xl')).toBe(true);
    expect(wrapper?.classList.contains('mx-auto')).toBe(true);
    expect(wrapper?.classList.contains('space-y-2')).toBe(true);
    expect(container.textContent).toContain('Upper');
    unmount();
  });

  it('renders split layout with 4rem basis and gap-2 when primary content and completed are present', () => {
    const { container, unmount } = mount(
      <TaskColumnLayout hasPrimaryContent={true} completed={<span>Done</span>} className="max-w-3xl mx-auto">
        <span>Active</span>
      </TaskColumnLayout>
    );
    const completedSplit = container.querySelector('[data-completed-split="true"]');
    expect(completedSplit?.classList.contains('min-h-full')).toBe(true);
    expect(completedSplit?.classList.contains('flex')).toBe(true);
    expect(completedSplit?.classList.contains('flex-col')).toBe(true);
    expect(completedSplit?.classList.contains('gap-2')).toBe(true);
    expect(completedSplit?.classList.contains('max-w-3xl')).toBe(true);
    expect(completedSplit?.classList.contains('mx-auto')).toBe(true);

    const completedUpper = container.querySelector('[data-completed-upper="true"]');
    expect(completedUpper?.classList.contains('flex-[1_1_4rem]')).toBe(true);
    expect(completedUpper?.classList.contains('min-w-0')).toBe(true);
    expect(completedUpper?.classList.contains('space-y-2')).toBe(true);
    expect(completedUpper?.hasAttribute('aria-hidden')).toBe(false);
    expect(completedUpper?.textContent).toContain('Active');

    const completedLower = container.querySelector('[data-completed-lower="true"]');
    expect(completedLower?.classList.contains('flex-[1_0_0px]')).toBe(true);
    expect(completedLower?.classList.contains('min-w-0')).toBe(true);
    expect(completedLower?.textContent).toContain('Done');
    unmount();
  });

  it('renders split layout with 4.5rem aria-hidden upper spacer and no gap-2 when only completed is present', () => {
    const { container, unmount } = mount(
      <TaskColumnLayout hasPrimaryContent={false} completed={<span>Done</span>} />
    );
    const completedSplit = container.querySelector('[data-completed-split="true"]');
    expect(completedSplit?.classList.contains('min-h-full')).toBe(true);
    expect(completedSplit?.classList.contains('flex')).toBe(true);
    expect(completedSplit?.classList.contains('flex-col')).toBe(true);
    expect(completedSplit?.classList.contains('gap-2')).toBe(false);

    const completedUpper = container.querySelector('[data-completed-upper="true"]');
    expect(completedUpper?.getAttribute('aria-hidden')).toBe('true');
    expect(completedUpper?.classList.contains('flex-[1_1_4.5rem]')).toBe(true);
    expect(completedUpper?.textContent).toBe('');

    const completedLower = container.querySelector('[data-completed-lower="true"]');
    expect(completedLower?.classList.contains('flex-[1_0_0px]')).toBe(true);
    expect(completedLower?.classList.contains('min-w-0')).toBe(true);
    expect(completedLower?.textContent).toContain('Done');
    unmount();
  });
});

describe('CustomOffCalendarView completed column layout', () => {
  const todayStr = formatDate(new Date());
  const overdueTask = makeTask('1', 'Overdue Task', { dueAt: formatDate(addDays(new Date(), -1)) });
  const soonTask = makeTask('2', 'Soon Task', { dueAt: null });
  const doneTask = makeTask('3', 'Done Task', { completedAt: Date.now() });

  const baseProps = {
    todayDateStr: todayStr,
    showDetails: false,
    collapsedGroups: {},
    onToggleGroup: vi.fn(),
    onReorderSoon: vi.fn(),
    onSelect: vi.fn(),
    onComplete: vi.fn(),
    onUncomplete: vi.fn(),
    onEdit: vi.fn(),
    onDelete: vi.fn(),
  };

  beforeEach(() => {
    localStorage.clear();
    resetPrefsCache();
    mockDbState.tasks = [];
    mockDbState.listeners.clear();
  });

  it('two-column mode puts completed split in the left column only and sets grid-rows-[minmax(0,1fr)]', () => {
    const { container, unmount } = mount(
      <CustomOffCalendarView
        {...baseProps}
        layoutMode="two-column"
        overdueTasks={[overdueTask]}
        recurringTasks={[]}
        soonTasks={[soonTask]}
        completedTasks={[doneTask]}
      />
    );
    const view = container.querySelector('[data-testid="tasks-off-calendar-view"]');
    expect(view?.classList.contains('grid-rows-[minmax(0,1fr)]')).toBe(true);

    const columns = view?.querySelectorAll('[data-task-scroll-container="true"]');
    expect(columns?.length).toBe(2);

    const leftColumn = columns?.[0];
    expect(leftColumn?.querySelector('[data-completed-split="true"]')).not.toBeNull();
    expect(leftColumn?.querySelector('[data-completed-upper="true"]')?.textContent).toContain('Overdue Task');
    expect(leftColumn?.querySelector('[data-completed-lower="true"]')?.textContent).toContain('Done Task');
    expect(leftColumn?.classList.contains('space-y-2')).toBe(false);

    const rightColumn = columns?.[1];
    expect(rightColumn?.querySelector('[data-completed-split="true"]')).toBeNull();
    expect(rightColumn?.textContent).toContain('Soon Task');
    unmount();
  });

  it('two-column mode omits completed split when there are no completed tasks', () => {
    const { container, unmount } = mount(
      <CustomOffCalendarView
        {...baseProps}
        layoutMode="two-column"
        overdueTasks={[overdueTask]}
        recurringTasks={[]}
        soonTasks={[soonTask]}
        completedTasks={[]}
      />
    );
    expect(container.querySelector('[data-completed-split="true"]')).toBeNull();
    unmount();
  });

  it('stacked mode splits primary tasks and completed tasks', () => {
    const { container, unmount } = mount(
      <CustomOffCalendarView
        {...baseProps}
        layoutMode="stacked"
        overdueTasks={[overdueTask]}
        recurringTasks={[]}
        soonTasks={[soonTask]}
        completedTasks={[doneTask]}
      />
    );
    const completedSplit = container.querySelector('[data-completed-split="true"]');
    expect(completedSplit?.classList.contains('gap-2')).toBe(true);

    const completedUpper = container.querySelector('[data-completed-upper="true"]');
    expect(completedUpper?.classList.contains('flex-[1_1_4rem]')).toBe(true);
    expect(completedUpper?.textContent).toContain('Overdue Task');
    expect(completedUpper?.textContent).toContain('Soon Task');

    const completedLower = container.querySelector('[data-completed-lower="true"]');
    expect(completedLower?.textContent).toContain('Done Task');
    unmount();
  });

  it('stacked mode uses aria-hidden 4.5rem spacer when only completed tasks exist', () => {
    const { container, unmount } = mount(
      <CustomOffCalendarView
        {...baseProps}
        layoutMode="stacked"
        overdueTasks={[]}
        recurringTasks={[]}
        soonTasks={[]}
        completedTasks={[doneTask]}
      />
    );
    const completedSplit = container.querySelector('[data-completed-split="true"]');
    expect(completedSplit?.classList.contains('gap-2')).toBe(false);

    const completedUpper = container.querySelector('[data-completed-upper="true"]');
    expect(completedUpper?.getAttribute('aria-hidden')).toBe('true');
    expect(completedUpper?.classList.contains('flex-[1_1_4.5rem]')).toBe(true);

    const completedLower = container.querySelector('[data-completed-lower="true"]');
    expect(completedLower?.textContent).toContain('Done Task');
    unmount();
  });
});

describe('App Calendar and Custom views completed column layout', () => {
  const todayStr = formatDate(new Date());
  const y = new Date().getFullYear();
  const m = new Date().getMonth();
  const d = new Date().getDate();

  beforeEach(() => {
    localStorage.clear();
    resetPrefsCache();
    mockDbState.tasks = [];
    mockDbState.listeners.clear();
  });

  it('Calendar view splits active and completed tasks directly inside scroll container', async () => {
    const activeTask = makeTask('1', 'Active Task', { dueAt: todayStr });
    const completedTask = makeTask('2', 'Completed Task', {
      completedAt: new Date(y, m, d, 10, 0, 0).getTime(),
      dueAt: todayStr,
    });
    mockDbState.tasks = [activeTask, completedTask];

    saveStoredActiveView('calendar');
    saveStoredCalendarSelectedDate(todayStr, todayStr);
    updatePrefs({ hideCompleted: false, showDated: true, showRecurring: true, showUndated: true });

    const { container, unmount } = mount(<App />);
    await act(async () => { await Promise.resolve(); });

    const scroller = container.querySelector('[data-task-scroll-container="true"]');
    expect(scroller?.firstElementChild?.getAttribute('data-completed-split')).toBe('true');

    const completedUpper = scroller?.querySelector('[data-completed-upper="true"]');
    expect(completedUpper?.classList.contains('flex-[1_1_4rem]')).toBe(true);
    expect(completedUpper?.textContent).toContain('Active Task');

    const completedLower = scroller?.querySelector('[data-completed-lower="true"]');
    expect(completedLower?.textContent).toContain('Completed Task');
    unmount();
  });

  it('Calendar view uses aria-hidden 4.5rem spacer when only completed tasks exist on a non-today date', async () => {
    const yesterdayDate = addDays(new Date(), -1);
    const yesterdayStr = formatDate(yesterdayDate);
    const completedTask = makeTask('2', 'Completed Task', {
      completedAt: new Date(
        yesterdayDate.getFullYear(),
        yesterdayDate.getMonth(),
        yesterdayDate.getDate(),
        10,
        0,
        0
      ).getTime(),
      dueAt: yesterdayStr,
    });
    mockDbState.tasks = [completedTask];

    saveStoredActiveView('calendar');
    saveStoredCalendarSelectedDate(yesterdayStr, todayStr);
    updatePrefs({ hideCompleted: false, showDated: true, showRecurring: true, showUndated: true });

    const { container, unmount } = mount(<App />);
    await act(async () => { await Promise.resolve(); });

    const scroller = container.querySelector('[data-task-scroll-container="true"]');
    expect(scroller?.firstElementChild?.getAttribute('data-completed-split')).toBe('true');

    const completedUpper = scroller?.querySelector('[data-completed-upper="true"]');
    expect(completedUpper?.getAttribute('aria-hidden')).toBe('true');
    expect(completedUpper?.classList.contains('flex-[1_1_4.5rem]')).toBe(true);

    const completedLower = scroller?.querySelector('[data-completed-lower="true"]');
    expect(completedLower?.textContent).toContain('Completed Task');
    unmount();
  });

  it('Calendar view omits completed split when no tasks are completed', async () => {
    const activeTask = makeTask('1', 'Active Task', { dueAt: todayStr });
    mockDbState.tasks = [activeTask];

    saveStoredActiveView('calendar');
    saveStoredCalendarSelectedDate(todayStr, todayStr);
    updatePrefs({ hideCompleted: false, showDated: true, showRecurring: true, showUndated: true });

    const { container, unmount } = mount(<App />);
    await act(async () => { await Promise.resolve(); });

    expect(container.querySelector('[data-completed-split="true"]')).toBeNull();
    unmount();
  });

  it('Custom view (showDated: true) splits active and completed tasks directly inside scroll container', async () => {
    const activeTask = makeTask('1', 'Active Task', { dueAt: todayStr });
    const completedTask = makeTask('2', 'Completed Task', {
      completedAt: new Date(y, m, d, 10, 0, 0).getTime(),
      dueAt: todayStr,
    });
    mockDbState.tasks = [activeTask, completedTask];

    saveStoredActiveView('custom');
    saveStoredCalendarSelectedDate(todayStr, todayStr);
    updatePrefs({ hideCompleted: false, showDated: true, showRecurring: true, showUndated: true });

    const { container, unmount } = mount(<App />);
    await act(async () => { await Promise.resolve(); });

    const scroller = container.querySelector('[data-task-scroll-container="true"]');
    expect(scroller?.firstElementChild?.getAttribute('data-completed-split')).toBe('true');

    const completedUpper = scroller?.querySelector('[data-completed-upper="true"]');
    expect(completedUpper?.classList.contains('flex-[1_1_4rem]')).toBe(true);
    expect(completedUpper?.textContent).toContain('Active Task');

    const completedLower = scroller?.querySelector('[data-completed-lower="true"]');
    expect(completedLower?.textContent).toContain('Completed Task');
    unmount();
  });

  it('Custom view keeps Today and "No tasks scheduled for today" above Completed when only a completed recurring task exists', async () => {
    const periodicTask = makeTask('1', 'Periodic Chore', {
      recurrence: { type: 'after_completion', intervalValue: 2, maxIntervalValue: 3, intervalUnit: 'weeks' },
      completionHistory: [new Date(y, m, d, 10, 0, 0).getTime()],
    });
    mockDbState.tasks = [periodicTask];

    saveStoredActiveView('custom');
    saveStoredCalendarSelectedDate(todayStr, todayStr);
    updatePrefs({ hideCompleted: false, showDated: true, showRecurring: true, showUndated: true });

    const { container, unmount } = mount(<App />);
    await act(async () => { await Promise.resolve(); });

    const scroller = container.querySelector('[data-task-scroll-container="true"]');
    expect(scroller?.firstElementChild?.getAttribute('data-completed-split')).toBe('true');

    const completedUpper = scroller?.querySelector('[data-completed-upper="true"]');
    expect(completedUpper?.classList.contains('flex-[1_1_4rem]')).toBe(true);
    expect(completedUpper?.hasAttribute('aria-hidden')).toBe(false);
    expect(completedUpper?.textContent).toContain('Today');
    expect(completedUpper?.textContent).toContain('No tasks scheduled for today');

    const completedLower = scroller?.querySelector('[data-completed-lower="true"]');
    expect(completedLower?.textContent).toContain('Completed');
    expect(completedLower?.textContent).toContain('Periodic Chore');

    unmount();
  });

  it('Calendar view keeps Today and "No tasks scheduled for today" above Completed when only completed tasks exist on today', async () => {
    const completedTask = makeTask('2', 'Completed Task', {
      completedAt: new Date(y, m, d, 10, 0, 0).getTime(),
      dueAt: todayStr,
    });
    mockDbState.tasks = [completedTask];

    saveStoredActiveView('calendar');
    saveStoredCalendarSelectedDate(todayStr, todayStr);
    updatePrefs({ hideCompleted: false, showDated: true, showRecurring: true, showUndated: true });

    const { container, unmount } = mount(<App />);
    await act(async () => { await Promise.resolve(); });

    const scroller = container.querySelector('[data-task-scroll-container="true"]');
    expect(scroller?.firstElementChild?.getAttribute('data-completed-split')).toBe('true');

    const completedUpper = scroller?.querySelector('[data-completed-upper="true"]');
    expect(completedUpper?.classList.contains('flex-[1_1_4rem]')).toBe(true);
    expect(completedUpper?.hasAttribute('aria-hidden')).toBe(false);
    expect(completedUpper?.textContent).toContain('Today');
    expect(completedUpper?.textContent).toContain('No tasks scheduled for today');

    const completedLower = scroller?.querySelector('[data-completed-lower="true"]');
    expect(completedLower?.textContent).toContain('Completed');
    expect(completedLower?.textContent).toContain('Completed Task');

    unmount();
  });
});
