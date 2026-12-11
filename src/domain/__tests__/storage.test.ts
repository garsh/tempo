import { afterEach, describe, expect, it, vi } from 'vitest';
import { readLocalStorage, removeLocalStorage, writeLocalStorage } from '../storage';

describe('storage helpers', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('reads, writes, and removes keys using an injected custom storage', () => {
    const store = new Map<string, string>();
    const custom = {
      getItem: vi.fn((k: string) => store.get(k) ?? null),
      setItem: vi.fn((k: string, v: string) => {
        store.set(k, v);
      }),
      removeItem: vi.fn((k: string) => {
        store.delete(k);
      }),
    };

    expect(readLocalStorage('missing', custom)).toBeNull();
    writeLocalStorage('k', 'v', custom);
    expect(readLocalStorage('k', custom)).toBe('v');
    removeLocalStorage('k', custom);
    expect(readLocalStorage('k', custom)).toBeNull();
  });

  it('uses global localStorage when no custom storage is passed', () => {
    const getItem = vi.fn().mockReturnValue('abc');
    const setItem = vi.fn();
    const removeItem = vi.fn();
    vi.stubGlobal('localStorage', { getItem, setItem, removeItem });

    expect(readLocalStorage('k')).toBe('abc');
    writeLocalStorage('k', 'def');
    removeLocalStorage('k');

    expect(getItem).toHaveBeenCalledWith('k');
    expect(setItem).toHaveBeenCalledWith('k', 'def');
    expect(removeItem).toHaveBeenCalledWith('k');
  });

  it('swallows errors when storage methods throw', () => {
    const broken = {
      getItem: vi.fn(() => {
        throw new Error('SecurityError');
      }),
      setItem: vi.fn(() => {
        throw new Error('QuotaExceededError');
      }),
      removeItem: vi.fn(() => {
        throw new Error('SecurityError');
      }),
    };

    expect(readLocalStorage('k', broken)).toBeNull();
    expect(() => writeLocalStorage('k', 'v', broken)).not.toThrow();
    expect(() => removeLocalStorage('k', broken)).not.toThrow();
  });

  it('returns null and does not throw when localStorage is undefined', () => {
    vi.stubGlobal('localStorage', undefined);
    expect(readLocalStorage('k')).toBeNull();
    expect(() => writeLocalStorage('k', 'v')).not.toThrow();
    expect(() => removeLocalStorage('k')).not.toThrow();
  });
});
