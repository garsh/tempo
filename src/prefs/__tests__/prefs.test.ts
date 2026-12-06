import { describe, it, expect, beforeEach } from 'vitest';
import {
  DEFAULT_PREFS,
  PREFS_STORAGE_KEY,
  loadPrefs,
  sanitizePrefs,
  savePrefs,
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
  });

  it('returns defaults on a fresh profile', () => {
    const p = loadPrefs(storage);
    expect(p).toEqual(DEFAULT_PREFS);
    expect(p.theme).toBe('system');
    expect(p.newTaskPosition).toBe('bottom');
    expect(p.showOverdue).toBe(true);
    expect(p.showDated).toBe(true);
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

  it('prevents both showDated and showUndated from being false simultaneously', () => {
    const coerced = sanitizePrefs({ showDated: false, showUndated: false });
    expect(coerced.showDated).toBe(true);
    expect(coerced.showUndated).toBe(false);

    const datedOnly = sanitizePrefs({ showDated: true, showUndated: false });
    expect(datedOnly.showDated).toBe(true);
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
});
