import { useSyncExternalStore } from 'react';

/**
 * UI preferences (theme, calendar week start, display toggles).
 * Stored as one JSON blob in localStorage and synced to Google Drive with
 * per-field Last-Write-Wins (LWW) timestamps.
 */

export type ThemePref = 'system' | 'light' | 'dark';
/** 0 = Sunday, 1 = Monday, 6 = Saturday (Date#getDay numbering). */
export type WeekStart = 0 | 1 | 6;
export type NewTaskPosition = 'bottom' | 'top';
export type NewTaskDefaultDate = 'dated' | 'undated';
export type Hemisphere = 'north' | 'south';

export interface Prefs {
  theme: ThemePref;
  weekStart: WeekStart;
  /** Hemisphere used by seasonal date-window quick presets. */
  hemisphere: Hemisphere;
  /** Where newly created tasks are inserted in manually orderable lists. */
  newTaskPosition: NewTaskPosition;
  /** Default date for newly created tasks when both Calendar and Soon tasks are visible. */
  newTaskDefaultDate: NewTaskDefaultDate;
  /** Task rows show a notes preview line. */
  showDetails: boolean;
  /** Custom and Calendar views hide the trailing Completed group. */
  hideCompleted: boolean;
  /** Custom and Calendar views show overdue tasks. */
  showOverdue: boolean;
  /** Custom view shows the dated calendar grid and dated task sections. */
  showDated: boolean;
  /** Custom view shows due-window recurring routines. */
  showRecurring: boolean;
  /** Custom view shows Soon (undated one-time) tasks. */
  showUndated: boolean;
}

export type PrefKey = keyof Prefs;

export const PREF_KEYS: readonly PrefKey[] = [
  'theme',
  'weekStart',
  'hemisphere',
  'newTaskPosition',
  'newTaskDefaultDate',
  'showDetails',
  'hideCompleted',
  'showOverdue',
  'showDated',
  'showRecurring',
  'showUndated',
] as const;

/**
 * Timestamp assigned to legacy pre-sync non-default values that lack an explicit timestamp:
 * beats untouched defaults (0), loses to any real Date.now() edit.
 */
export const LEGACY_PREF_TIMESTAMP = 1;

export type PrefsUpdatedAt = Partial<Record<PrefKey, number>>;

export interface SyncedPrefs {
  values: Prefs;
  updatedAt: PrefsUpdatedAt;
}

export const DEFAULT_PREFS: Prefs = {
  theme: 'system',
  weekStart: 0,
  hemisphere: 'north',
  newTaskPosition: 'bottom',
  newTaskDefaultDate: 'dated',
  showDetails: false,
  hideCompleted: false,
  showOverdue: true,
  showDated: true,
  showRecurring: true,
  showUndated: true,
};

export const PREFS_STORAGE_KEY = 'tempo_prefs_v1';

const oneOf = <T extends string | number>(v: unknown, allowed: readonly T[], fallback: T): T =>
  allowed.includes(v as T) ? (v as T) : fallback;

export function sanitizePrefs(raw: unknown): Prefs {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof Prefs, unknown>>;
  let showDated = typeof r.showDated === 'boolean' ? r.showDated : DEFAULT_PREFS.showDated;
  const showRecurring = typeof r.showRecurring === 'boolean' ? r.showRecurring : DEFAULT_PREFS.showRecurring;
  const showUndated = typeof r.showUndated === 'boolean' ? r.showUndated : DEFAULT_PREFS.showUndated;
  if (!showDated && !showRecurring && !showUndated) {
    showDated = true;
  }
  return {
    theme: oneOf(r.theme, ['system', 'light', 'dark'] as const, DEFAULT_PREFS.theme),
    weekStart: oneOf(r.weekStart, [0, 1, 6] as const, DEFAULT_PREFS.weekStart),
    hemisphere: oneOf(r.hemisphere, ['north', 'south'] as const, DEFAULT_PREFS.hemisphere),
    newTaskPosition: oneOf(r.newTaskPosition, ['bottom', 'top'] as const, DEFAULT_PREFS.newTaskPosition),
    newTaskDefaultDate: oneOf(r.newTaskDefaultDate, ['dated', 'undated'] as const, DEFAULT_PREFS.newTaskDefaultDate),
    showDetails: typeof r.showDetails === 'boolean' ? r.showDetails : DEFAULT_PREFS.showDetails,
    hideCompleted: typeof r.hideCompleted === 'boolean' ? r.hideCompleted : DEFAULT_PREFS.hideCompleted,
    showOverdue: typeof r.showOverdue === 'boolean' ? r.showOverdue : DEFAULT_PREFS.showOverdue,
    showDated,
    showRecurring,
    showUndated,
  };
}

