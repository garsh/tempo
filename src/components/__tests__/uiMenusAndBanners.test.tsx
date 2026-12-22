// @vitest-environment happy-dom
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type Task } from '../../types/task';
import { completionTimestampForDate } from '../../domain/dateUtils';
import { resetBottomBannerCoordinator, useBottomBannerSlot } from '../../domain/bottomBannerCoordinator';
import { MEDIA_DESKTOP, MEDIA_SPLIT, MEDIA_WIDE_DESKTOP } from '../../hooks/useLayoutMode';
import { applyTheme } from '../../prefs/theme';
import { PREFS_STORAGE_KEY, resetPrefsCache } from '../../prefs/prefs';
import themeInitCode from '../../../public/theme-init.js?raw';

const dbMocks = vi.hoisted(() => ({
  tasks: [] as Task[],
  listeners: new Set<() => void>(),
  restoreTaskSnapshot: vi.fn(async () => undefined),
  completeTask: vi.fn<(id: string, dateStr?: string) => Promise<Task | null>>(async () => null),
  uncompleteTask: vi.fn<(id: string, dateStr?: string) => Promise<Task | null>>(async () => null),
  skipTaskOccurrence: vi.fn<(id: string, dateStr: string) => Promise<Task | null>>(async () => null),
  softDeleteTask: vi.fn<(id: string) => Promise<void>>(async () => undefined),
  unskipTaskOccurrence: vi.fn<(id: string, dateStr: string) => Promise<Task | null>>(async () => null),
}));

function notifyDbListeners() {
  for (const fn of dbMocks.listeners) fn();
}

