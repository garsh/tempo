// @vitest-environment happy-dom
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DesktopSidebar } from '../DesktopSidebar';
import { NavigationDrawer } from '../NavigationDrawer';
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

describe('DesktopSidebar and NavigationDrawer sync row', () => {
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
