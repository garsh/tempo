import { afterEach, describe, expect, it, vi } from 'vitest';
import { newId } from '../id';

const UUID_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe('newId', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('uses crypto.randomUUID() when available', () => {
    const uuid = '123e4567-e89b-42d3-a456-426614174000';
    vi.stubGlobal('crypto', {
      randomUUID: vi.fn().mockReturnValue(uuid),
    });

    expect(newId()).toBe(uuid);
    expect(crypto.randomUUID).toHaveBeenCalledTimes(1);
  });

  it('falls back to crypto.getRandomValues when crypto.randomUUID is unavailable', () => {
    vi.stubGlobal('crypto', {
      getRandomValues: vi.fn((arr: Uint8Array) => {
        arr.fill(0xff);
        return arr;
      }),
    });

    const id = newId();
    expect(id).toMatch(UUID_V4_RE);
    expect(id).toBe('ffffffff-ffff-4fff-bfff-ffffffffffff');
    expect(crypto.getRandomValues).toHaveBeenCalledTimes(1);
  });

  it('falls back to Math.random when crypto is undefined', () => {
    vi.stubGlobal('crypto', undefined);
    expect(newId()).toMatch(UUID_V4_RE);
  });
});