vi.mock('../../db/schema', () => ({
  db: {
    tasks: {
      toArray: vi.fn(async () => [...dbMocks.tasks]),
      get: vi.fn(async (id: string) => dbMocks.tasks.find((t) => t.id === id)),
      put: vi.fn(async (task: Task) => {
        const idx = dbMocks.tasks.findIndex((t) => t.id === task.id);
        if (idx >= 0) dbMocks.tasks[idx] = task;
        else dbMocks.tasks.push(task);
        notifyDbListeners();
      }),
    },
  },
  initDatabase: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../../db/taskSave', () => ({
  saveTask: vi.fn(async () => undefined),
  setTaskEndOnDate: vi.fn(async () => undefined),
  softDeleteTask: dbMocks.softDeleteTask,
  stopRecurringTask: vi.fn(async () => null),
}));
vi.mock('../../db/taskReorder', () => ({
  reorderTasks: vi.fn(async () => undefined),
}));
vi.mock('../../db/taskCompletion', () => ({
  completeTask: dbMocks.completeTask,
  uncompleteTask: dbMocks.uncompleteTask,
  undoCompleteSoonTask: vi.fn(async () => null),
  logTaskCompletion: vi.fn(async () => undefined),
  removeTaskCompletion: vi.fn(async () => undefined),
  skipTaskOccurrence: dbMocks.skipTaskOccurrence,
  unskipTaskOccurrence: dbMocks.unskipTaskOccurrence,
  updateTaskCompletionDate: vi.fn(async () => null),
}));
vi.mock('../../db/taskMoveRecurring', () => ({
  moveRecurringOccurrenceOnly: vi.fn(async () => null),
  moveRecurringSeries: vi.fn(async () => null),
}));
vi.mock('../../db/taskSnapshot', () => ({
  restoreTaskSnapshot: dbMocks.restoreTaskSnapshot,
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
      const [tasks, setTasks] = React.useState<Task[]>(() => [...dbMocks.tasks]);
      React.useEffect(() => {
        const update = () => setTasks([...dbMocks.tasks]);
        dbMocks.listeners.add(update);
        update();
        return () => {
          dbMocks.listeners.delete(update);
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


import { App } from '../../App';
import { OverflowMenu } from '../menu/OverflowMenu';
import { UndoToast } from '../ui/UndoToast';
import { SyncReconnectPrompt } from '../SyncReconnectPrompt';
import { InstallPrompt } from '../InstallPrompt';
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
    rerender(next: ReactElement) {
      act(() => {
        root.render(next);
      });
    },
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

function stubDesktopMatchMedia() {
  return vi.spyOn(window, 'matchMedia').mockImplementation(
    (query: string) =>
      ({
        matches: query === MEDIA_SPLIT || query === MEDIA_DESKTOP || query === MEDIA_WIDE_DESKTOP,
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

describe('UI menus, banners, and undo persistence', () => {
  const mounted: Array<() => void> = [];

  beforeEach(() => {
    localStorage.clear();
    resetPrefsCache();
    resetBottomBannerCoordinator();
    dbMocks.tasks = [];
    dbMocks.listeners.clear();
    dbMocks.restoreTaskSnapshot.mockClear();
    dbMocks.uncompleteTask.mockClear();
    dbMocks.completeTask.mockImplementation(async (id: string, dateStr?: string) => {
      const idx = dbMocks.tasks.findIndex((t) => t.id === id);
      if (idx < 0) return null;
      const cur = dbMocks.tasks[idx];
      const next: Task = {
        ...cur,
        completedAt: cur.recurrence ? null : Date.now(),
        completionHistory: [
          ...cur.completionHistory,
          dateStr ? completionTimestampForDate(dateStr) : Date.now(),
        ],
      };
      dbMocks.tasks[idx] = next;
      notifyDbListeners();
      return next;
    });
    dbMocks.skipTaskOccurrence.mockImplementation(async (id: string, dateStr: string) => {
      const idx = dbMocks.tasks.findIndex((t) => t.id === id);
      if (idx < 0) return null;
      const cur = dbMocks.tasks[idx];
      const next: Task = {
        ...cur,
        skippedDates: [...(cur.skippedDates ?? []), dateStr],
      };
      dbMocks.tasks[idx] = next;
      notifyDbListeners();
      return next;
    });
    dbMocks.softDeleteTask.mockImplementation(async (id: string) => {
      const idx = dbMocks.tasks.findIndex((t) => t.id === id);
      if (idx >= 0) {
        dbMocks.tasks[idx] = { ...dbMocks.tasks[idx], deletedAt: Date.now() };
        notifyDbListeners();
      }
    });
    dbMocks.unskipTaskOccurrence.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    while (mounted.length > 0) {
      mounted.pop()!();
    }
    resetBottomBannerCoordinator();
    localStorage.removeItem(PREFS_STORAGE_KEY);
    resetPrefsCache();
    document.head.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.remove());
    delete document.documentElement.dataset.theme;
    document.body.replaceChildren();
  });


  it('OverflowMenu supports arrow keys, Home/End, maxHeight scroll clamping, and focus restoration on Escape', () => {
    const anchorBtn = document.createElement('button');
    anchorBtn.textContent = 'More';
    document.body.appendChild(anchorBtn);
    anchorBtn.focus();
    const anchorRect = new DOMRect(100, 100, 32, 32);

    const onClose = vi.fn();
    const view = mount(
      <OverflowMenu
        open={true}
        anchor={anchorRect}
        showDetails={false}
        hideCompleted={false}
        showOverdue={true}
        showUndated={true}
        onClose={onClose}
        onToggleDetails={vi.fn()}
        onToggleHideCompleted={vi.fn()}
        onToggleShowOverdue={vi.fn()}
        onToggleShowUndated={vi.fn()}
      />
    );
    mounted.push(view.unmount);

    const menu = view.container.querySelector<HTMLElement>('[role="menu"]')!;
    expect(menu.style.maxHeight).toBeTruthy();
    const items = Array.from(menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"], [role="menuitemcheckbox"]'));
    const enabledItems = items.filter((item) => !item.disabled);
    const undoItem = items.find((item) => item.dataset.testid === 'overflow-undo');
    expect(undoItem?.disabled).toBe(true);
    expect(undoItem?.textContent).toBe('Undo');
    expect(document.activeElement).toBe(enabledItems[0]);
    expect(document.activeElement).not.toBe(undoItem);

    act(() => {
      enabledItems[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
    });
    expect(document.activeElement).toBe(enabledItems[1]);

    act(() => {
      enabledItems[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true }));
    });
    expect(document.activeElement).toBe(enabledItems[enabledItems.length - 1]);

    act(() => {
      enabledItems[enabledItems.length - 1].dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })
      );
    });
    expect(document.activeElement).toBe(enabledItems[0]);

    act(() => {
      enabledItems[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }));
    });
    expect(document.activeElement).toBe(enabledItems[enabledItems.length - 1]);

    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(anchorBtn);
  });

  it('enables the More menu Undo row when a label is set', () => {
    const onUndo = vi.fn();
    const onClose = vi.fn();
    const view = mount(
      <OverflowMenu
        open={true}
        anchor={new DOMRect(100, 100, 32, 32)}
        showDetails={false}
        hideCompleted={false}
        showOverdue={false}
        showUndated={true}
        toggleMode="none"
        onClose={onClose}
        onToggleDetails={vi.fn()}
        onToggleHideCompleted={vi.fn()}
        onToggleShowOverdue={vi.fn()}
        onToggleShowUndated={vi.fn()}
        undoLabel='Deleted "Buy milk"'
        onUndo={onUndo}
      />
    );
    mounted.push(view.unmount);

    const items = Array.from(view.container.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'));
    const undoItem = items.find((item) => item.dataset.testid === 'overflow-undo')!;
    expect(undoItem.disabled).toBe(false);
    expect(undoItem.textContent).toBe('Undo · Deleted "Buy milk"');
    expect(items).toHaveLength(1);

    act(() => {
      undoItem.click();
    });
    expect(onUndo).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('renders OverflowMenu checkbox items for Tasks and Calendar modes with last-source guard', () => {
    const onClose = vi.fn();
    const onToggleDetails = vi.fn();
    const onToggleHideCompleted = vi.fn();
    const onToggleShowOverdue = vi.fn();
    const onToggleShowDated = vi.fn();
    const onToggleShowRecurring = vi.fn();
    const onToggleShowUndated = vi.fn();

    const view = mount(
      <OverflowMenu
        open={true}
        anchor={new DOMRect(100, 100, 32, 32)}
        showDetails={true}
        hideCompleted={false}
        showOverdue={false}
        showDated={true}
        showRecurring={true}
        showUndated={true}
        toggleMode="custom"
        onClose={onClose}
        onToggleDetails={onToggleDetails}
        onToggleHideCompleted={onToggleHideCompleted}
        onToggleShowOverdue={onToggleShowOverdue}
        onToggleShowDated={onToggleShowDated}
        onToggleShowRecurring={onToggleShowRecurring}
        onToggleShowUndated={onToggleShowUndated}
      />
    );
    mounted.push(view.unmount);

    const checkboxItems = Array.from(
      view.container.querySelectorAll<HTMLButtonElement>('[role="menuitemcheckbox"]')
    );
    expect(checkboxItems.map((el) => el.textContent?.trim())).toEqual([
      'Details',
      'Calendar',
      'Recurring',
      'Soon',
      'Overdue',
      'Completed',
    ]);
    expect(checkboxItems.map((el) => el.getAttribute('aria-checked'))).toEqual([
      'true',
      'true',
      'true',
      'true',
      'false',
      'true',
    ]);
    for (const el of checkboxItems) {
      expect(el.textContent).not.toMatch(/\b(Show|Hide)\b/);
    }
    expect(view.container.textContent).not.toContain('Search');
    expect(view.container.textContent).not.toContain('Update App');
    expect(view.container.textContent).not.toContain('Settings');

    act(() => checkboxItems[0].click());
    expect(onToggleDetails).toHaveBeenCalledTimes(1);
    act(() => checkboxItems[1].click());
    expect(onToggleShowDated).toHaveBeenCalledTimes(1);
    act(() => checkboxItems[2].click());
    expect(onToggleShowRecurring).toHaveBeenCalledTimes(1);
    act(() => checkboxItems[3].click());
    expect(onToggleShowUndated).toHaveBeenCalledTimes(1);
    act(() => checkboxItems[4].click());
    expect(onToggleShowOverdue).toHaveBeenCalledTimes(1);
    act(() => checkboxItems[5].click());
    expect(onToggleHideCompleted).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();

    // Only Soon left on -> Soon checkbox is disabled while others remain enabled
    view.rerender(
      <OverflowMenu
        open={true}
        anchor={new DOMRect(100, 100, 32, 32)}
        showDetails={false}
        hideCompleted={true}
        showOverdue={true}
        showDated={false}
        showRecurring={false}
        showUndated={true}
        toggleMode="custom"
        onClose={onClose}
        onToggleDetails={onToggleDetails}
        onToggleHideCompleted={onToggleHideCompleted}
        onToggleShowOverdue={onToggleShowOverdue}
        onToggleShowDated={onToggleShowDated}
        onToggleShowRecurring={onToggleShowRecurring}
        onToggleShowUndated={onToggleShowUndated}
      />
    );
    const rerenderedItems = Array.from(
      view.container.querySelectorAll<HTMLButtonElement>('[role="menuitemcheckbox"]')
    );
    expect(rerenderedItems.map((el) => el.getAttribute('aria-checked'))).toEqual([
      'false',
      'false',
      'false',
      'true',
      'true',
      'false',
    ]);
    expect(rerenderedItems[3].disabled).toBe(true);
    expect(rerenderedItems[1].disabled).toBe(false);

    // Pure Calendar mode omits Calendar/Recurring/Soon toggles
    view.rerender(
      <OverflowMenu
        open={true}
        anchor={new DOMRect(100, 100, 32, 32)}
        showDetails={true}
        hideCompleted={false}
        showOverdue={true}
        showUndated={true}
        toggleMode="calendar"
        onClose={onClose}
        onToggleDetails={onToggleDetails}
        onToggleHideCompleted={onToggleHideCompleted}
        onToggleShowOverdue={onToggleShowOverdue}
        onToggleShowUndated={onToggleShowUndated}
      />
    );
    const calItems = Array.from(
      view.container.querySelectorAll<HTMLButtonElement>('[role="menuitemcheckbox"]')
    );
    expect(calItems.map((el) => el.textContent?.trim())).toEqual([
      'Details',
      'Completed',
      'Overdue',
    ]);
  });

  it('bottomBannerCoordinator yields lower-priority banners in strict order (undo > pwa-update > sync-reconnect > install)', () => {
    function MockPwaBanner({ active }: { active: boolean }) {
      const allowed = useBottomBannerSlot('pwa-update', active);
      return allowed ? <div data-testid="mock-pwa-banner">Update ready</div> : null;
    }

    function BannerStack(props: { showUndo: boolean; showPwa: boolean; showSync: boolean }) {
      return (
        <div>
          <UndoToast
            toast={props.showUndo ? { id: 1, message: 'Completed task', offerUndo: true } : null}
            onDismiss={vi.fn()}
          />
          <MockPwaBanner active={props.showPwa} />
          <SyncReconnectPrompt
            authPrompt={props.showSync ? { reason: 'auth_required', dismissed: false } : null}
            onReconnect={vi.fn()}
            onDismiss={vi.fn()}
          />
          <InstallPrompt />
        </div>
      );
    }

    const view = mount(<BannerStack showUndo={true} showPwa={true} showSync={true} />);
    mounted.push(view.unmount);

    act(() => {
      const bip = new Event('beforeinstallprompt', { cancelable: true }) as Event & {
        prompt: () => Promise<void>;
        userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
      };
      bip.prompt = vi.fn().mockResolvedValue(undefined);
      bip.userChoice = Promise.resolve({ outcome: 'dismissed' });
      window.dispatchEvent(bip);
    });

    // Only Undo wins while all four are active
    expect(view.container.querySelector('[data-testid="undo-toast"]')).not.toBeNull();
    expect(view.container.querySelector('[data-testid="mock-pwa-banner"]')).toBeNull();
    expect(view.container.querySelector('[data-testid="sync-reconnect-prompt"]')).toBeNull();
    expect(view.container.textContent).not.toContain('Install Tempo');

    // Drop Undo -> PWA wins
    view.rerender(<BannerStack showUndo={false} showPwa={true} showSync={true} />);
    expect(view.container.querySelector('[data-testid="mock-pwa-banner"]')).not.toBeNull();
    expect(view.container.querySelector('[data-testid="sync-reconnect-prompt"]')).toBeNull();
    expect(view.container.textContent).not.toContain('Install Tempo');

    // Drop PWA -> SyncReconnect wins
    view.rerender(<BannerStack showUndo={false} showPwa={false} showSync={true} />);
    expect(view.container.querySelector('[data-testid="sync-reconnect-prompt"]')).not.toBeNull();
    expect(view.container.textContent).not.toContain('Install Tempo');

    // Drop SyncReconnect -> Install wins
    view.rerender(<BannerStack showUndo={false} showPwa={false} showSync={false} />);
    expect(view.container.textContent).toContain('Install Tempo');
  });

  it('keeps More-menu Undo after the toast hides, and refuses it after a later edit', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 28, 12, 0, 0));
    stubDesktopMatchMedia();

    dbMocks.tasks = [
      makeTask('one-1', 'Buy milk', { dueAt: '2026-12-28' }),
      makeTask('one-2', 'Buy eggs', { dueAt: '2026-12-28' }),
    ];

    const view = mount(<App />);
    mounted.push(view.unmount);
    await act(async () => {
      await Promise.resolve();
    });

    const moreButton = () => view.container.querySelector<HTMLButtonElement>('button[aria-label="More options"]')!;
    act(() => moreButton().click());
    expect(document.body.querySelector<HTMLButtonElement>('[data-testid="overflow-undo"]')?.disabled).toBe(true);
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });

    const confirmDelete = async (title: string) => {
      const card = Array.from(view.container.querySelectorAll<HTMLElement>('[data-testid="task-card"]')).find((c) =>
        c.textContent?.includes(title)
      );
      expect(card).toBeTruthy();
      act(() => {
        card!.querySelector<HTMLButtonElement>('button[aria-label="Delete"]')!.click();
      });
      const confirmDelBtn = Array.from(view.container.querySelectorAll<HTMLButtonElement>('button')).find(
        (b) => b.textContent?.trim() === 'Delete' && !b.getAttribute('aria-label')
      );
      expect(confirmDelBtn).toBeTruthy();
      await act(async () => {
        confirmDelBtn!.click();
      });
    };

    await confirmDelete('Buy milk');
    expect(document.body.querySelector('[data-testid="undo-toast"]')).not.toBeNull();
    await act(async () => {
      vi.advanceTimersByTime(5000);
    });
    expect(document.body.querySelector('[data-testid="undo-toast"]')).toBeNull();

    act(() => moreButton().click());
    const milkUndo = document.body.querySelector<HTMLButtonElement>('[data-testid="overflow-undo"]')!;
    expect(milkUndo.disabled).toBe(false);
    expect(milkUndo.textContent).toContain('Deleted "Buy milk"');
    await act(async () => {
      milkUndo.click();
    });
    expect(dbMocks.restoreTaskSnapshot).toHaveBeenCalledTimes(1);

    await confirmDelete('Buy eggs');
    const eggsIdx = dbMocks.tasks.findIndex((t) => t.id === 'one-2');
    dbMocks.tasks[eggsIdx] = { ...dbMocks.tasks[eggsIdx], updatedAt: dbMocks.tasks[eggsIdx].updatedAt + 50 };
    act(() => moreButton().click());
    const eggsUndo = document.body.querySelector<HTMLButtonElement>('[data-testid="overflow-undo"]')!;
    expect(eggsUndo.disabled).toBe(false);
    expect(eggsUndo.textContent).toContain('Deleted "Buy eggs"');
    await act(async () => {
      eggsUndo.click();
    });
    expect(dbMocks.restoreTaskSnapshot).toHaveBeenCalledTimes(1);
    const info = document.body.querySelector<HTMLElement>('[data-testid="undo-toast"]');
    expect(info?.textContent).toContain('Can\'t undo; "Buy eggs" changed');
    expect(Array.from(info?.querySelectorAll('button') ?? []).some((b) => b.textContent?.trim() === 'Undo')).toBe(false);
  });

  it('theme-init.js syncs theme-color metas early while preserving data-media so applyTheme("system") restores them', () => {
    const lightMeta = document.createElement('meta');
    lightMeta.name = 'theme-color';
    lightMeta.setAttribute('media', '(prefers-color-scheme: light)');
    lightMeta.content = '#f2f4f9';

    const darkMeta = document.createElement('meta');
    darkMeta.name = 'theme-color';
    darkMeta.setAttribute('media', '(prefers-color-scheme: dark)');
    darkMeta.content = '#000000';

    document.head.append(lightMeta, darkMeta);
    localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify({ theme: 'dark' }));

    new Function(themeInitCode)();

    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(lightMeta.getAttribute('data-media')).toBe('(prefers-color-scheme: light)');
    expect(darkMeta.getAttribute('data-media')).toBe('(prefers-color-scheme: dark)');
    expect(lightMeta.hasAttribute('media')).toBe(false);
    expect(darkMeta.hasAttribute('media')).toBe(false);
    expect(lightMeta.content).toBe('#000000');
    expect(darkMeta.content).toBe('#000000');

    applyTheme('system', document);
    expect(document.documentElement.dataset.theme).toBeUndefined();
    expect(lightMeta.getAttribute('media')).toBe('(prefers-color-scheme: light)');
    expect(darkMeta.getAttribute('media')).toBe('(prefers-color-scheme: dark)');
  });
});
