import { afterEach, describe, expect, it, vi } from 'vitest';
import { SHARE_CACHE, SHARE_PAYLOAD_PATH, SHARE_TEXT_MAX, takeSharedText } from '../shareText';

function stubCache(matchResult: Response | undefined) {
  const cacheObj = {
    match: vi.fn().mockResolvedValue(matchResult),
    delete: vi.fn().mockResolvedValue(true),
  };
  const open = vi.fn().mockResolvedValue(cacheObj);
  vi.stubGlobal('caches', { open });
  return { open, cacheObj };
}

describe('takeSharedText', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('returns null when caches is undefined', async () => {
    vi.stubGlobal('caches', undefined);
    expect(await takeSharedText()).toBeNull();
  });

  it('returns null without deleting when cache entry is absent', async () => {
    const { open, cacheObj } = stubCache(undefined);
    expect(await takeSharedText()).toBeNull();
    expect(open).toHaveBeenCalledWith(SHARE_CACHE);
    expect(cacheObj.match).toHaveBeenCalledWith(SHARE_PAYLOAD_PATH);
    expect(cacheObj.delete).not.toHaveBeenCalled();
  });

  it('reads cached shared text, deletes the cache entry, and returns it', async () => {
    const { open, cacheObj } = stubCache(new Response(JSON.stringify({ text: 'Buy milk' })));
    expect(await takeSharedText()).toBe('Buy milk');
    expect(open).toHaveBeenCalledWith(SHARE_CACHE);
    expect(cacheObj.match).toHaveBeenCalledWith(SHARE_PAYLOAD_PATH);
    expect(cacheObj.delete).toHaveBeenCalledWith(SHARE_PAYLOAD_PATH);
  });

  it('caps returned text at SHARE_TEXT_MAX', async () => {
    const longText = 'x'.repeat(SHARE_TEXT_MAX + 500);
    stubCache(new Response(JSON.stringify({ text: longText })));
    const result = await takeSharedText();
    expect(result).toHaveLength(SHARE_TEXT_MAX);
  });

  it('returns null when payload text is missing, empty, or non-string', async () => {
    for (const payload of [{ text: 123 }, { text: '' }, {}]) {
      const { cacheObj } = stubCache(new Response(JSON.stringify(payload)));
      expect(await takeSharedText()).toBeNull();
      expect(cacheObj.delete).toHaveBeenCalledWith(SHARE_PAYLOAD_PATH);
    }
  });

  it('returns null when cache access or JSON parsing fails', async () => {
    vi.stubGlobal('caches', {
      open: vi.fn().mockRejectedValue(new Error('Cache unavailable')),
    });
    expect(await takeSharedText()).toBeNull();

    stubCache(new Response('not-json'));
    expect(await takeSharedText()).toBeNull();
  });
});
