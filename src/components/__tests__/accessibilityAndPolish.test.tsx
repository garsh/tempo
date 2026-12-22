// @vitest-environment happy-dom
import { act, memo, useEffect, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type Task } from '../../types/task';
import indexHtml from '../../../index.html?raw';
import { CalendarMonthView } from '../CalendarMonthView';
import { DesktopSidebar } from '../shell/DesktopSidebar';
import { NavigationDrawer } from '../shell/NavigationDrawer';
import { TaskGroupHeader } from '../shell/TaskGroupHeader';
import { TaskCard } from '../TaskCard';
import { SwipeActionButton } from '../SwipeActionButton';
import { ConfirmDialog } from '../ui/Sheet';
import { DeleteConfirmDialog } from '../dialogs/DeleteConfirmDialog';
import { SkipOccurrenceDialog } from '../dialogs/SkipOccurrenceDialog';
import { ShortcutsHelpDialog } from '../dialogs/ShortcutsHelpDialog';
import { ChangeDatePicker } from '../dialogs/ChangeDatePicker';
import { ReorderableTaskList, type RowDragProps } from '../ReorderableTaskList';
import { ErrorBoundary } from '../ErrorBoundary';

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

describe('Accessibility, performance, and diagnostics', () => {
  const mounted: Array<() => void> = [];

  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    while (mounted.length > 0) {
      mounted.pop()!();
    }
    document.body.replaceChildren();
  });

  it('index.html allows user pinch-to-zoom', () => {
    expect(indexHtml).not.toContain('user-scalable=no');
    expect(indexHtml).not.toContain('maximum-scale=1.0');
    expect(indexHtml).toContain('width=device-width, initial-scale=1.0');
  });

  it('native <dialog> shells set initial focus, close on synthetic Escape and outside-bounds click, and set alertdialog role on ConfirmDialog', () => {
    const mockBounds = { left: 100, top: 100, right: 400, bottom: 300, width: 300, height: 200 };

    // 1. DeleteConfirmDialog
    const onDelClose = vi.fn();
    const delView = mount(
      <DeleteConfirmDialog
        isOpen={true}
        task={makeTask('d-1', 'Old task')}
        onClose={onDelClose}
        onConfirm={vi.fn()}
      />
    );
    mounted.push(delView.unmount);
    const delDialog = delView.container.querySelector<HTMLDialogElement>('dialog')!;
    expect(delDialog).not.toBeNull();
    expect(delDialog.open).toBe(true);
    expect(delDialog.hasAttribute('role')).toBe(false);
    expect(document.activeElement?.textContent).toBe('Cancel');
    delDialog.getBoundingClientRect = () => mockBounds as DOMRect;

    act(() => {
      delDialog.dispatchEvent(new PointerEvent('pointerdown', { clientX: 10, clientY: 10, bubbles: true }));
      delDialog.dispatchEvent(new PointerEvent('pointerup', { clientX: 10, clientY: 10, bubbles: true }));
    });
    expect(onDelClose).toHaveBeenCalledTimes(1);

    // 2. SkipOccurrenceDialog
    const onSkipClose = vi.fn();
    const skipView = mount(
      <SkipOccurrenceDialog
        isOpen={true}
        task={makeTask('s-1', 'Recycle', {
          dueAt: '2026-11-24',
          recurrence: { type: 'fixed_interval', intervalValue: 1, intervalUnit: 'weeks', weekdays: [2] },
        })}
        onClose={onSkipClose}
        onConfirm={vi.fn()}
      />
    );
    mounted.push(skipView.unmount);
    const skipDialog = skipView.container.querySelector<HTMLDialogElement>('dialog')!;
    expect(skipDialog.open).toBe(true);
    expect(document.activeElement?.textContent).toBe('Cancel');
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    expect(onSkipClose).toHaveBeenCalledTimes(1);

    // 3. ShortcutsHelpDialog
    const onHelpClose = vi.fn();
    const helpView = mount(<ShortcutsHelpDialog open={true} onClose={onHelpClose} />);
    mounted.push(helpView.unmount);
    const helpDialog = helpView.container.querySelector<HTMLDialogElement>('dialog')!;
    expect(helpDialog.open).toBe(true);
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Close shortcuts');
    const prevNextRow = Array.from(helpDialog.querySelectorAll('li')).find((li) =>
      li.textContent?.includes('Previous / Next period')
    )!;
    const prevNextKbds = Array.from(prevNextRow.querySelectorAll('kbd'));
    expect(prevNextKbds.map((k) => k.textContent?.trim())).toEqual(['[', ']']);
    expect(prevNextKbds[0].parentElement?.textContent).toBe('[]');
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    expect(onHelpClose).toHaveBeenCalledTimes(1);

    // 4. ConfirmDialog keeps role="alertdialog" on <dialog>
    const onConfirmCancel = vi.fn();
    const confirmView = mount(
      <ConfirmDialog
        open={true}
        title="Confirm action"
        confirmLabel="Proceed"
        onConfirm={vi.fn()}
        onCancel={onConfirmCancel}
      />
    );
    mounted.push(confirmView.unmount);
    const confirmDialog = confirmView.container.querySelector<HTMLDialogElement>('dialog[role="alertdialog"]')!;
    expect(confirmDialog).not.toBeNull();
    expect(confirmDialog.open).toBe(true);
    expect(document.activeElement?.textContent).toBe('Cancel');
  });

  it('CalendarMonthView hides collapsed off-week day buttons from tab order and adds full-date ARIA labels', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 10, 18, 12, 0, 0));
    const view = mount(
      <CalendarMonthView
        tasks={[
          makeTask('ov', 'Overdue bill', { dueAt: '2026-11-16' }),
          makeTask('fut', 'Upcoming checkup', { dueAt: '2026-11-20' }),
        ]}
        year={2026}
        monthIndex={10}
        selectedDateStr="2026-11-18"
        expanded={false}
        onToggleExpanded={vi.fn()}
        onSelectDate={vi.fn()}
        onMonthChange={vi.fn()}
      />
    );
    mounted.push(view.unmount);

    const dayButtons = Array.from(view.container.querySelectorAll<HTMLButtonElement>('button[data-date]'));
    expect(dayButtons).toHaveLength(42);

    const interactive = dayButtons.filter((b) => b.getAttribute('aria-hidden') !== 'true');
    const hidden = dayButtons.filter((b) => b.getAttribute('aria-hidden') === 'true');
    expect(interactive).toHaveLength(7);
    expect(hidden).toHaveLength(35);

    for (const h of hidden) {
      expect(h.tabIndex).toBe(-1);
      expect(h.getAttribute('aria-label')).toBeNull();
      expect(h.getAttribute('aria-pressed')).toBeNull();
    }

    const selectedBtn = interactive.find((b) => b.dataset.date === '2026-11-18')!;
    expect(selectedBtn.getAttribute('aria-pressed')).toBe('true');
    expect(selectedBtn.getAttribute('aria-label')).toContain('2026');

    const overdueBtn = interactive.find((b) => b.dataset.date === '2026-11-16')!;
    expect(overdueBtn.getAttribute('aria-label')).toContain('overdue tasks');

    const futureBtn = interactive.find((b) => b.dataset.date === '2026-11-20')!;
    expect(futureBtn.getAttribute('aria-label')).toContain('tasks scheduled');
  });

  it('DesktopSidebar collapsed rail, TaskCard checkbox, TaskGroupHeader, SwipeActionButton keyboard tooltip, and ChangeDatePicker expose proper ARIA', () => {
    const sidebarView = mount(
      <DesktopSidebar
        wide={false}
        activeNav="calendar"
        syncPhase="idle"
        onSelectCalendar={vi.fn()}
        onSelectSoon={vi.fn()}
        onSelectSomeday={vi.fn()}
        onSelectRecurring={vi.fn()}
        onSelectSearch={vi.fn()}
        onOpenShortcuts={vi.fn()}
        onSyncNow={vi.fn()}
        onUpdateApp={vi.fn()}
        onOpenSettings={vi.fn()}
      />
    );
    mounted.push(sidebarView.unmount);
    for (const label of ['Calendar', 'Soon', 'Someday', 'Recurring', 'Custom', 'Search', 'Shortcuts', 'Sync Now', 'Update App', 'Settings']) {
      expect(sidebarView.container.querySelector(`button[aria-label="${label}"]`)).not.toBeNull();
    }
    expect(sidebarView.container.querySelector('button[aria-label="New task"]')).toBeNull();
    expect(sidebarView.container.querySelector('button[aria-label="Sign in"]')).toBeNull();

    const onSignIn = vi.fn();
    const signedOutRailView = mount(
      <DesktopSidebar
        wide={false}
        activeNav="calendar"
        syncPhase="idle"
        isSignedIn={false}
        onSelectCalendar={vi.fn()}
        onSelectSoon={vi.fn()}
        onSelectSomeday={vi.fn()}
        onSelectRecurring={vi.fn()}
        onSelectSearch={vi.fn()}
        onSignIn={onSignIn}
        onOpenShortcuts={vi.fn()}
        onUpdateApp={vi.fn()}
        onOpenSettings={vi.fn()}
      />
    );
    mounted.push(signedOutRailView.unmount);
    const railButtons = Array.from(signedOutRailView.container.querySelectorAll('button')).map((b) =>
      b.getAttribute('aria-label')
    );
    expect(railButtons.indexOf('Sign in')).toBeGreaterThan(-1);
    expect(railButtons.indexOf('Sign in')).toBeLessThan(railButtons.indexOf('Shortcuts'));
    act(() => {
      signedOutRailView.container.querySelector<HTMLButtonElement>('button[aria-label="Sign in"]')?.click();
    });
    expect(onSignIn).toHaveBeenCalledTimes(1);

    const signedOutWideView = mount(
      <DesktopSidebar
        wide={true}
        activeNav="calendar"
        syncPhase="idle"
        isSignedIn={false}
        onSelectCalendar={vi.fn()}
        onSelectSoon={vi.fn()}
        onSelectSomeday={vi.fn()}
        onSelectRecurring={vi.fn()}
        onSelectSearch={vi.fn()}
        onSignIn={onSignIn}
        onOpenShortcuts={vi.fn()}
        onUpdateApp={vi.fn()}
        onOpenSettings={vi.fn()}
      />
    );
    mounted.push(signedOutWideView.unmount);
    const wideLabels = Array.from(signedOutWideView.container.querySelectorAll('button')).map(
      (b) => b.textContent?.trim() ?? ''
    );
    const signInIdx = wideLabels.findIndex((t) => t === 'Sign in');
    const shortcutsIdx = wideLabels.findIndex((t) => t.startsWith('Shortcuts'));
    expect(signInIdx).toBeGreaterThan(-1);
    expect(signInIdx).toBeLessThan(shortcutsIdx);

    const cardView = mount(
      <div>
        <TaskGroupHeader label="Today" collapsed={true} onToggle={vi.fn()} />
        <TaskCard
          task={makeTask('t-chk', 'Pay internet bill')}
          onComplete={vi.fn()}
          onSelect={vi.fn()}
        />
        <SwipeActionButton
          icon={<span>D</span>}
          label="Skip"
          explanation="Skip this date"
          colorClasses="bg-blue-600 text-white"
          onClick={vi.fn()}
        />
        <ChangeDatePicker testId="custom-date-picker" onSave={vi.fn()} />
      </div>
    );
    mounted.push(cardView.unmount);

    const groupBtn = cardView.container.querySelector<HTMLButtonElement>('button[aria-expanded]')!;
    expect(groupBtn.getAttribute('aria-expanded')).toBe('false');
    expect(groupBtn.textContent).toBe('Today');

    const checkbox = cardView.container.querySelector<HTMLButtonElement>('button[role="checkbox"]')!;
    expect(checkbox.getAttribute('aria-checked')).toBe('false');
    expect(checkbox.getAttribute('aria-label')).toBe('Complete "Pay internet bill"');

    const swipeBtn = cardView.container.querySelector<HTMLButtonElement>('button[aria-label="Skip"]')!;
    expect(swipeBtn.hasAttribute('title')).toBe(false);
    expect(swipeBtn.getAttribute('aria-description')).toBe('Skip this date');

    act(() => {
      swipeBtn.focus();
      swipeBtn.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    });
    const tooltip = document.body.querySelector<HTMLElement>('[data-testid="swipe-action-tooltip"]')!;
    expect(tooltip).not.toBeNull();
    expect(swipeBtn.getAttribute('aria-describedby')).toBe(tooltip.id);

    act(() => {
      swipeBtn.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    expect(document.body.querySelector('[data-testid="swipe-action-tooltip"]')).toBeNull();

    const dateInput = cardView.container.querySelector<HTMLInputElement>('[data-testid="custom-date-picker"]')!;
    expect(dateInput.getAttribute('aria-hidden')).toBe('true');
  });

  it('NavigationDrawer renders Sign in above Update App when signed out and hides it when signed in', () => {
    const onDrawerClose = vi.fn();
    const onDrawerSignIn = vi.fn();
    const signedOutDrawerView = mount(
      <NavigationDrawer
        open={true}
        activeNav="calendar"
        syncPhase="idle"
        isSignedIn={false}
        onClose={onDrawerClose}
        onSelectCalendar={vi.fn()}
        onSelectSoon={vi.fn()}
        onSelectSomeday={vi.fn()}
        onSelectRecurring={vi.fn()}
        onSelectSearch={vi.fn()}
        onSignIn={onDrawerSignIn}
        onUpdateApp={vi.fn()}
        onOpenSettings={vi.fn()}
      />
    );
    mounted.push(signedOutDrawerView.unmount);
    const drawerLabels = Array.from(signedOutDrawerView.container.querySelectorAll('button')).map(
      (b) => b.textContent?.trim() ?? ''
    );
    const drawerSignInIdx = drawerLabels.indexOf('Sign in');
    const drawerUpdateIdx = drawerLabels.indexOf('Update App');
    expect(drawerSignInIdx).toBeGreaterThan(-1);
    expect(drawerSignInIdx).toBeLessThan(drawerUpdateIdx);
    act(() => {
      Array.from(signedOutDrawerView.container.querySelectorAll('button'))[drawerSignInIdx].click();
    });
    expect(onDrawerClose).toHaveBeenCalledTimes(1);
    expect(onDrawerSignIn).toHaveBeenCalledTimes(1);

    const signedInDrawerView = mount(
      <NavigationDrawer
        open={true}
        activeNav="calendar"
        syncPhase="idle"
        isSignedIn={true}
        onClose={vi.fn()}
        onSelectCalendar={vi.fn()}
        onSelectSoon={vi.fn()}
        onSelectSomeday={vi.fn()}
        onSelectRecurring={vi.fn()}
        onSelectSearch={vi.fn()}
        onSignIn={vi.fn()}
        onUpdateApp={vi.fn()}
        onOpenSettings={vi.fn()}
      />
    );
    mounted.push(signedInDrawerView.unmount);
    const signedInDrawerLabels = Array.from(signedInDrawerView.container.querySelectorAll('button')).map(
      (b) => b.textContent?.trim() ?? ''
    );
    expect(signedInDrawerLabels).not.toContain('Sign in');
  });

  it('DesktopSidebar and NavigationDrawer render the Tempo app icon and enlarged typography', () => {
    const sidebarView = mount(
      <DesktopSidebar
        wide={true}
        activeNav="calendar"
        syncPhase="idle"
        isSignedIn={true}
        onSelectCalendar={vi.fn()}
        onSelectSoon={vi.fn()}
        onSelectSomeday={vi.fn()}
        onSelectRecurring={vi.fn()}
        onSelectSearch={vi.fn()}
        onOpenShortcuts={vi.fn()}
        onUpdateApp={vi.fn()}
        onOpenSettings={vi.fn()}
      />
    );
    mounted.push(sidebarView.unmount);

    const sidebar = sidebarView.container.querySelector<HTMLElement>('[data-testid="desktop-sidebar"]');
    expect(sidebar?.className).toContain('w-[192px] 2xl:w-[200px]');
    const sidebarIcon = sidebarView.container.querySelector<HTMLImageElement>('img[src="/tempo-icon.svg"]');
    expect(sidebarIcon).toBeTruthy();
    expect(sidebarIcon!.getAttribute('aria-hidden')).toBe('true');
    const sidebarBrand = Array.from(sidebarView.container.querySelectorAll('span')).find(
      (s) => s.textContent === 'Tempo'
    );
    expect(sidebarBrand?.className).toContain('text-[20px]');
    expect(sidebarView.container.textContent).not.toMatch(/^TTempo/);

    expect(sidebarView.container.querySelector('button[aria-label="New task"]')).toBeNull();
    const sidebarCalendarBtn = Array.from(sidebarView.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Calendar')
    );
    expect(sidebarCalendarBtn?.className).toContain('text-[16px]');
    const sidebarKbds = Array.from(sidebarView.container.querySelectorAll('kbd'));
    expect(sidebarKbds.map((k) => k.textContent?.trim())).toEqual(['1', '2', '3', '4', '5', '/', '?']);
    for (const kbd of sidebarKbds) {
      expect(kbd.className).toContain('text-[13px]');
      expect(kbd.className).toContain('kbd-key');
      expect(kbd.getAttribute('aria-hidden')).toBe('true');
    }
    expect(sidebarKbds[0].className).toContain('kbd-key-active');
    for (const inactiveKbd of sidebarKbds.slice(1)) {
      expect(inactiveKbd.className).not.toContain('kbd-key-active');
    }

    const drawerView = mount(
      <NavigationDrawer
        open={true}
        activeNav="calendar"
        syncPhase="idle"
        isSignedIn={true}
        onClose={vi.fn()}
        onSelectCalendar={vi.fn()}
        onSelectSoon={vi.fn()}
        onSelectSomeday={vi.fn()}
        onSelectRecurring={vi.fn()}
        onSelectSearch={vi.fn()}
        onUpdateApp={vi.fn()}
        onOpenSettings={vi.fn()}
      />
    );
    mounted.push(drawerView.unmount);

    const drawer = drawerView.container.querySelector<HTMLElement>('[data-testid="navigation-drawer"]');
    expect(drawer?.className).toContain('w-[min(228px,72vw)]');
    const drawerIcon = drawerView.container.querySelector<HTMLImageElement>('img[src="/tempo-icon.svg"]');
    expect(drawerIcon).toBeTruthy();
    expect(drawerIcon!.getAttribute('aria-hidden')).toBe('true');
    const drawerBrand = Array.from(drawerView.container.querySelectorAll('span')).find(
      (s) => s.textContent === 'Tempo'
    );
    expect(drawerBrand?.className).toContain('text-[22px]');
    const drawerCalendarBtn = Array.from(drawerView.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Calendar')
    );
    expect(drawerCalendarBtn?.className).toContain('text-[18px]');
    const drawerSettingsBtn = Array.from(drawerView.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Settings')
    );
    expect(drawerSettingsBtn?.className).toContain('text-[18px]');
  });

  it('ReorderableTaskList updates dragged row DOM transform imperatively without re-rendering siblings and keeps callback identities stable', () => {
    vi.useFakeTimers();
    const renderCounts: Record<string, number> = { a: 0, b: 0, c: 0 };
    const capturedCallbacks = new Map<string, { attachRow: RowDragProps['attachRow']; onDown: RowDragProps['onRowPointerDown'] }>();

    const MemoRow = memo(function MemoRow({
      task,
      attachRow,
      onRowPointerDown,
      isDragging,
      dragOffsetY,
    }: {
      task: Task;
      attachRow: RowDragProps['attachRow'];
      onRowPointerDown: RowDragProps['onRowPointerDown'];
      isDragging: boolean;
      dragOffsetY: number;
    }) {
      useEffect(() => {
        renderCounts[task.id] += 1;
        capturedCallbacks.set(task.id, { attachRow, onDown: onRowPointerDown });
      });
      return (
        <div
          data-row={task.id}
          ref={attachRow}
          onPointerDown={onRowPointerDown}
          style={isDragging ? { transform: `translateY(${dragOffsetY}px)` } : undefined}
        >
          {task.title}
        </div>
      );
    });

    const tasks = [
      makeTask('a', 'Task A'),
      makeTask('b', 'Task B'),
      makeTask('c', 'Task C'),
    ];
    const onReorder = vi.fn();
    const renderRow = (task: Task, dragProps: RowDragProps) => (
      <MemoRow
        key={task.id}
        task={task}
        attachRow={dragProps.attachRow}
        onRowPointerDown={dragProps.onRowPointerDown}
        isDragging={dragProps.isDragging}
        dragOffsetY={dragProps.dragOffsetY}
      />
    );

    const view = mount(
      <div data-testid="scrollport" style={{ overflowY: 'auto' }}>
        <ReorderableTaskList tasks={tasks} enabled={true} onReorder={onReorder} renderRow={renderRow} />
      </div>
    );
    mounted.push(view.unmount);

    const port = view.container.querySelector<HTMLElement>('[data-testid="scrollport"]')!;
    Object.defineProperty(port, 'clientHeight', { configurable: true, value: 80 });
    Object.defineProperty(port, 'scrollHeight', { configurable: true, value: 400 });

    const rowA = view.container.querySelector<HTMLElement>('[data-row="a"]')!;
    const rowB = view.container.querySelector<HTMLElement>('[data-row="b"]')!;
    const rowC = view.container.querySelector<HTMLElement>('[data-row="c"]')!;
    rowA.getBoundingClientRect = () => ({ top: 0, bottom: 50, height: 50, left: 0, right: 300, width: 300 } as DOMRect);
    rowB.getBoundingClientRect = () => ({ top: 50, bottom: 100, height: 50, left: 0, right: 300, width: 300 } as DOMRect);
    rowC.getBoundingClientRect = () => ({ top: 100, bottom: 150, height: 50, left: 0, right: 300, width: 300 } as DOMRect);

    const initialRefA = capturedCallbacks.get('a')!.attachRow;
    const initialDownA = capturedCallbacks.get('a')!.onDown;
    view.rerender(
      <div data-testid="scrollport" style={{ overflowY: 'auto' }}>
        <ReorderableTaskList tasks={tasks} enabled={true} onReorder={onReorder} renderRow={renderRow} />
      </div>
    );
    expect(capturedCallbacks.get('a')!.attachRow).toBe(initialRefA);
    expect(capturedCallbacks.get('a')!.onDown).toBe(initialDownA);

    act(() => {
      rowA.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 1, clientX: 10, clientY: 25, bubbles: true }));
      vi.advanceTimersByTime(350);
    });

    // Cross into downward tracking (targetIndex 0 -> 1 on first pixel), then verify subsequent
    // pixel moves update DOM transform imperatively without triggering React re-renders.
    act(() => {
      window.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, clientX: 10, clientY: 27, bubbles: true }));
    });
    const countsAfterSlotSet = { ...renderCounts };
    act(() => {
      window.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, clientX: 10, clientY: 32, bubbles: true }));
      window.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, clientX: 10, clientY: 38, bubbles: true }));
    });
    expect(rowA.style.transform).toBe('translateY(13px)');
    expect(renderCounts).toEqual(countsAfterSlotSet);

    act(() => {
      window.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, clientX: 10, clientY: 38, bubbles: true }));
    });
  });

  it('ErrorBoundary catches render errors, records diagnostics, and copies diagnostics payload', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });

    function Crasher(): ReactElement {
      throw new Error('Boom render failure');
    }

    const view = mount(
      <ErrorBoundary>
        <Crasher />
      </ErrorBoundary>
    );
    mounted.push(view.unmount);

    expect(view.container.textContent).toContain('Something went wrong');
    expect(view.container.textContent).toContain('Boom render failure');
    expect(view.container.textContent).toContain('Reload App');

    const copyBtn = Array.from(view.container.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
      b.textContent?.includes('Copy Diagnostics')
    )!;
    expect(copyBtn).toBeTruthy();

    await act(async () => {
      copyBtn.click();
    });
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText.mock.calls[0][0]).toContain('Boom render failure');
    expect(copyBtn.textContent).toContain('Copied Diagnostics');

    vi.unstubAllGlobals();
  });

  it('diagnostics flushes buffered events on pagehide and visibilitychange (hidden)', async () => {
    vi.resetModules();
    const diag = await import('../../domain/diagnostics');
    diag.initDiagnostics();

    diag.recordDiagEvent('test_before_pagehide', 'payload-1');
    expect(localStorage.getItem('tempo_diag_log_v1')).toBeNull();

    window.dispatchEvent(new Event('pagehide'));
    expect(localStorage.getItem('tempo_diag_log_v1')).toContain('payload-1');

    diag.recordDiagEvent('test_before_hidden', 'payload-2');
    const prevState = Object.getOwnPropertyDescriptor(document, 'visibilityState');
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    try {
      document.dispatchEvent(new Event('visibilitychange'));
      expect(localStorage.getItem('tempo_diag_log_v1')).toContain('payload-2');
    } finally {
      if (prevState) {
        Object.defineProperty(document, 'visibilityState', prevState);
      }
    }
  });

  it('TaskGroupHeader renders flush-left title before a far-right chevron that rotates when expanded', () => {
    const collapsedView = mount(
      <TaskGroupHeader label="Today" collapsed={true} onToggle={vi.fn()} />
    );
    mounted.push(collapsedView.unmount);

    const collapsedBtn = collapsedView.container.querySelector<HTMLButtonElement>('button[aria-expanded]')!;
    expect(collapsedBtn.getAttribute('aria-expanded')).toBe('false');
    expect(collapsedBtn.textContent).toBe('Today');
    expect(collapsedBtn.className).toContain('justify-between');
    expect(collapsedBtn.children[0]?.tagName.toLowerCase()).toBe('span');
    expect(collapsedBtn.children[1]?.tagName.toLowerCase()).toBe('svg');
    const collapsedIconClass = collapsedBtn.children[1]?.getAttribute('class') ?? '';
    expect(collapsedIconClass).not.toContain('rotate-180');

    const expandedView = mount(
      <TaskGroupHeader label="Completed" collapsed={false} onToggle={vi.fn()} />
    );
    mounted.push(expandedView.unmount);

    const expandedBtn = expandedView.container.querySelector<HTMLButtonElement>('button[aria-expanded]')!;
    expect(expandedBtn.getAttribute('aria-expanded')).toBe('true');
    expect(expandedBtn.textContent).toBe('Completed');
    expect(expandedBtn.className).toContain('justify-between');
    expect(expandedBtn.children[0]?.tagName.toLowerCase()).toBe('span');
    expect(expandedBtn.children[1]?.tagName.toLowerCase()).toBe('svg');
    const expandedIconClass = expandedBtn.children[1]?.getAttribute('class') ?? '';
    expect(expandedIconClass).toContain('rotate-180');
  });

  it('TaskGroupHeader renders a closed tray surface and count pill when collapsed with count', () => {
    const collapsedView = mount(
      <TaskGroupHeader label="Soon" count={4} collapsed={true} onToggle={vi.fn()} />
    );
    mounted.push(collapsedView.unmount);

    const collapsedBtn = collapsedView.container.querySelector<HTMLButtonElement>('button[aria-expanded]')!;
    expect(collapsedBtn.getAttribute('aria-label')).toBe('Soon (4)');
    expect(collapsedBtn.className).toContain('bg-elevated');
    expect(collapsedBtn.className).toContain('desktop:bg-field');
    expect(collapsedBtn.className).toContain('border-line');
    expect(collapsedBtn.className).not.toContain('border-transparent');
    const countPill = collapsedBtn.querySelector<HTMLElement>('[data-testid="task-group-count"]')!;
    expect(countPill.textContent).toBe('4');
    expect(countPill.className).toContain('bg-accent-hover');
    expect(countPill.className).toContain('text-white');
    expect(countPill.className).toContain('font-bold');

    const emptyView = mount(
      <TaskGroupHeader label="Today" count={0} collapsed={true} onToggle={vi.fn()} />
    );
    mounted.push(emptyView.unmount);

    const emptyPill = emptyView.container.querySelector<HTMLElement>('[data-testid="task-group-count"]')!;
    expect(emptyPill.textContent).toBe('0');
    expect(emptyPill.className).toContain('bg-secondary');
    expect(emptyPill.className).toContain('text-white');

    const overdueView = mount(
      <TaskGroupHeader label="Overdue" count={2} tone="overdue" collapsed={true} onToggle={vi.fn()} />
    );
    mounted.push(overdueView.unmount);

    const overduePill = overdueView.container.querySelector<HTMLElement>('[data-testid="task-group-count"]')!;
    expect(overduePill.textContent).toBe('2');
    expect(overduePill.className).toContain('bg-overdue');
    expect(overduePill.className).toContain('text-white');

    const expandedView = mount(
      <TaskGroupHeader label="Soon" count={4} collapsed={false} onToggle={vi.fn()} />
    );
    mounted.push(expandedView.unmount);

    const expandedBtn = expandedView.container.querySelector<HTMLButtonElement>('button[aria-expanded]')!;
    expect(expandedBtn.hasAttribute('aria-label')).toBe(false);
    expect(expandedBtn.querySelector('[data-testid="task-group-count"]')).toBeNull();
    expect(expandedBtn.className).toContain('border-transparent');
    expect(expandedBtn.className).not.toContain('border-line');
    expect(expandedBtn.className).not.toContain('bg-elevated');
  });

  it('DesktopSidebar and NavigationDrawer place Sync Now before Update App and show the syncing blue dot on Sync Now instead of Settings', () => {
    const onSidebarSync = vi.fn();
    const wideSidebar = mount(
      <DesktopSidebar
        wide={true}
        activeNav="calendar"
        syncPhase="idle"
        isSignedIn={true}
        onSelectCalendar={vi.fn()}
        onSelectSoon={vi.fn()}
        onSelectSomeday={vi.fn()}
        onSelectRecurring={vi.fn()}
        onSelectSearch={vi.fn()}
        onOpenShortcuts={vi.fn()}
        onSyncNow={onSidebarSync}
        onUpdateApp={vi.fn()}
        onOpenSettings={vi.fn()}
      />
    );
    mounted.push(wideSidebar.unmount);

    const wideLabels = Array.from(wideSidebar.container.querySelectorAll('button')).map(
      (b) => b.textContent?.trim() ?? ''
    );
    const syncIdx = wideLabels.indexOf('Sync Now');
    const updateIdx = wideLabels.indexOf('Update App');
    expect(syncIdx).toBeGreaterThan(-1);
    expect(syncIdx).toBe(updateIdx - 1);

    const wideSyncBtn = Array.from(wideSidebar.container.querySelectorAll<HTMLButtonElement>('button')).find(
      (b) => b.textContent?.trim() === 'Sync Now'
    )!;
    expect(wideSyncBtn.disabled).toBe(false);
    act(() => {
      wideSyncBtn.click();
    });
    expect(onSidebarSync).toHaveBeenCalledTimes(1);

    // Syncing state: blue dot moves to Sync Now and Settings has no dot; button is disabled
    wideSidebar.rerender(
      <DesktopSidebar
        wide={true}
        activeNav="calendar"
        syncPhase="syncing"
        isSignedIn={true}
        onSelectCalendar={vi.fn()}
        onSelectSoon={vi.fn()}
        onSelectSomeday={vi.fn()}
        onSelectRecurring={vi.fn()}
        onSelectSearch={vi.fn()}
        onOpenShortcuts={vi.fn()}
        onSyncNow={onSidebarSync}
        onUpdateApp={vi.fn()}
        onOpenSettings={vi.fn()}
      />
    );
    const syncingSyncBtn = Array.from(wideSidebar.container.querySelectorAll<HTMLButtonElement>('button')).find(
      (b) => b.textContent?.trim() === 'Sync Now'
    )!;
    expect(syncingSyncBtn.disabled).toBe(true);
    expect(syncingSyncBtn.getAttribute('aria-busy')).toBe('true');
    const syncNowDot = syncingSyncBtn.querySelector<HTMLElement>('[data-testid="sync-now-dot"]');
    expect(syncNowDot).not.toBeNull();
    expect(syncNowDot!.className).toContain('bg-accent');
    expect(syncNowDot!.className).toContain('animate-pulse');
    expect(wideSidebar.container.querySelector('[data-testid="settings-sync-dot"]')).toBeNull();
    act(() => {
      syncingSyncBtn.click();
    });
    expect(onSidebarSync).toHaveBeenCalledTimes(1);

    // Error & auth states: dot stays on Settings, not Sync Now
    wideSidebar.rerender(
      <DesktopSidebar
        wide={true}
        activeNav="calendar"
        syncPhase="error"
        isSignedIn={true}
        onSelectCalendar={vi.fn()}
        onSelectSoon={vi.fn()}
        onSelectSomeday={vi.fn()}
        onSelectRecurring={vi.fn()}
        onSelectSearch={vi.fn()}
        onOpenShortcuts={vi.fn()}
        onSyncNow={onSidebarSync}
        onUpdateApp={vi.fn()}
        onOpenSettings={vi.fn()}
      />
    );
    expect(wideSidebar.container.querySelector('[data-testid="sync-now-dot"]')).toBeNull();
    const errorDot = wideSidebar.container.querySelector<HTMLElement>('[data-testid="settings-sync-dot"]');
    expect(errorDot).not.toBeNull();
    expect(errorDot!.className).toContain('bg-overdue');

    wideSidebar.rerender(
      <DesktopSidebar
        wide={true}
        activeNav="calendar"
        syncPhase="idle"
        syncNeedsAuth={true}
        isSignedIn={true}
        onSelectCalendar={vi.fn()}
        onSelectSoon={vi.fn()}
        onSelectSomeday={vi.fn()}
        onSelectRecurring={vi.fn()}
        onSelectSearch={vi.fn()}
        onOpenShortcuts={vi.fn()}
        onSyncNow={onSidebarSync}
        onUpdateApp={vi.fn()}
        onOpenSettings={vi.fn()}
      />
    );
    expect(wideSidebar.container.querySelector('[data-testid="sync-now-dot"]')).toBeNull();
    const authDot = wideSidebar.container.querySelector<HTMLElement>('[data-testid="settings-sync-dot"]');
    expect(authDot).not.toBeNull();
    expect(authDot!.className).toContain('bg-icon-amber');

    // Collapsed rail exposes ARIA + title and hides Sync Now when signed out
    const railSidebar = mount(
      <DesktopSidebar
        wide={false}
        activeNav="calendar"
        syncPhase="syncing"
        isSignedIn={true}
        onSelectCalendar={vi.fn()}
        onSelectSoon={vi.fn()}
        onSelectSomeday={vi.fn()}
        onSelectRecurring={vi.fn()}
        onSelectSearch={vi.fn()}
        onOpenShortcuts={vi.fn()}
        onSyncNow={onSidebarSync}
        onUpdateApp={vi.fn()}
        onOpenSettings={vi.fn()}
      />
    );
    mounted.push(railSidebar.unmount);
    const railSyncBtn = railSidebar.container.querySelector<HTMLButtonElement>('button[aria-label="Sync Now"]')!;
    expect(railSyncBtn).not.toBeNull();
    expect(railSyncBtn.getAttribute('title')).toBe('Syncing…');
    expect(railSyncBtn.querySelector('[data-testid="sync-now-dot"]')).not.toBeNull();
    expect(railSidebar.container.querySelector('[data-testid="settings-sync-dot"]')).toBeNull();

    railSidebar.rerender(
      <DesktopSidebar
        wide={false}
        activeNav="calendar"
        syncPhase="idle"
        isSignedIn={false}
        onSelectCalendar={vi.fn()}
        onSelectSoon={vi.fn()}
        onSelectSomeday={vi.fn()}
        onSelectRecurring={vi.fn()}
        onSelectSearch={vi.fn()}
        onOpenShortcuts={vi.fn()}
        onSyncNow={onSidebarSync}
        onUpdateApp={vi.fn()}
        onOpenSettings={vi.fn()}
      />
    );
    expect(railSidebar.container.querySelector('button[aria-label="Sync Now"]')).toBeNull();

    // NavigationDrawer mirrors ordering, click/close, signed-out hiding, and dot placement
    const onDrawerClose = vi.fn();
    const onDrawerSync = vi.fn();
    const drawerView = mount(
      <NavigationDrawer
        open={true}
        activeNav="calendar"
        syncPhase="idle"
        isSignedIn={true}
        onClose={onDrawerClose}
        onSelectCalendar={vi.fn()}
        onSelectSoon={vi.fn()}
        onSelectSomeday={vi.fn()}
        onSelectRecurring={vi.fn()}
        onSelectSearch={vi.fn()}
        onSyncNow={onDrawerSync}
        onUpdateApp={vi.fn()}
        onOpenSettings={vi.fn()}
      />
    );
    mounted.push(drawerView.unmount);

    const drawerLabels = Array.from(drawerView.container.querySelectorAll('button')).map(
      (b) => b.textContent?.trim() ?? ''
    );
    const drawerSyncIdx = drawerLabels.indexOf('Sync Now');
    const drawerUpdateIdx = drawerLabels.indexOf('Update App');
    expect(drawerSyncIdx).toBeGreaterThan(-1);
    expect(drawerSyncIdx).toBe(drawerUpdateIdx - 1);

    const drawerSyncBtn = Array.from(drawerView.container.querySelectorAll<HTMLButtonElement>('button')).find(
      (b) => b.textContent?.trim() === 'Sync Now'
    )!;
    act(() => {
      drawerSyncBtn.click();
    });
    expect(onDrawerClose).toHaveBeenCalledTimes(1);
    expect(onDrawerSync).toHaveBeenCalledTimes(1);

    drawerView.rerender(
      <NavigationDrawer
        open={true}
        activeNav="calendar"
        syncPhase="syncing"
        isSignedIn={true}
        onClose={onDrawerClose}
        onSelectCalendar={vi.fn()}
        onSelectSoon={vi.fn()}
        onSelectSomeday={vi.fn()}
        onSelectRecurring={vi.fn()}
        onSelectSearch={vi.fn()}
        onSyncNow={onDrawerSync}
        onUpdateApp={vi.fn()}
        onOpenSettings={vi.fn()}
      />
    );
    const drawerSyncingBtn = Array.from(drawerView.container.querySelectorAll<HTMLButtonElement>('button')).find(
      (b) => b.textContent?.trim() === 'Sync Now'
    )!;
    expect(drawerSyncingBtn.disabled).toBe(true);
    expect(drawerSyncingBtn.getAttribute('aria-busy')).toBe('true');
    const drawerSyncDot = drawerSyncingBtn.querySelector<HTMLElement>('[data-testid="sync-now-dot"]');
    expect(drawerSyncDot).not.toBeNull();
    expect(drawerSyncDot!.className).toContain('bg-accent');
    expect(drawerSyncDot!.className).toContain('animate-pulse');
    expect(drawerView.container.querySelector('[data-testid="settings-sync-dot"]')).toBeNull();
    act(() => {
      drawerSyncingBtn.click();
    });
    expect(onDrawerClose).toHaveBeenCalledTimes(1);
    expect(onDrawerSync).toHaveBeenCalledTimes(1);

    drawerView.rerender(
      <NavigationDrawer
        open={true}
        activeNav="calendar"
        syncPhase="error"
        isSignedIn={true}
        onClose={onDrawerClose}
        onSelectCalendar={vi.fn()}
        onSelectSoon={vi.fn()}
        onSelectSomeday={vi.fn()}
        onSelectRecurring={vi.fn()}
        onSelectSearch={vi.fn()}
        onSyncNow={onDrawerSync}
        onUpdateApp={vi.fn()}
        onOpenSettings={vi.fn()}
      />
    );
    expect(drawerView.container.querySelector('[data-testid="sync-now-dot"]')).toBeNull();
    const drawerErrorDot = drawerView.container.querySelector<HTMLElement>('[data-testid="settings-sync-dot"]');
    expect(drawerErrorDot).not.toBeNull();
    expect(drawerErrorDot!.className).toContain('bg-overdue');

    drawerView.rerender(
      <NavigationDrawer
        open={true}
        activeNav="calendar"
        syncPhase="idle"
        syncNeedsAuth={true}
        isSignedIn={true}
        onClose={onDrawerClose}
        onSelectCalendar={vi.fn()}
        onSelectSoon={vi.fn()}
        onSelectSomeday={vi.fn()}
        onSelectRecurring={vi.fn()}
        onSelectSearch={vi.fn()}
        onSyncNow={onDrawerSync}
        onUpdateApp={vi.fn()}
        onOpenSettings={vi.fn()}
      />
    );
    expect(drawerView.container.querySelector('[data-testid="sync-now-dot"]')).toBeNull();
    const drawerAuthDot = drawerView.container.querySelector<HTMLElement>('[data-testid="settings-sync-dot"]');
    expect(drawerAuthDot).not.toBeNull();
    expect(drawerAuthDot!.className).toContain('bg-icon-amber');

    drawerView.rerender(
      <NavigationDrawer
        open={true}
        activeNav="calendar"
        syncPhase="idle"
        isSignedIn={false}
        onClose={onDrawerClose}
        onSelectCalendar={vi.fn()}
        onSelectSoon={vi.fn()}
        onSelectSomeday={vi.fn()}
        onSelectRecurring={vi.fn()}
        onSelectSearch={vi.fn()}
        onSyncNow={onDrawerSync}
        onUpdateApp={vi.fn()}
        onOpenSettings={vi.fn()}
      />
    );
    const signedOutLabels = Array.from(drawerView.container.querySelectorAll('button')).map(
      (b) => b.textContent?.trim() ?? ''
    );
    expect(signedOutLabels).not.toContain('Sync Now');
  });
});