function sanitizePrefsUpdatedAt(raw: unknown, clamp?: (ts: number) => number): PrefsUpdatedAt {
  if (!raw || typeof raw !== 'object') return {};
  const r = raw as Record<string, unknown>;
  const result: PrefsUpdatedAt = {};
  for (const key of PREF_KEYS) {
    const val = r[key];
    if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
      const ts = clamp ? clamp(val) : val;
      if (Number.isFinite(ts) && ts > 0) {
        result[key] = ts;
      }
    }
  }
  return result;
}

export function sanitizeSyncedPrefs(raw: unknown, clamp?: (ts: number) => number): SyncedPrefs {
  const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const hasValuesObj = Boolean(r.values && typeof r.values === 'object' && !Array.isArray(r.values));
  const rawValues = hasValuesObj ? r.values : r;
  const rawUpdatedAt = hasValuesObj ? r.updatedAt : (r._updatedAt ?? r.updatedAt);
  const values = sanitizePrefs(rawValues);
  const updatedAt = sanitizePrefsUpdatedAt(rawUpdatedAt, clamp);
  for (const key of PREF_KEYS) {
    if ((updatedAt[key] ?? 0) === 0 && values[key] !== DEFAULT_PREFS[key]) {
      updatedAt[key] = LEGACY_PREF_TIMESTAMP;
    }
  }
  return { values, updatedAt: sanitizePrefsUpdatedAt(updatedAt) };
}

export function hasSyncedPrefs(synced: SyncedPrefs | null | undefined): boolean {
  if (!synced) return false;
  return PREF_KEYS.some(
    (key) => (synced.updatedAt[key] ?? 0) > 0 || synced.values[key] !== DEFAULT_PREFS[key]
  );
}

function syncedPrefsEqual(a: SyncedPrefs, b: SyncedPrefs): boolean {
  return PREF_KEYS.every(
    (k) => a.values[k] === b.values[k] && (a.updatedAt[k] ?? 0) === (b.updatedAt[k] ?? 0)
  );
}

function enforceAtLeastOneTaskSource(
  values: Prefs,
  updatedAt: PrefsUpdatedAt
): { values: Prefs; updatedAt: PrefsUpdatedAt } {
  let nextValues = values;
  let nextUpdatedAt = updatedAt;
  if (!nextValues.showDated && !nextValues.showRecurring && !nextValues.showUndated) {
    const candidates: Array<{ key: 'showDated' | 'showUndated' | 'showRecurring'; ts: number }> = [
      { key: 'showDated', ts: nextUpdatedAt.showDated ?? 0 },
      { key: 'showUndated', ts: nextUpdatedAt.showUndated ?? 0 },
      { key: 'showRecurring', ts: nextUpdatedAt.showRecurring ?? 0 },
    ];
    let restore = candidates[0];
    let maxTs = candidates[0].ts;
    for (const candidate of candidates) {
      if (candidate.ts < restore.ts) restore = candidate;
      if (candidate.ts > maxTs) maxTs = candidate.ts;
    }
    nextValues = { ...nextValues, [restore.key]: true };
    if (maxTs > 0) {
      nextUpdatedAt = { ...nextUpdatedAt, [restore.key]: maxTs };
    }
  }
  return { values: nextValues, updatedAt: sanitizePrefsUpdatedAt(nextUpdatedAt) };
}

