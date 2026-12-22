// @vitest-environment happy-dom
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type Task } from '../../types/task';
import { formatDate } from '../../domain/dateUtils';
import { CalendarMonthView } from '../calendar/CalendarMonthView';
import { CALENDAR_EXPANDED_STORAGE_KEY, readStoredCalendarExpanded } from '../calendar/calendarStorage';
import {
  MEDIA_COMPACT_LANDSCAPE,
  MEDIA_DESKTOP,
  MEDIA_SPLIT,
  MEDIA_THREE_PANE,
  MEDIA_WIDE_DESKTOP,
  computeLayoutMode,
} from '../../hooks/useLayoutMode';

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


import { App } from '../../App';
import { CustomOffCalendarView } from '../CustomView';
import { QuickAddSheet } from '../quickAdd/QuickAddSheet';
import { TaskCard } from '../taskCard/TaskCard';
import { SettingsPage } from '../settings/SettingsPage';
import { RecurringTasksView } from '../RecurringTasksView';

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

describe('Desktop & Mobile Landscape Responsive Layouts', () => {
  const mounted: Array<() => void> = [];

  beforeEach(() => {
    localStorage.clear();
    mockDbState.tasks = [];
    mockDbState.listeners.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    while (mounted.length > 0) {
      mounted.pop()!();
    }
    document.body.replaceChildren();
  });

  it('computes all five layout tiers cleanly and keeps 932x430 landscape phones in compact-landscape', () => {
    expect(
      computeLayoutMode({
        split: false,
        compactLandscape: false,
        desktop: false,
        wideDesktop: false,
      })
    ).toEqual({
      tier: 'portrait',
      isSplit: false,
      isCompactLandscape: false,
      isDesktop: false,
      isWideDesktop: false,
      isThreePane: false,
    });

    // Phone in landscape (e.g. 932x430): wide enough for split, too short for desktop
    expect(
      computeLayoutMode({
        split: true,
        compactLandscape: true,
        desktop: false,
        wideDesktop: false,
      })
    ).toEqual({
      tier: 'compact-landscape',
      isSplit: true,
      isCompactLandscape: true,
      isDesktop: false,
      isWideDesktop: false,
      isThreePane: false,
    });

    expect(
      computeLayoutMode({
        split: true,
        compactLandscape: false,
        desktop: false,
        wideDesktop: false,
      })
    ).toEqual({
      tier: 'medium-split',
      isSplit: true,
      isCompactLandscape: false,
      isDesktop: false,
      isWideDesktop: false,
      isThreePane: false,
    });

    expect(
      computeLayoutMode({
        split: true,
        compactLandscape: false,
        desktop: true,
        wideDesktop: false,
      })
    ).toEqual({
      tier: 'desktop',
      isSplit: true,
      isCompactLandscape: false,
      isDesktop: true,
      isWideDesktop: false,
      isThreePane: false,
    });

    // 1280-1439px: expanded sidebar, still 2-pane (isThreePane false)
    expect(
      computeLayoutMode({
        split: true,
        compactLandscape: false,
        desktop: true,
        wideDesktop: true,
        threePane: false,
      })
    ).toEqual({
      tier: 'wide-desktop',
      isSplit: true,
      isCompactLandscape: false,
      isDesktop: true,
      isWideDesktop: true,
      isThreePane: false,
    });

    expect(
      computeLayoutMode({
        split: true,
        compactLandscape: false,
        desktop: true,
        wideDesktop: true,
        threePane: true,
      })
    ).toEqual({
      tier: 'wide-desktop',
      isSplit: true,
      isCompactLandscape: false,
      isDesktop: true,
      isWideDesktop: true,
      isThreePane: true,
    });
  });

  it('forces CalendarMonthView always expanded without collapse handle when collapsible=false and respects custom rowHeight', () => {
    const view = mount(
      <CalendarMonthView
        tasks={[]}
        year={2026}
        monthIndex={10}
        selectedDateStr="2026-11-23"
        expanded={false}
        collapsible={false}
        rowHeight={42}
        onToggleExpanded={vi.fn()}
        onMonthChange={vi.fn()}
        onSelectDate={vi.fn()}
      />
    );
    mounted.push(view.unmount);

    expect(view.container.querySelector('button[aria-label="Expand calendar"]')).toBeNull();
    expect(view.container.querySelector('button[aria-label="Collapse calendar"]')).toBeNull();

    const dayButtons = Array.from(view.container.querySelectorAll<HTMLButtonElement>('button[data-date]'));
    expect(dayButtons.length).toBe(42);
    expect(dayButtons[0].style.height).toBe('42px');
  });

  it('renders CustomOffCalendarView as two columns when both timed sections and Soon have tasks and falls back to stacked when one is empty', () => {
    const periodic = makeTask('p-1', 'Replace filter', {
      recurrence: {
        type: 'after_completion',
        intervalValue: 2,
        maxIntervalValue: 4,
        intervalUnit: 'weeks',
      },
    });
    const oneTime = makeTask('o-1', 'Buy lightbulbs');

    const twoColView = mount(
      <CustomOffCalendarView
        overdueTasks={[]}
        recurringTasks={[periodic]}
        soonTasks={[oneTime]}
        completedTasks={[]}
        todayDateStr="2026-11-23"
        showDetails={false}
        collapsedGroups={{}}
        layoutMode="two-column"
        onToggleGroup={vi.fn()}
        onReorderSoon={vi.fn()}
        onSelect={vi.fn()}
        onComplete={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
      />
    );
    mounted.push(twoColView.unmount);

    const twoColRoot = twoColView.container.querySelector('[data-testid="tasks-off-calendar-view"]');
    expect(twoColRoot?.getAttribute('data-layout')).toBe('two-column');
    expect(twoColRoot?.className).toContain('grid-cols-2');

    const singleColView = mount(
      <CustomOffCalendarView
        overdueTasks={[]}
        recurringTasks={[]}
        soonTasks={[oneTime]}
        completedTasks={[]}
        todayDateStr="2026-11-23"
        showDetails={false}
        collapsedGroups={{}}
        layoutMode="two-column"
        onToggleGroup={vi.fn()}
        onReorderSoon={vi.fn()}
        onSelect={vi.fn()}
        onComplete={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
      />
    );
    mounted.push(singleColView.unmount);

    const singleColRoot = singleColView.container.querySelector('[data-testid="tasks-off-calendar-view"]');
    expect(singleColRoot?.getAttribute('data-layout')).toBe('stacked');
  });

  it('renders QuickAddSheet as a docked drawer without fullscreen inset-0 on long notes, supports Ctrl+Enter save, and exposes Delete', async () => {
    const onSave = vi.fn().mockResolvedValue(true);
    const onRequestDelete = vi.fn();
    const existing = makeTask('t-edit', 'Service furnace', {
      notes: 'Line 1\nLine 2\n' + 'x'.repeat(120),
    });

    const view = mount(
      <QuickAddSheet
        isOpen={true}
        presentation="drawer"
        initialTask={existing}
        onSave={onSave}
        onClose={vi.fn()}
        onRequestDelete={onRequestDelete}
      />
    );
    mounted.push(view.unmount);

    const drawer = view.container.querySelector<HTMLElement>('[data-testid="quick-add-sheet"]');
    expect(drawer).toBeTruthy();
    expect(drawer?.getAttribute('data-presentation')).toBe('drawer');
    expect(drawer?.className).not.toContain('inset-0');

    const deleteBtn = Array.from(drawer!.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
      b.textContent?.includes('Delete')
    );
    expect(deleteBtn).toBeTruthy();
    act(() => {
      deleteBtn!.click();
    });
    expect(onRequestDelete).toHaveBeenCalledWith(existing);

    const desc = drawer!.querySelector<HTMLTextAreaElement>('textarea[aria-label="Description"]')!;
    await act(async () => {
      desc.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true })
      );
    });
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ id: 't-edit', title: 'Service furnace' }));
  });

  it('invokes TaskCard hover action buttons without activating row selection', () => {
    const task = makeTask('t-hover', 'Water plants', {
      dueAt: '2026-11-23',
      recurrence: { type: 'fixed_interval', intervalValue: 1, intervalUnit: 'weeks' },
    });
    const onSelect = vi.fn();
    const onRequestChangeDate = vi.fn();
    const onRequestSkipOccurrence = vi.fn();
    const onRequestDelete = vi.fn();

    const view = mount(
      <TaskCard
        task={task}
        onComplete={vi.fn()}
        onSelect={onSelect}
        onRequestChangeDate={onRequestChangeDate}
        onRequestSkipOccurrence={onRequestSkipOccurrence}
        onRequestDelete={onRequestDelete}
      />
    );
    mounted.push(view.unmount);

    const hoverBox = view.container.querySelector<HTMLElement>('[data-testid="task-hover-actions"]')!;
    expect(hoverBox).toBeTruthy();
    expect(hoverBox.className).toContain('absolute');

    act(() => {
      hoverBox.querySelector<HTMLButtonElement>('[data-hover-action="date"]')!.click();
      hoverBox.querySelector<HTMLButtonElement>('[data-hover-action="skip"]')!.click();
      hoverBox.querySelector<HTMLButtonElement>('[data-hover-action="delete"]')!.click();
    });

    expect(onRequestChangeDate).toHaveBeenCalledTimes(1);
    expect(onRequestSkipOccurrence).toHaveBeenCalledWith(task);
    expect(onRequestDelete).toHaveBeenCalledWith(task);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('renders SettingsPage in 2-pane mode on split/desktop defaulting root to General and switching categories', () => {
    stubMatchMedia((q) => q === MEDIA_SPLIT || q === MEDIA_DESKTOP);

    const view = mount(
      <SettingsPage
        isOpen={true}
        initialPage="root"
        onClose={vi.fn()}
        tasks={[]}
        syncStatus={{
          phase: 'idle',
          lastSyncedAt: null,
          lastError: null,
          account: null,
        }}
        onSyncStatusChange={vi.fn()}
      />
    );
    mounted.push(view.unmount);

    const root = view.container.querySelector('[data-testid="settings-page"]');
    expect(root?.getAttribute('data-settings-layout')).toBe('two-pane');
    expect(root?.getAttribute('data-settings-page')).toBe('general');

    const labels = Array.from(view.container.querySelectorAll('label')).map((l) => l.textContent?.trim());
    expect(labels).toEqual(
      expect.arrayContaining(['Theme', 'New task placement', 'New task date', 'Week starts on', 'Hemisphere (for seasons)'])
    );
    expect(view.container.querySelectorAll('select')).toHaveLength(5);

    const nav = view.container.querySelector('nav[aria-label="Settings categories"]')!;
    const navButtons = Array.from(nav.querySelectorAll<HTMLButtonElement>('button')).map((b) =>
      b.textContent?.trim()
    );
    expect(navButtons).toEqual(['Preferences', 'Account', 'Backup', 'Advanced', 'Keyboard shortcuts']);
    expect(nav.textContent).not.toContain('Help & Feedback');
    expect(nav.nextElementSibling?.textContent).not.toContain('Preferences');

    const accountBtn = Array.from(nav.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
      b.textContent?.trim() === 'Account'
    )!;
    act(() => {
      accountBtn.click();
    });

    expect(root?.getAttribute('data-settings-page')).toBe('account');
    expect(view.container.textContent).toContain('Sign in with Google');
    expect(view.container.textContent).not.toContain('Last synced');
    expect(view.container.textContent).not.toContain('Google Drive sync');
    expect(view.container.textContent).not.toContain('Private Drive AppData folder');
    expect(view.container.textContent).not.toContain('Background sync');

    const clickNav = (label: string) => {
      const button = Array.from(nav.querySelectorAll<HTMLButtonElement>('button')).find(
        (b) => b.textContent?.trim() === label
      )!;
      act(() => {
        button.click();
      });
    };

    clickNav('Backup');
    expect(root?.getAttribute('data-settings-page')).toBe('backup');
    expect(nav.nextElementSibling?.textContent).not.toContain('JSON Backup');
    expect(view.container.textContent).toContain('Export JSON backup');
    expect(view.container.textContent).not.toContain('Clear all current data');
    expect(view.container.textContent).not.toContain('Copy Diagnostics Report');

    clickNav('Advanced');
    expect(root?.getAttribute('data-settings-page')).toBe('advanced');
    expect(view.container.querySelector('h2')).toBeNull();
    expect(view.container.textContent).not.toContain('Background sync');
    expect(view.container.textContent).not.toContain('Clean Up Storage');
    expect(view.container.textContent).toContain('Clear all current data');
    expect(view.container.textContent).toContain('Copy Diagnostics Report');
    expect(view.container.textContent).not.toContain('Repair & Deduplicate Tasks');
    expect(view.container.textContent).not.toContain('Export JSON backup');

    clickNav('Keyboard shortcuts');
    expect(root?.getAttribute('data-settings-page')).toBe('shortcuts');
    expect(nav.nextElementSibling?.textContent).not.toContain('Keyboard shortcuts');
    expect(view.container.textContent).toContain('New task');
    expect(view.container.textContent).not.toContain('New task (capture)');
    const kbdTexts = Array.from(view.container.querySelectorAll('kbd')).map((el) => el.textContent?.trim());
    expect(kbdTexts).toContain('n');
    expect(kbdTexts).not.toContain('n / c');
    expect(kbdTexts).toContain('1');
    expect(kbdTexts).toContain('2');
    expect(kbdTexts).not.toContain('1 / 2');
    expect(kbdTexts).toContain('[');
    expect(kbdTexts).toContain(']');
    expect(kbdTexts).not.toContain('[ / ]');
    expect(view.container.textContent).not.toContain('Tasks / Recurring');
    expect(view.container.querySelector('[aria-label="Close shortcuts"]')).toBeNull();
  });

  it('supports RecurringTasksView category filter pills and hides Back button when embedded', () => {
    const fixedTask = makeTask('f-1', 'Daily pill', {
      dueAt: '2026-11-23',
      recurrence: { type: 'fixed_interval', intervalValue: 1, intervalUnit: 'days' },
    });
    const approxTask = makeTask('a-1', 'Clean filter', {
      recurrence: {
        type: 'after_completion',
        intervalValue: 2,
        maxIntervalValue: 3,
        intervalUnit: 'weeks',
      },
    });
    const annualTask = makeTask('y-1', 'Winterize hose', {
      recurrence: {
        type: 'annual_window',
        intervalValue: 1,
        intervalUnit: 'years',
        annualWindows: [{ startMonth: 10, startDay: 1, endMonth: 11, endDay: 15 }],
      },
    });

    const view = mount(
      <RecurringTasksView
        tasks={[fixedTask, approxTask, annualTask]}
        showDetails={false}
        embedded={true}
        onClose={vi.fn()}
        onComplete={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
      />
    );
    mounted.push(view.unmount);

    expect(view.container.querySelector('button[aria-label="Back"]')).toBeNull();

    const list = view.container.querySelector('[data-testid="recurring-tasks-view"]')!;
    const titles = () =>
      Array.from(list.querySelectorAll('[data-testid="task-title"]')).map((el) => el.textContent);

    expect(titles()).toHaveLength(3);

    const filterGroup = view.container.querySelector('[role="group"][aria-label="Filter recurring tasks"]')!;
    const clickFilter = (label: string) => {
      const btn = Array.from(filterGroup.querySelectorAll<HTMLButtonElement>('button')).find(
        (b) => b.textContent === label
      )!;
      act(() => btn.click());
    };

    clickFilter('Fixed');
    expect(titles()).toEqual(['Daily pill']);

    clickFilter('Approx');
    expect(titles()).toEqual(['Clean filter']);

    clickFilter('Yearly');
    expect(titles()).toEqual(['Winterize hose']);

    clickFilter('All');
    expect(titles()).toHaveLength(3);
  });

  it('mounts 3-pane dashboard with sidebar on wide-desktop and 2-pane split on compact-landscape without overwriting portrait calendar pref', () => {
    localStorage.setItem(CALENDAR_EXPANDED_STORAGE_KEY, 'week');
    const todayStr = formatDate(new Date());
    mockDbState.tasks = [
      makeTask('d-1', 'Today task', { dueAt: todayStr }),
      makeTask('u-1', 'Undated task'),
    ];

    // 1. Wide Desktop (1440px+) -> 3-pane dashboard + sidebar + docked drawer on capture
    stubMatchMedia(
      (q) =>
        q === MEDIA_SPLIT ||
        q === MEDIA_DESKTOP ||
        q === MEDIA_WIDE_DESKTOP ||
        q === MEDIA_THREE_PANE
    );

    const wideView = mount(<App />);
    mounted.push(wideView.unmount);

    const threePane = wideView.container.querySelector('[data-testid="calendar-three-pane"]');
    expect(wideView.container.querySelector('[data-testid="desktop-sidebar"]')).toBeTruthy();
    expect(threePane).toBeTruthy();
    const todayPane = threePane!.querySelector('section[aria-label="Selected day tasks"]');
    const undatedPane = threePane!.querySelector('section[aria-label="Soon tasks"]');
    expect(todayPane).toBeTruthy();
    expect(undatedPane).toBeTruthy();
    expect(todayPane!.querySelector('button[aria-label="More options"]')).toBeNull();
    expect(undatedPane!.querySelector('button[aria-label="More options"]')).toBeTruthy();
    expect(undatedPane!.querySelector('h2')?.textContent).toBe('Soon');
    expect(undatedPane!.querySelector('h2')?.parentElement?.textContent?.trim()).toBe('Soon');
    const monthPane = threePane!.querySelector('section[aria-label="Calendar month"]');
    expect(monthPane?.textContent).not.toMatch(/tasks? scheduled/);
    expect(monthPane?.textContent).not.toMatch(/\d+ overdue/);
    expect(monthPane?.textContent).not.toMatch(/\d+ completed/);
    expect(undatedPane!.querySelector('button[aria-label="Open full Tasks view"]')).toBeNull();
    for (const pane of [todayPane!, undatedPane!]) {
      expect(pane.className).toContain('flex-1');
      expect(pane.className).toContain('min-w-0');
      expect(pane.className).not.toContain('max-w-');
    }
    expect(wideView.container.textContent).toContain('Today task');
    expect(wideView.container.textContent).toContain('Undated task');
    // Portrait preference remains 'week' (false)
    expect(readStoredCalendarExpanded()).toBe(false);

    // Clicking lower-right Add task FAB opens docked drawer; sidebar has no New task button
    const sidebar = wideView.container.querySelector('[data-testid="desktop-sidebar"]')!;
    expect(sidebar.querySelector('button[aria-label="New task"]')).toBeNull();
    const fabBtn = wideView.container.querySelector<HTMLButtonElement>('button[aria-label="Add task"]')!;
    expect(fabBtn).toBeTruthy();
    expect(sidebar.textContent).toContain('Calendar');
    expect(sidebar.textContent).toContain('Soon');
    expect(sidebar.textContent).toContain('Someday');
    expect(sidebar.textContent).toContain('Recurring');
    expect(sidebar.textContent).toContain('Custom');
    expect(sidebar.textContent).toContain('Update App');

    // Signed-out left sidebar includes Sign in above Shortcuts and opens Account settings directly
    const sidebarButtons = Array.from(sidebar.querySelectorAll<HTMLButtonElement>('button'));
    const signInBtnIdx = sidebarButtons.findIndex((b) => b.textContent?.trim() === 'Sign in');
    const shortcutsBtnIdx = sidebarButtons.findIndex((b) => b.textContent?.includes('Shortcuts'));
    expect(signInBtnIdx).toBeGreaterThan(-1);
    expect(signInBtnIdx).toBeLessThan(shortcutsBtnIdx);
    act(() => {
      sidebarButtons[signInBtnIdx].click();
    });
    const accountSettings = wideView.container.querySelector('[data-testid="settings-page"]');
    expect(accountSettings?.getAttribute('data-settings-page')).toBe('account');
    act(() => {
      accountSettings?.querySelector<HTMLButtonElement>('button[aria-label="Close settings"]')?.click();
    });
    expect(wideView.container.querySelector('[data-testid="settings-page"]')).toBeNull();

    // No redundant Add buttons in 3-pane Tasks headers
    const hasButtonWithText = (root: Element, text: string) =>
      Array.from(root.querySelectorAll('button')).some((b) => b.textContent?.trim() === text);
    expect(hasButtonWithText(todayPane!, 'Add')).toBe(false);
    expect(hasButtonWithText(undatedPane!, 'Add')).toBe(false);
    expect(undatedPane!.querySelector('button[aria-label="Add undated task"]')).toBeNull();

    act(() => {
      fabBtn.click();
    });
    const calendarDrawer = wideView.container.querySelector('[data-testid="quick-add-sheet"]');
    expect(calendarDrawer?.getAttribute('data-presentation')).toBe('drawer');
    expect(calendarDrawer?.querySelector('button[aria-label="Date"]')?.textContent).toContain('Today');
    expect(wideView.container.querySelector('button[aria-label="Add task"]')).toBeNull();
    act(() => {
      calendarDrawer?.querySelector<HTMLButtonElement>('button[aria-label="Close"]')?.click();
    });
    expect(wideView.container.querySelector('[data-testid="quick-add-sheet"]')).toBeNull();
    expect(wideView.container.querySelector('button[aria-label="Add task"]')).toBeTruthy();

    // Switching to Recurring view on desktop shows desktop overflow menu and keeps lower-right Add task FAB
    const sidebarRecurringBtn = Array.from(sidebar.querySelectorAll<HTMLButtonElement>('button')).find(
      (b) => b.textContent?.includes('Recurring')
    )!;
    act(() => {
      sidebarRecurringBtn.click();
    });
    expect(wideView.container.querySelector('[data-testid="recurring-tasks-view"]')).toBeTruthy();
    const recurringHeader = wideView.container.querySelector('header');
    expect(recurringHeader).toBeTruthy();
    expect(hasButtonWithText(recurringHeader!, 'Add task')).toBe(false);
    expect(recurringHeader!.querySelector('button[aria-label="More options"]')).toBeTruthy();

    // Switch back to Calendar so activeView returns to 'calendar' for subsequent mounts
    const sidebarCalendarBtn = Array.from(sidebar.querySelectorAll<HTMLButtonElement>('button')).find(
      (b) => b.textContent?.includes('Calendar')
    )!;
    act(() => {
      sidebarCalendarBtn.click();
    });

    wideView.unmount();

    // 2. Narrow Desktop -> 2-pane Calendar + icon sidebar, no redundant Add button in selected-day header
    vi.restoreAllMocks();
    stubMatchMedia((q) => q === MEDIA_SPLIT || q === MEDIA_DESKTOP);

    const narrowDesktopView = mount(<App />);
    mounted.push(narrowDesktopView.unmount);

    const narrowSidebar = narrowDesktopView.container.querySelector('[data-testid="desktop-sidebar"]')!;
    expect(narrowSidebar.querySelector('button[aria-label="New task"]')).toBeNull();
    expect(narrowDesktopView.container.querySelector('button[aria-label="Add task"]')).toBeTruthy();
    const narrowSelectedDayPane = narrowDesktopView.container.querySelector(
      'section[aria-label="Selected day tasks"]'
    )!;
    expect(narrowSelectedDayPane).toBeTruthy();
    expect(narrowSelectedDayPane.querySelector('button[aria-label="More options"]')).toBeTruthy();
    expect(hasButtonWithText(narrowSelectedDayPane, 'Add')).toBe(false);

    narrowDesktopView.unmount();

    // 3. Compact Landscape -> 2-pane split without sidebar, with NavigationDrawer
    vi.restoreAllMocks();
    stubMatchMedia((q) => q === MEDIA_SPLIT || q === MEDIA_COMPACT_LANDSCAPE);

    const landscapeView = mount(<App />);
    mounted.push(landscapeView.unmount);

    expect(landscapeView.container.querySelector('[data-testid="desktop-sidebar"]')).toBeNull();
    expect(landscapeView.container.querySelector('[data-testid="calendar-split-pane"]')).toBeTruthy();
    expect(readStoredCalendarExpanded()).toBe(false);

    const menuBtn = landscapeView.container.querySelector<HTMLButtonElement>('button[aria-label="Open menu"]')!;
    expect(menuBtn).toBeTruthy();
    act(() => {
      menuBtn.click();
    });
    const navDrawer = landscapeView.container.querySelector('[data-testid="navigation-drawer"]');
    expect(navDrawer).toBeTruthy();
    for (const label of ['Calendar', 'Soon', 'Someday', 'Recurring', 'Custom', 'Search', 'Sign in', 'Update App', 'Settings']) {
      expect(navDrawer!.textContent).toContain(label);
    }
    const drawerNavLabels = Array.from(
      navDrawer!.querySelectorAll<HTMLButtonElement>('nav button')
    ).map((b) => b.textContent?.trim());
    expect(drawerNavLabels).toEqual(['Calendar', 'Soon', 'Someday', 'Recurring', 'Custom', 'Search']);
    const drawerSignInBtn = Array.from(navDrawer!.querySelectorAll<HTMLButtonElement>('button')).find(
      (b) => b.textContent?.trim() === 'Sign in'
    )!;
    act(() => {
      drawerSignInBtn.click();
    });
    expect(landscapeView.container.querySelector('[data-testid="navigation-drawer"]')).toBeNull();
    const drawerAccountSettings = landscapeView.container.querySelector('[data-testid="settings-page"]');
    expect(drawerAccountSettings?.getAttribute('data-settings-page')).toBe('account');
    act(() => {
      drawerAccountSettings?.querySelector<HTMLButtonElement>('button[aria-label="Close settings"]')?.click();
    });
    expect(landscapeView.container.querySelector('[data-testid="settings-page"]')).toBeNull();

    // Reopen drawer and navigate to Recurring
    act(() => {
      landscapeView.container.querySelector<HTMLButtonElement>('button[aria-label="Open menu"]')!.click();
    });
    const drawerRecurringBtn = Array.from(
      landscapeView.container
        .querySelector('[data-testid="navigation-drawer"]')!
        .querySelectorAll<HTMLButtonElement>('button')
    ).find((b) => b.textContent?.includes('Recurring'))!;
    act(() => {
      drawerRecurringBtn.click();
    });
    expect(landscapeView.container.querySelector('[data-testid="navigation-drawer"]')).toBeNull();
    expect(landscapeView.container.querySelector('[data-testid="recurring-tasks-view"]')).toBeTruthy();
    // Reset activeView back to 'calendar'
    act(() => {
      landscapeView.container.querySelector<HTMLButtonElement>('button[aria-label="Open menu"]')!.click();
    });
    const drawerCalendarBtn = Array.from(
      landscapeView.container
        .querySelector('[data-testid="navigation-drawer"]')!
        .querySelectorAll<HTMLButtonElement>('button')
    ).find((b) => b.textContent?.includes('Calendar'))!;
    act(() => {
      drawerCalendarBtn.click();
    });
    expect(landscapeView.container.querySelector('[data-testid="calendar-split-pane"]')).toBeTruthy();

    landscapeView.unmount();

    // 4. 1280-1439px keeps expanded sidebar in 2-pane Tasks; 1440px+ enables 3-pane Tasks with 42px calendar rows; pure Calendar 2-pane uses 56px rows
    vi.restoreAllMocks();
    stubMatchMedia((q) => q === MEDIA_SPLIT || q === MEDIA_DESKTOP || q === MEDIA_WIDE_DESKTOP);
    localStorage.setItem('tempo_active_view', 'tasks');
    localStorage.setItem('tempo_active_view_tasks_v1', '1');

    const midWideView = mount(<App />);
    mounted.push(midWideView.unmount);
    expect(midWideView.container.querySelector('[data-testid="calendar-three-pane"]')).toBeNull();
    expect(midWideView.container.querySelector('[data-testid="calendar-split-pane"]')).toBeTruthy();
    expect(midWideView.container.querySelector('[data-testid="desktop-sidebar"]')?.className).toContain('w-[192px]');
    midWideView.unmount();

    vi.restoreAllMocks();
    stubMatchMedia(
      (q) =>
        q === MEDIA_SPLIT ||
        q === MEDIA_DESKTOP ||
        q === MEDIA_WIDE_DESKTOP ||
        q === MEDIA_THREE_PANE
    );

    const desktopCalView = mount(<App />);
    mounted.push(desktopCalView.unmount);
    const threePaneMonthPane = desktopCalView.container.querySelector<HTMLElement>(
      '[data-testid="calendar-three-pane"] section[aria-label="Calendar month"]'
    );
    expect(threePaneMonthPane?.className).toContain('w-[360px]');
    expect(threePaneMonthPane?.className).toContain('2xl:w-[380px]');
    const monthTitleBtn = Array.from(threePaneMonthPane?.querySelectorAll('button') ?? []).find((b) =>
      b.className.includes('desktop:text-[18px]')
    );
    expect(monthTitleBtn).toBeTruthy();
    const threePaneDayBtn = desktopCalView.container.querySelector<HTMLButtonElement>(
      '[data-testid="calendar-three-pane"] button[data-date]'
    );
    expect(threePaneDayBtn?.style.height).toBe('42px');

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '1', bubbles: true }));
    });
    const splitPane = desktopCalView.container.querySelector<HTMLElement>(
      '[data-testid="calendar-split-pane"]'
    );
    expect(splitPane).toBeTruthy();
    expect(splitPane?.className).toContain('desktop:grid-cols-[clamp(344px,42%,540px)_minmax(0,1fr)]');
    expect(splitPane?.className).toContain('wide-desktop:grid-cols-[clamp(360px,45%,600px)_minmax(0,1fr)]');
    const splitDayBtn = splitPane?.querySelector<HTMLButtonElement>('button[data-date]');
    expect(splitDayBtn?.style.height).toBe('56px');
  });
});
