// @vitest-environment happy-dom
import { mockDbState as dbMocks, notifyMockDbListeners } from './components/__tests__/mockAppDb';
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Task } from './types/task';
import { completionTimestampForDate } from './domain/dateUtils';
import { resetBottomBannerCoordinator } from './domain/bottomBannerCoordinator';
import { MEDIA_DESKTOP, MEDIA_SPLIT, MEDIA_WIDE_DESKTOP } from './hooks/useLayoutMode';
import { PREFS_STORAGE_KEY, resetPrefsCache } from './prefs/prefs';
import { App } from './App';
vi.mock('./hooks/useAutoSync', () => ({
  useAutoSync: () => ({
    status: { phase: 'idle', lastSyncedAt: null, lastError: null, account: null },
    syncNow: vi.fn(),
    scheduleSync: vi.fn(),
    refreshStatus: vi.fn(),
  }),
}));

vi.mock('./pwa/shareText', () => ({
  takeSharedText: vi.fn().mockResolvedValue(''),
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
describe('App', () => {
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
      notifyMockDbListeners();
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
      notifyMockDbListeners();
      return next;
    });
    dbMocks.softDeleteTask.mockImplementation(async (id: string) => {
      const idx = dbMocks.tasks.findIndex((t) => t.id === id);
      if (idx >= 0) {
        dbMocks.tasks[idx] = { ...dbMocks.tasks[idx], deletedAt: Date.now() };
        notifyMockDbListeners();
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

  it('App gates shortcuts behind open modals, hides duplicate desktop date subtitles, and offers Undo on Skip/Delete/Overdue Complete', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 28, 12, 0, 0));
    stubDesktopMatchMedia();

    const recurringToday = makeTask('rec-1', 'Monday standup prep', {
      dueAt: '2026-12-28',
      recurrence: {
        type: 'fixed_interval',
        intervalValue: 1,
        intervalUnit: 'weeks',
        weekdays: [1],
      },
    });
    const oneOffToday = makeTask('one-1', 'Buy milk', { dueAt: '2026-12-28' });
    const overdueOneOff = makeTask('ov-1', 'Overdue tax form', { dueAt: '2026-12-25' });
    dbMocks.tasks = [recurringToday, oneOffToday, overdueOneOff];

    const view = mount(<App />);
    mounted.push(view.unmount);

    // M: `?` opens Shortcuts; while open, `n` does not open QuickAddSheet; Esc closes Shortcuts
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: '?', bubbles: true, cancelable: true }));
    });
    expect(view.container.textContent).toContain('Shortcuts');
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', bubbles: true, cancelable: true }));
    });
    expect(view.container.querySelector('[data-testid="quick-add-sheet"]')).toBeNull();
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    expect(view.container.querySelector('button[aria-label="Close shortcuts"]')).toBeNull();

    // `c` no longer opens QuickAddSheet or gets prevented
    const cEvent = new KeyboardEvent('keydown', { key: 'c', bubbles: true, cancelable: true });
    act(() => {
      document.dispatchEvent(cEvent);
    });
    expect(cEvent.defaultPrevented).toBe(false);
    expect(view.container.querySelector('[data-testid="quick-add-sheet"]')).toBeNull();

    // Opening QuickAddSheet via `n` blocks `?` from opening Shortcuts
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', bubbles: true, cancelable: true }));
    });
    expect(view.container.querySelector('[data-testid="quick-add-sheet"]')).not.toBeNull();
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: '?', bubbles: true, cancelable: true }));
    });
    expect(view.container.querySelector('button[aria-label="Close shortcuts"]')).toBeNull();
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    expect(view.container.querySelector('[data-testid="quick-add-sheet"]')).toBeNull();

    // O: Desktop date heading does not repeat identical subtitle on same-year non-relative day, and appends year for 2027
    const dec30Btn = view.container.querySelector<HTMLButtonElement>('button[data-date="2026-12-30"]')!;
    act(() => dec30Btn.click());
    const selectedPane = view.container.querySelector<HTMLElement>('section[aria-label="Selected day tasks"]')!;
    const paneHeader = selectedPane.querySelector('header, div')!;
    const dec30Formatted = new Date(2026, 11, 30).toLocaleDateString(undefined, {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
    });
    expect(paneHeader.textContent!.split(dec30Formatted)).toHaveLength(2);

    const jan1Btn = view.container.querySelector<HTMLButtonElement>('button[data-date="2027-01-01"]')!;
    act(() => jan1Btn.click());
    expect(selectedPane.querySelector('div')!.textContent).toContain('2027');

    // Jump back to Today (Dec 28, 2026) for Skip / Delete / Overdue Complete Undo tests
    const dec28Btn = view.container.querySelector<HTMLButtonElement>('button[data-date="2026-12-28"]')!;
    act(() => dec28Btn.click());

    // T: Overdue Complete shows Undo toast and invokes uncompleteTask on Undo
    const overdueCard = Array.from(view.container.querySelectorAll<HTMLElement>('[data-testid="task-card"]')).find((c) =>
      c.textContent?.includes('Overdue tax form')
    )!;
    const overdueCheck = overdueCard.querySelector<HTMLButtonElement>('button[title="Complete"]')!;
    await act(async () => {
      overdueCheck.click();
    });
    let toast = document.body.querySelector<HTMLElement>('[data-testid="undo-toast"]');
    expect(toast).not.toBeNull();
    await act(async () => {
      Array.from(toast!.querySelectorAll<HTMLButtonElement>('button'))
        .find((b) => b.textContent?.trim() === 'Undo')!
        .click();
    });
    expect(dbMocks.uncompleteTask).toHaveBeenCalledWith('ov-1', '2026-12-25');

    // T: Skip Occurrence shows Undo toast and calls restoreTaskSnapshot
    const recCard = Array.from(view.container.querySelectorAll<HTMLElement>('[data-testid="task-card"]')).find((c) =>
      c.textContent?.includes('Monday standup prep')
    )!;
    act(() => {
      recCard.querySelector<HTMLButtonElement>('button[aria-label="Skip Occurrence"]')!.click();
    });
    const confirmSkipBtn = Array.from(view.container.querySelectorAll<HTMLButtonElement>('button')).find(
      (b) => b.textContent?.trim() === 'Skip Occurrence'
    )!;
    await act(async () => {
      confirmSkipBtn.click();
    });
    toast = document.body.querySelector<HTMLElement>('[data-testid="undo-toast"]');
    expect(toast).not.toBeNull();
    await act(async () => {
      Array.from(toast!.querySelectorAll<HTMLButtonElement>('button'))
        .find((b) => b.textContent?.trim() === 'Undo')!
        .click();
    });
    expect(dbMocks.restoreTaskSnapshot).toHaveBeenCalledTimes(1);

    // T: Delete confirms -> shows Undo toast -> Undo restores snapshot
    const oneCard = Array.from(view.container.querySelectorAll<HTMLElement>('[data-testid="task-card"]')).find((c) =>
      c.textContent?.includes('Buy milk')
    )!;
    act(() => {
      oneCard.querySelector<HTMLButtonElement>('button[aria-label="Delete"]')!.click();
    });
    const confirmDelBtn = Array.from(view.container.querySelectorAll<HTMLButtonElement>('button')).find(
      (b) => b.textContent?.trim() === 'Delete' && !b.getAttribute('aria-label')
    )!;
    await act(async () => {
      confirmDelBtn.click();
    });
    toast = document.body.querySelector<HTMLElement>('[data-testid="undo-toast"]');
    expect(toast).not.toBeNull();
    await act(async () => {
      Array.from(toast!.querySelectorAll<HTMLButtonElement>('button'))
        .find((b) => b.textContent?.trim() === 'Undo')!
        .click();
    });
    expect(dbMocks.restoreTaskSnapshot).toHaveBeenCalledTimes(2);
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
});
