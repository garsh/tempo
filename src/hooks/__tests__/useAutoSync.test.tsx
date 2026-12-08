// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const autoSyncMocks = vi.hoisted(() => ({
  triggerDebouncedSync: vi.fn(),
  runDriveSync: vi.fn(),
  canAutoSync: vi.fn(() => false),
  readSyncStatusSnapshot: vi.fn(() => ({
    phase: 'idle' as const,
    lastSyncedAt: null,
    lastError: null,
    account: null,
  })),
  subscribeSyncStatusChange: vi.fn(() => () => {}),
  getLastSyncError: vi.fn(() => null),
  isDriveSyncInflight: vi.fn(() => false),
  cancelPendingAutoSync: vi.fn(),
  clearSyncAuthPrompt: vi.fn(),
  clearSyncError: vi.fn(),
  dismissSyncAuthPrompt: vi.fn(),
  formatSyncErrorMessage: vi.fn((e: unknown) => String(e)),
  isQuietSyncError: vi.fn(() => false),
  AUTO_SYNC_INTERVAL_MS: 600_000,
}));

vi.mock('../../sync/autoSync', () => autoSyncMocks);

vi.mock('../../sync/googleAuth', () => ({
  getStoredClientId: vi.fn(() => ''),
  subscribeGoogleSignOut: vi.fn(() => () => {}),
  isPopupBlockedError: vi.fn(() => false),
  isAuthInteractionError: vi.fn(() => false),
  isGoogleScriptLoaded: vi.fn(() => false),
  loadGoogleScript: vi.fn(async () => {}),
  applyRemoteSignOut: vi.fn(),
}));

vi.mock('../../sync/googleAccount', () => ({
  getGoogleAccount: vi.fn(() => null),
  setGoogleAccount: vi.fn(),
}));

import { useAutoSync } from '../useAutoSync';
import {
  applySyncedPrefs,
  DEFAULT_PREFS,
  getPrefs,
  resetPrefsCache,
  updatePrefs,
} from '../../prefs/prefs';

function createMockStorage() {
  const store = new Map<string, string>();
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => store.set(key, String(value)),
    removeItem: (key: string) => store.delete(key),
    clear: () => store.clear(),
  };
}

function mountHook() {
  function Harness() {
    useAutoSync();
    return null;
  }

  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  act(() => {
    root.render(<Harness />);
  });
  return {
    unmount() {
      act(() => root.unmount());
      container.remove();
    },
  };
}

describe('useAutoSync preferences wiring', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('localStorage', createMockStorage());
    resetPrefsCache();
  });

  afterEach(() => {
    resetPrefsCache();
    vi.unstubAllGlobals();
    document.body.replaceChildren();
  });

  it('calls triggerDebouncedSync when updatePrefs changes a preference', () => {
    const view = mountHook();

    act(() => {
      updatePrefs({ theme: 'dark' }, 1000);
    });

    expect(autoSyncMocks.triggerDebouncedSync).toHaveBeenCalledTimes(1);
    view.unmount();
  });

  it('applies remote prefs without calling triggerDebouncedSync', () => {
    const view = mountHook();

    act(() => {
      applySyncedPrefs({
        values: { ...DEFAULT_PREFS, weekStart: 1 },
        updatedAt: { weekStart: 2000 },
      });
    });

    expect(getPrefs().weekStart).toBe(1);
    expect(autoSyncMocks.triggerDebouncedSync).not.toHaveBeenCalled();
    view.unmount();
  });

  it('unsubscribes on unmount so subsequent updatePrefs does not call triggerDebouncedSync', () => {
    const view = mountHook();
    view.unmount();

    act(() => {
      updatePrefs({ hemisphere: 'south' }, 3000);
    });

    expect(autoSyncMocks.triggerDebouncedSync).not.toHaveBeenCalled();
  });
});
