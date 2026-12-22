// @vitest-environment happy-dom
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type Task } from '../../types/task';
import indexHtml from '../../../index.html?raw';
import { CalendarMonthView } from '../calendar/CalendarMonthView';
import { DesktopSidebar } from '../shell/DesktopSidebar';
import { NavigationDrawer } from '../shell/NavigationDrawer';
import { TaskGroupHeader } from '../shell/TaskGroupHeader';
import { TaskCard } from '../taskCard/TaskCard';
import { SwipeActionButton } from '../taskCard/SwipeActionButton';
import { ConfirmDialog } from '../ui/Sheet';
import { DeleteConfirmDialog } from '../dialogs/DeleteConfirmDialog';
import { SkipOccurrenceDialog } from '../dialogs/SkipOccurrenceDialog';
import { ShortcutsHelpDialog } from '../dialogs/ShortcutsHelpDialog';
import { ChangeDatePicker } from '../dialogs/ChangeDatePicker';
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

});