/** Merge two SyncedPrefs snapshots using per-field Last-Write-Wins timestamps. */
export function mergePrefs(local: SyncedPrefs, remote: SyncedPrefs | null | undefined): SyncedPrefs {
  const l = sanitizeSyncedPrefs(local);
  if (!remote) return l;
  const r = sanitizeSyncedPrefs(remote);
  const mergedValues: Record<string, unknown> = {};
  const mergedUpdatedAt: PrefsUpdatedAt = {};

  for (const key of PREF_KEYS) {
    const lTs = l.updatedAt[key] ?? 0;
    const rTs = r.updatedAt[key] ?? 0;
    if (rTs > lTs) {
      mergedValues[key] = r.values[key];
      mergedUpdatedAt[key] = rTs;
    } else if (lTs > rTs) {
      mergedValues[key] = l.values[key];
      mergedUpdatedAt[key] = lTs;
    } else if (rTs > 0) {
      mergedValues[key] = r.values[key];
      mergedUpdatedAt[key] = rTs;
    } else {
      mergedValues[key] = DEFAULT_PREFS[key];
    }
  }

  return enforceAtLeastOneTaskSource(mergedValues as unknown as Prefs, mergedUpdatedAt);
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

function defaultStorage(): StorageLike | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function loadSyncedPrefs(storage: StorageLike | null = defaultStorage()): SyncedPrefs {
  if (!storage) return sanitizeSyncedPrefs({});
  try {
    const raw = storage.getItem(PREFS_STORAGE_KEY);
    return sanitizeSyncedPrefs(raw ? JSON.parse(raw) : {});
  } catch {
    return sanitizeSyncedPrefs({});
  }
}

export function loadPrefs(storage: StorageLike | null = defaultStorage()): Prefs {
  return loadSyncedPrefs(storage).values;
}

export function saveSyncedPrefs(
  synced: SyncedPrefs,
  storage: StorageLike | null = defaultStorage()
): void {
  const clean = sanitizeSyncedPrefs(synced);
  const hasTs = Object.keys(clean.updatedAt).length > 0;
  try {
    storage?.setItem(
      PREFS_STORAGE_KEY,
      JSON.stringify(hasTs ? { ...clean.values, _updatedAt: clean.updatedAt } : clean.values)
    );
  } catch {
    /* storage full / private mode */
  }
}

export function savePrefs(prefs: Prefs, storage: StorageLike | null = defaultStorage()): void {
  saveSyncedPrefs({ values: sanitizePrefs(prefs), updatedAt: {} }, storage);
}

let currentSynced: SyncedPrefs | null = null;
let currentStorage: StorageLike | null = null;
const listeners = new Set<() => void>();
const localChangeListeners = new Set<() => void>();

export function getSyncedPrefs(): SyncedPrefs {
  const storage = defaultStorage();
  if (!currentSynced || currentStorage !== storage) {
    currentStorage = storage;
    currentSynced = loadSyncedPrefs(storage);
  }
  return currentSynced;
}

export function getPrefs(): Prefs {
  return getSyncedPrefs().values;
}

export function updatePrefs(patch: Partial<Prefs>, now = Date.now()): Prefs {
  const prev = getSyncedPrefs();
  const nextValues = sanitizePrefs({ ...prev.values, ...patch });
  const nextUpdatedAt: PrefsUpdatedAt = { ...prev.updatedAt };
  let changed = false;

  for (const key of PREF_KEYS) {
    if (nextValues[key] !== prev.values[key]) {
      nextUpdatedAt[key] = Math.max(now, (prev.updatedAt[key] ?? 0) + 1);
      changed = true;
    }
  }

  if (!changed) return prev.values;

  const nextSynced = sanitizeSyncedPrefs({ values: nextValues, updatedAt: nextUpdatedAt });
  currentStorage = defaultStorage();
  currentSynced = nextSynced;
  saveSyncedPrefs(nextSynced, currentStorage);
  listeners.forEach((l) => l());
  localChangeListeners.forEach((l) => l());
  return nextSynced.values;
}

export function applySyncedPrefs(
  incoming: SyncedPrefs,
  options?: { replaceBefore?: number }
): SyncedPrefs {
  const live = getSyncedPrefs();
  const cleanIncoming = sanitizeSyncedPrefs(incoming);

  let next: SyncedPrefs;
  if (options?.replaceBefore !== undefined) {
    const values: Record<string, unknown> = {};
    const updatedAt: PrefsUpdatedAt = {};
    for (const key of PREF_KEYS) {
      const liveTs = live.updatedAt[key] ?? 0;
      if (liveTs >= options.replaceBefore) {
        values[key] = live.values[key];
        if (liveTs > 0) updatedAt[key] = liveTs;
      } else {
        values[key] = cleanIncoming.values[key];
        const incTs = cleanIncoming.updatedAt[key] ?? 0;
        if (incTs > 0) updatedAt[key] = incTs;
      }
    }
    next = enforceAtLeastOneTaskSource(values as unknown as Prefs, updatedAt);
  } else {
    next = mergePrefs(live, cleanIncoming);
  }

  if (syncedPrefsEqual(live, next)) return live;

  const valuesChanged = PREF_KEYS.some((k) => live.values[k] !== next.values[k]);
  currentStorage = defaultStorage();
  currentSynced = next;
  saveSyncedPrefs(next, currentStorage);
  if (valuesChanged) {
    listeners.forEach((l) => l());
  }
  return next;
}

export function subscribePrefs(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function subscribeLocalPrefsChange(listener: () => void): () => void {
  localChangeListeners.add(listener);
  return () => localChangeListeners.delete(listener);
}

/** Test helper: forget the in-memory copy so the next read hits storage. */
export function resetPrefsCache(): void {
  currentSynced = null;
  currentStorage = null;
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key !== PREFS_STORAGE_KEY && e.key !== null) return;
    currentSynced = null;
    currentStorage = null;
    listeners.forEach((l) => l());
  });
}

export function usePrefs(): [Prefs, (patch: Partial<Prefs>) => Prefs] {
  const prefs = useSyncExternalStore(subscribePrefs, getPrefs, getPrefs);
  return [prefs, updatePrefs];
}
