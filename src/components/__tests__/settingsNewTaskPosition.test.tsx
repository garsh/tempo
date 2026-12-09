// @vitest-environment happy-dom
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SettingsPage } from '../settings/SettingsPage';
import { getPrefs, PREFS_STORAGE_KEY, resetPrefsCache } from '../../prefs/prefs';
import { getGoogleAccount, setGoogleAccount } from '../../sync/googleAccount';
import * as googleAuth from '../../sync/googleAuth';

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

function getSelectByLabel(container: HTMLElement, labelText: string): HTMLSelectElement {
  const label = Array.from(container.querySelectorAll('label')).find(
    (el) => el.textContent?.trim() === labelText
  );
  expect(label).toBeTruthy();
  const select = container.querySelector<HTMLSelectElement>(`#${CSS.escape(label!.htmlFor)}`);
  expect(select).toBeTruthy();
  return select!;
}

function selectOption(select: HTMLSelectElement, value: string): void {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, value);
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

describe('SettingsPage consolidated preferences', () => {
  beforeEach(() => {
    localStorage.removeItem(PREFS_STORAGE_KEY);
    resetPrefsCache();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.removeItem(PREFS_STORAGE_KEY);
    resetPrefsCache();
    document.body.replaceChildren();
  });

  it('defaults to Bottom and changes newTaskPosition via a single select box', () => {
    const view = mount(
      <SettingsPage
        isOpen={true}
        initialPage="general"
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

    const placementSelect = getSelectByLabel(view.container, 'New task placement');
    expect(placementSelect.value).toBe('bottom');
    expect(getPrefs().newTaskPosition).toBe('bottom');

    selectOption(placementSelect, 'top');
    expect(placementSelect.value).toBe('top');
    expect(getPrefs().newTaskPosition).toBe('top');

    selectOption(placementSelect, 'bottom');
    expect(placementSelect.value).toBe('bottom');
    expect(getPrefs().newTaskPosition).toBe('bottom');

    view.unmount();
  });

  it('renders Theme, New task placement, and Date & Time options as select boxes on one screen', () => {
    const view = mount(
      <SettingsPage
        isOpen={true}
        initialPage="general"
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

    expect(view.container.querySelectorAll('[role="radiogroup"]')).toHaveLength(0);
    expect(view.container.textContent).not.toContain('Overrides device light / dark mode');
    expect(view.container.textContent).not.toContain('Where newly added tasks appear');
    expect(view.container.textContent).not.toContain('Used for seasonal repeat presets');

    const placementSelect = getSelectByLabel(view.container, 'New task placement');
    const newTaskDateSelect = getSelectByLabel(view.container, 'New task date');
    const themeSelect = getSelectByLabel(view.container, 'Theme');
    const weekStartSelect = getSelectByLabel(view.container, 'Week starts on');
    const seasonsSelect = getSelectByLabel(view.container, 'Hemisphere (for seasons)');

    expect(Array.from(placementSelect.options).map((opt) => opt.textContent)).toEqual(['Bottom', 'Top']);
    expect(Array.from(newTaskDateSelect.options).map((opt) => opt.textContent)).toEqual(['Selected day', 'No date']);
    expect(Array.from(seasonsSelect.options).map((opt) => opt.textContent)).toEqual(['Northern', 'Southern']);

    for (const select of [themeSelect, placementSelect, newTaskDateSelect, weekStartSelect, seasonsSelect]) {
      expect(select.hasAttribute('aria-describedby')).toBe(false);
    }

    expect(themeSelect.value).toBe('system');
    expect(newTaskDateSelect.value).toBe('dated');
    expect(weekStartSelect.value).toBe('0');
    expect(seasonsSelect.value).toBe('north');

    selectOption(themeSelect, 'dark');
    selectOption(newTaskDateSelect, 'undated');
    selectOption(weekStartSelect, '1');
    selectOption(seasonsSelect, 'south');

    expect(getPrefs()).toMatchObject({
      theme: 'dark',
      newTaskDefaultDate: 'undated',
      weekStart: 1,
      hemisphere: 'south',
    });

    selectOption(newTaskDateSelect, 'dated');
    expect(getPrefs().newTaskDefaultDate).toBe('dated');

    view.unmount();
  });

  it('shows consolidated preference selects directly on the mobile root Settings screen', () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }))
    );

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

    const root = view.container.querySelector('[data-testid="settings-page"]');
    expect(root?.getAttribute('data-settings-layout')).toBe('drilldown');
    expect(root?.getAttribute('data-settings-page')).toBe('root');
    expect(view.container.querySelectorAll('select')).toHaveLength(5);
    expect(view.container.textContent).toContain('Account');
    expect(view.container.textContent).toContain('Backup');
    expect(view.container.textContent).toContain('Advanced');
    expect(view.container.textContent).not.toContain('Backup & Diagnostics');
    expect(view.container.textContent).toContain('Keyboard shortcuts');
    const rowParent = (label: string) =>
      Array.from(view.container.querySelectorAll('button')).find((b) => b.textContent?.trim() === label)?.parentElement;
    expect(rowParent('Account')).toBeTruthy();
    expect(rowParent('Backup')).not.toBe(rowParent('Account'));
    expect(rowParent('Advanced')).not.toBe(rowParent('Backup'));
    expect(rowParent('Keyboard shortcuts')).not.toBe(rowParent('Advanced'));
    act(() => {
      rowParent('Keyboard shortcuts')?.querySelector('button')?.click();
    });
    expect(view.container.textContent).toContain('New task');
    expect(view.container.textContent).not.toContain('New task (capture)');
    const kbdTexts = Array.from(view.container.querySelectorAll('kbd')).map((el) => el.textContent?.trim());
    expect(kbdTexts).toContain('n');
    expect(kbdTexts).not.toContain('n / c');
    expect(view.container.querySelector('[aria-label="Close shortcuts"]')).toBeNull();
    expect(view.container.textContent).not.toContain('Help & Feedback');
    expect(view.container.textContent).not.toContain('Load sample tasks');

    view.unmount();
  });

  it('requires confirmation before signing out and explains what happens to tasks', () => {
    setGoogleAccount({ email: 'user@example.com' });
    const onSyncStatusChange = vi.fn();
    const view = mount(
      <SettingsPage
        isOpen={true}
        initialPage="account"
        onClose={vi.fn()}
        tasks={[]}
        syncStatus={{
          phase: 'idle',
          lastSyncedAt: 1_700_000_000_000,
          lastError: null,
          account: { email: 'user@example.com' },
        }}
        onSyncStatusChange={onSyncStatusChange}
      />
    );

    expect(view.container.textContent).not.toContain('Advanced: OAuth Client ID');
    expect(view.container.querySelector('input[aria-label="Google OAuth Client ID"]')).toBeNull();

    const signOutRow = Array.from(view.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Sign out on this device')
    )!;
    expect(signOutRow).toBeTruthy();
    expect(signOutRow.innerHTML).not.toContain('text-overdue');

    act(() => {
      signOutRow.click();
    });

    const dialog = view.container.querySelector('[role="alertdialog"]');
    expect(dialog).toBeTruthy();
    expect(dialog!.getAttribute('aria-label')).toBe('Sign out on this device?');
    expect(dialog!.textContent).toContain('Your tasks stay on this device');
    expect(dialog!.textContent).toContain('Syncing stops on this device');
    expect(getGoogleAccount()).toEqual({ email: 'user@example.com' });

    const cancelBtn = Array.from(dialog!.querySelectorAll('button')).find((b) => b.textContent === 'Cancel')!;
    act(() => {
      cancelBtn.click();
    });
    expect(view.container.querySelector('[role="alertdialog"]')).toBeNull();
    expect(getGoogleAccount()).toEqual({ email: 'user@example.com' });
    expect(onSyncStatusChange).not.toHaveBeenCalled();

    act(() => {
      signOutRow.click();
    });
    const dialog2 = view.container.querySelector('[role="alertdialog"]')!;
    const confirmBtn = Array.from(dialog2.querySelectorAll('button')).find((b) => b.textContent === 'Sign out')!;
    act(() => {
      confirmBtn.click();
    });

    expect(getGoogleAccount()).toBeNull();
    expect(onSyncStatusChange).toHaveBeenCalledTimes(1);
    expect(view.container.querySelector('[role="status"]')?.textContent).toContain(
      'Signed out on this device. Local tasks are kept.'
    );

    view.unmount();
  });

  it('displays last sync error in Account settings even when previously synced', () => {
    const view = mount(
      <SettingsPage
        isOpen={true}
        initialPage="account"
        onClose={vi.fn()}
        tasks={[]}
        syncStatus={{
          phase: 'idle',
          lastSyncedAt: 1_700_000_000_000,
          lastError: 'Backup is too large.',
          account: { email: 'user@example.com' },
        }}
        onSyncStatusChange={vi.fn()}
      />
    );

    const alert = view.container.querySelector('[role="alert"]');
    expect(alert).toBeTruthy();
    expect(alert!.textContent).toContain('Last sync failed: Backup is too large.');
    expect(view.container.textContent).not.toContain('Sync failed — tap to fix');
    expect(view.container.textContent).not.toContain('Your tasks and routines sync privately');
    expect(view.container.textContent).not.toContain('Synced ');

    const syncNowBtn = Array.from(view.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Sync Now')
    )!;
    expect(syncNowBtn).toBeTruthy();
    expect(syncNowBtn.className).toContain('justify-center');
    expect(syncNowBtn.className).toContain('text-[17px] desktop:text-[15px]');
    expect(syncNowBtn.className).toContain('h-12 desktop:h-11');
    expect(syncNowBtn.parentElement?.textContent).not.toContain('Last synced');

    const signOutBtn = Array.from(view.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Sign out on this device')
    )!;
    expect(signOutBtn).toBeTruthy();
    expect(signOutBtn.className).toContain('justify-center');
    expect(signOutBtn.className).toContain('text-[17px] desktop:text-[15px]');
    expect(signOutBtn.className).toContain('h-12 desktop:h-11');
    expect(signOutBtn.innerHTML).not.toContain('text-overdue');

    const lastSyncedEl = Array.from(view.container.querySelectorAll('span')).find((s) =>
      s.textContent?.startsWith('Last synced: ')
    );
    expect(lastSyncedEl).toBeTruthy();
    expect(lastSyncedEl?.closest('button')).toBeNull();

    view.unmount();
  });

  it('shows only Sign in with Google and plain-language explanation on Account screen when signed out', () => {
    const view = mount(
      <SettingsPage
        isOpen={true}
        initialPage="account"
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

    const signInBtn = Array.from(view.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Sign in with Google')
    )!;
    expect(signInBtn).toBeTruthy();
    expect(signInBtn.className).toContain('justify-center');
    expect(signInBtn.className).toContain('text-[17px] desktop:text-[15px]');
    expect(signInBtn.className).toContain('h-12 desktop:h-11');

    const explanationPara = Array.from(view.container.querySelectorAll('p')).find((p) =>
      p.textContent?.includes('backs up your tasks and preferences to a private file in your Google Drive')
    );
    expect(explanationPara).toBeTruthy();
    expect(explanationPara!.parentElement?.className).toContain('text-ink');

    expect(view.container.textContent).toContain('Only you have access to this file');
    expect(view.container.textContent).toContain('Signing in is optional');
    expect(view.container.textContent).not.toContain('Last synced');
    expect(view.container.textContent).not.toContain('Sign out on this device');
    expect(view.container.textContent).not.toContain('Back up & sync');

    view.unmount();
  });

  it('shows build-config notice and error banner when VITE_GOOGLE_CLIENT_ID is missing', () => {
    const clientSpy = vi.spyOn(googleAuth, 'getStoredClientId').mockReturnValue('');
    try {
      const view = mount(
        <SettingsPage
          isOpen={true}
          initialPage="account"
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

      expect(view.container.textContent).toContain('Google Sign-In Setup Required');
      expect(view.container.textContent).not.toContain('Advanced Settings');

      const signInBtn = Array.from(view.container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Sign in with Google')
      )!;
      act(() => {
        signInBtn.click();
      });

      expect(view.container.querySelector('[role="status"]')?.textContent).toContain(
        'Google Sign-In is not configured for this build (VITE_GOOGLE_CLIENT_ID is missing).'
      );

      view.unmount();
    } finally {
      clientSpy.mockRestore();
    }
  });
});
