import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  DEFAULT_PREFS,
  PREFS_STORAGE_KEY,
  LEGACY_PREF_TIMESTAMP,
  loadPrefs,
  loadSyncedPrefs,
  sanitizePrefs,
  savePrefs,
  updatePrefs,
  applySyncedPrefs,
  mergePrefs,
  resetPrefsCache,
  subscribePrefs,
  subscribeLocalPrefsChange,
  type SyncedPrefs,
} from '../prefs';

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    map,
  };
}

describe('prefs persistence', () => {
  let storage: ReturnType<typeof memoryStorage>;
  beforeEach(() => {
    storage = memoryStorage();
    resetPrefsCache();
  });

  afterEach(() => {
    resetPrefsCache();
    vi.unstubAllGlobals();
  });

  it('returns defaults on a fresh profile', () => {
    const p = loadPrefs(storage);
    expect(p).toEqual(DEFAULT_PREFS);
    expect(p.theme).toBe('system');
    expect(p.newTaskPosition).toBe('bottom');
    expect(p.newTaskDefaultDate).toBe('dated');
    expect(p.showOverdue).toBe(true);
    expect(p.showDated).toBe(true);
    expect(p.showRecurring).toBe(true);
    expect(p.showUndated).toBe(true);
    expect(p.hideCompleted).toBe(false);
    expect(p.showDetails).toBe(false);
    expect(p.hemisphere).toBe('north');
  });

  it('round-trips through storage', () => {
    const next = {
      ...DEFAULT_PREFS,
      theme: 'dark' as const,
      newTaskPosition: 'top' as const,
      newTaskDefaultDate: 'undated' as const,
      showDetails: true,
      hideCompleted: true,
      showOverdue: false,
      showDated: false,
      showUndated: true,
      weekStart: 1 as const,
      hemisphere: 'south' as const,
    };
    savePrefs(next, storage);
    expect(storage.map.has(PREFS_STORAGE_KEY)).toBe(true);
    expect(loadPrefs(storage)).toEqual(next);
  });

  it('prevents showDated, showRecurring, and showUndated from all being false simultaneously', () => {
    const coerced = sanitizePrefs({ showDated: false, showRecurring: false, showUndated: false });
    expect(coerced.showDated).toBe(true);
    expect(coerced.showRecurring).toBe(false);
    expect(coerced.showUndated).toBe(false);

    const undatedAndRecurringOff = sanitizePrefs({ showDated: false, showRecurring: true, showUndated: false });
    expect(undatedAndRecurringOff.showDated).toBe(false);
    expect(undatedAndRecurringOff.showRecurring).toBe(true);
    expect(undatedAndRecurringOff.showUndated).toBe(false);

    const datedOnly = sanitizePrefs({ showDated: true, showRecurring: false, showUndated: false });
    expect(datedOnly.showDated).toBe(true);
    expect(datedOnly.showRecurring).toBe(false);
    expect(datedOnly.showUndated).toBe(false);
  });

  it('survives corrupt JSON, drops invalid values, and upgrades legacy showUndatedInCalendar', () => {
    storage.setItem(PREFS_STORAGE_KEY, '{not json');
    expect(loadPrefs(storage)).toEqual(DEFAULT_PREFS);
    const p = sanitizePrefs({
      theme: 'neon',
      weekStart: 3,
      timeFormat: '24h',
      hemisphere: 'equator',
      newTaskPosition: 'middle',
      newTaskDefaultDate: 'tomorrow',
      showOverdue: 'yes',
      showDated: 'yes',
      showUndated: 'no',
      showUndatedInCalendar: false,
      defaultReminderTime: '08:30',
      defaultListId: 'work',
      groupBy: 'none',
      sortBy: 'title',
      viewMode: 'board',
      smartLists: { tomorrow: true, bogus: true, inbox: 'yes' },
    });
    expect(p).toEqual(DEFAULT_PREFS);
    expect('showUndatedInCalendar' in p).toBe(false);
    expect('smartLists' in p).toBe(false);
    expect('groupBy' in p).toBe(false);
    expect('sortBy' in p).toBe(false);
    expect('viewMode' in p).toBe(false);
    expect('defaultReminderTime' in p).toBe(false);
    expect('defaultListId' in p).toBe(false);
  });

  it('updatePrefs stamps per-field updatedAt only for changed fields', () => {
    vi.stubGlobal('localStorage', storage);
    const now = Date.now();
    const patch = { theme: 'dark' as const };
    updatePrefs(patch, now);
    const synced = loadSyncedPrefs(storage);
    expect(synced.updatedAt.theme).toBe(now);
    expect(synced.updatedAt.weekStart).toBeUndefined();
    vi.unstubAllGlobals();
  });

  it('updatePrefs no-ops when values are unchanged', () => {
    vi.stubGlobal('localStorage', storage);
    const now = Date.now();
    const patch = { theme: 'system' as const };
    updatePrefs(patch, now);
    const synced = loadSyncedPrefs(storage);
    expect(synced.updatedAt.theme).toBeUndefined();
    vi.unstubAllGlobals();
  });

  it('updatePrefs preserves top-level `theme` in localStorage JSON for theme-init.js', () => {
    vi.stubGlobal('localStorage', storage);
    const now = Date.now();
    const patch = { theme: 'dark' as const };
    updatePrefs(patch, now);
    const raw = storage.getItem(PREFS_STORAGE_KEY);
    expect(JSON.parse(raw!).theme).toBe('dark');
    vi.unstubAllGlobals();
  });

  it('updatePrefs fires subscribeLocalPrefsChange only on local changes', () => {
    vi.stubGlobal('localStorage', storage);
    const now = Date.now();
    let localChanged = 0;
    const unsub = subscribeLocalPrefsChange(() => {
      localChanged += 1;
    });
    try {
      updatePrefs({ theme: 'dark' as const }, now);
      updatePrefs({ theme: 'dark' as const }, now + 1);
      expect(localChanged).toBe(1);
    } finally {
      unsub();
    }
  });

  it('Legacy `tempo_prefs_v1` without `_updatedAt` assigns `LEGACY_PREF_TIMESTAMP` to non-default fields', () => {
    storage.setItem(PREFS_STORAGE_KEY, JSON.stringify({ theme: 'dark' }));
    const synced = loadSyncedPrefs(storage);
    expect(synced.updatedAt.theme).toBe(LEGACY_PREF_TIMESTAMP);
    expect(synced.updatedAt.weekStart).toBeUndefined();
  });

  it('mergePrefs merges non-overlapping per-field edits from two devices without clobbering either', () => {
    const local: SyncedPrefs = {
      values: { ...DEFAULT_PREFS, theme: 'dark' },
      updatedAt: { theme: 1000 },
    };
    const remote: SyncedPrefs = {
      values: { ...DEFAULT_PREFS, weekStart: 1 },
      updatedAt: { weekStart: 2000 },
    };
    const merged = mergePrefs(local, remote);
    expect(merged.values.theme).toBe('dark');
    expect(merged.values.weekStart).toBe(1);
    expect(merged.updatedAt.theme).toBe(1000);
    expect(merged.updatedAt.weekStart).toBe(2000);
  });

  it('mergePrefs fresh device adopts remote prefs (including legacy @1 prefs)', () => {
    const local: SyncedPrefs = { values: DEFAULT_PREFS, updatedAt: {} };
    const remote: SyncedPrefs = {
      values: { ...DEFAULT_PREFS, theme: 'dark' },
      updatedAt: { theme: LEGACY_PREF_TIMESTAMP },
    };
    const merged = mergePrefs(local, remote);
    expect(merged.values.theme).toBe('dark');
    expect(merged.updatedAt.theme).toBe(LEGACY_PREF_TIMESTAMP);
  });

  it('mergePrefs explicitly resetting a pref back to its default value beats an older non-default value', () => {
    const local: SyncedPrefs = {
      values: { ...DEFAULT_PREFS, theme: 'system' },
      updatedAt: { theme: 3000 },
    };
    const remote: SyncedPrefs = {
      values: { ...DEFAULT_PREFS, theme: 'dark' },
      updatedAt: { theme: 2000 },
    };
    const merged = mergePrefs(local, remote);
    expect(merged.values.theme).toBe('system');
    expect(merged.updatedAt.theme).toBe(3000);
  });

  it('mergePrefs exact timestamp tie picks remote deterministically', () => {
    const local: SyncedPrefs = {
      values: { ...DEFAULT_PREFS, theme: 'dark' },
      updatedAt: { theme: 2000 },
    };
    const remote: SyncedPrefs = {
      values: { ...DEFAULT_PREFS, theme: 'light' },
      updatedAt: { theme: 2000 },
    };
    const merged = mergePrefs(local, remote);
    expect(merged.values.theme).toBe('light');
    expect(merged.updatedAt.theme).toBe(2000);
  });

  it('mergePrefs concurrent `showDated: false` + `showRecurring: false` + `showUndated: false` enforces the invariant deterministically and commutatively', () => {
    const local: SyncedPrefs = {
      values: { ...DEFAULT_PREFS, showDated: false, showRecurring: false, showUndated: true },
      updatedAt: { showDated: 1000, showRecurring: 1500 },
    };
    const remote: SyncedPrefs = {
      values: { ...DEFAULT_PREFS, showDated: true, showRecurring: false, showUndated: false },
      updatedAt: { showRecurring: 1500, showUndated: 2000 },
    };
    const mergedLR = mergePrefs(local, remote);
    const mergedRL = mergePrefs(remote, local);
    expect(mergedLR).toEqual(mergedRL);
    expect(mergedLR.values.showDated).toBe(true);
    expect(mergedLR.values.showRecurring).toBe(false);
    expect(mergedLR.values.showUndated).toBe(false);
    expect(mergedLR.updatedAt.showDated).toBe(2000);
    expect(mergedLR.updatedAt.showUndated).toBe(2000);
  });

  it('applySyncedPrefs re-merges with live local prefs so an in-flight local edit is not clobbered', () => {
    vi.stubGlobal('localStorage', storage);
    const now = Date.now();
    updatePrefs({ theme: 'dark' as const }, now);
    const incoming: SyncedPrefs = {
      values: { ...DEFAULT_PREFS, weekStart: 1 },
      updatedAt: { weekStart: 3000 },
    };
    applySyncedPrefs(incoming);
    const synced = loadSyncedPrefs(storage);
    expect(synced.values.theme).toBe('dark');
    expect(synced.values.weekStart).toBe(1);
    expect(synced.updatedAt.theme).toBe(now);
    expect(synced.updatedAt.weekStart).toBe(3000);
    vi.unstubAllGlobals();
  });

  it('applySyncedPrefs fires `subscribePrefs` listeners when values change, and does NOT fire `subscribeLocalPrefsChange`', () => {
    vi.stubGlobal('localStorage', storage);
    let prefsChanged = false;
    let localChanged = false;
    const unsubPrefs = subscribePrefs(() => {
      prefsChanged = true;
    });
    const unsubLocal = subscribeLocalPrefsChange(() => {
      localChanged = true;
    });
    try {
      const incoming: SyncedPrefs = {
        values: { ...DEFAULT_PREFS, theme: 'dark' },
        updatedAt: { theme: 3000 },
      };
      applySyncedPrefs(incoming);
      expect(prefsChanged).toBe(true);
      expect(localChanged).toBe(false);
    } finally {
      unsubPrefs();
      unsubLocal();
    }
  });

  it('applySyncedPrefs supports `{ replaceBefore }` for 30-day stale snapshot replacement while preserving local edits made at or after `replaceBefore`', () => {
    vi.stubGlobal('localStorage', storage);
    const now = Date.now();
    updatePrefs({ theme: 'dark' as const }, now);
    const incoming: SyncedPrefs = {
      values: { ...DEFAULT_PREFS, weekStart: 1 },
      updatedAt: { weekStart: now - 31 * 24 * 60 * 60 * 1000 },
    };
    applySyncedPrefs(incoming, { replaceBefore: now - 30 * 24 * 60 * 60 * 1000 });
    const synced = loadSyncedPrefs(storage);
    expect(synced.values.theme).toBe('dark');
    expect(synced.values.weekStart).toBe(1);
    expect(synced.updatedAt.theme).toBe(now);
    expect(synced.updatedAt.weekStart).toBe(now - 31 * 24 * 60 * 60 * 1000);
    vi.unstubAllGlobals();
  });
});
