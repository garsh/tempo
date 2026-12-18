import { beforeEach, describe, expect, it, vi } from 'vitest';

function createStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, String(value)),
    removeItem: (key: string) => void map.delete(key),
    clear: () => void map.clear(),
  };
}

const mockLocalStorage = createStorage();
const mockSessionStorage = createStorage();
(globalThis as unknown as { localStorage: unknown }).localStorage = mockLocalStorage;
(globalThis as unknown as { sessionStorage: unknown }).sessionStorage = mockSessionStorage;

import {
  clearStoredToken,
  ensureGoogleAccessToken,
  getCachedAccessToken,
  getStoredClientId,
  isAuthInteractionError,
  isPopupBlockedError,
  loadGoogleScript,
  requestGoogleAccessToken,
  signOutGoogleSession,
  storeAccessToken,
  applyRemoteSignOut,
} from '../googleAuth';

describe('googleAuth client id resolution', () => {
  beforeEach(() => {
    mockLocalStorage.clear();
    mockSessionStorage.clear();
    clearStoredToken();
  });

  it('returns the build-time client id and ignores any stored override key', () => {
    const envClientId = ((import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined)?.trim() || '');
    expect(getStoredClientId()).toBe(envClientId);

    mockLocalStorage.setItem('tempo_google_client_id', 'custom-client-id.apps.googleusercontent.com');
    expect(getStoredClientId()).toBe(envClientId);
  });

  it('clears any legacy tempo_google_client_id entry from localStorage on module load', async () => {
    mockLocalStorage.setItem('tempo_google_client_id', 'legacy-client-id.apps.googleusercontent.com');
    vi.resetModules();
    await import('../googleAuth');
    expect(mockLocalStorage.getItem('tempo_google_client_id')).toBeNull();
  });

  it('caches the access token in memory and does not write sessionStorage', () => {
    expect(getCachedAccessToken()).toBeNull();

    storeAccessToken('fake-token-123', 3600);
    expect(getCachedAccessToken()).toBe('fake-token-123');
    expect(mockSessionStorage.getItem('tempo_google_access_token')).toBeNull();

    clearStoredToken();
    expect(getCachedAccessToken()).toBeNull();
  });

  it('revokes the in-memory token on sign-out via GIS and calls /api/auth/logout', async () => {
    storeAccessToken('fake-token-123', 3600);
    const revoke = vi.fn((_token: string, done: () => void) => done());
    const previousWindow = (globalThis as { window?: unknown }).window;
    const previousFetch = (globalThis as { fetch?: unknown }).fetch;
    const fetchMock = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('window', { google: { accounts: { oauth2: { revoke } } } });
    try {
      await signOutGoogleSession();
      expect(revoke).toHaveBeenCalledWith('fake-token-123', expect.any(Function));
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/auth/logout',
        expect.objectContaining({
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'X-Tempo-Auth': '1' },
          keepalive: true,
        })
      );
      expect(getCachedAccessToken()).toBeNull();
    } finally {
      if (previousWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        vi.stubGlobal('window', previousWindow);
      }
      if (previousFetch === undefined) {
        delete (globalThis as { fetch?: unknown }).fetch;
      } else {
        vi.stubGlobal('fetch', previousFetch);
      }
    }
  });

  it('considers tokens expired if remaining lifetime is within the 60s skew window', () => {
    // Storing a token with 30s remaining lifetime (less than 60s skew)
    storeAccessToken('short-lived-token', 30);
    expect(getCachedAccessToken()).toBeNull();
  });

  it('returns token when expiration is well beyond the 60s skew window', () => {
    // Storing a token with 300s (5 minutes) remaining lifetime
    storeAccessToken('long-lived-token', 300);
    expect(getCachedAccessToken()).toBe('long-lived-token');
  });

  it('classifies popup_failed_to_open, popup_closed, and interaction_required errors', async () => {
    expect(isPopupBlockedError(new Error('Failed to open popup window'))).toBe(true);
    expect(isPopupBlockedError(new Error('popup_failed_to_open'))).toBe(true);
    expect(isAuthInteractionError(new Error('interaction_required'))).toBe(true);
    expect(isAuthInteractionError(new Error('popup_closed'))).toBe(true);

    const previousWindow = (globalThis as { window?: unknown }).window;
    const previousFetch = (globalThis as { fetch?: unknown }).fetch;
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: 'no_session' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    vi.stubGlobal('fetch', fetchMock);

    const initCodeClient = vi.fn(
      (config: {
        callback: (resp: { code?: string; error?: string }) => void;
        error_callback?: (err: { type?: string; message?: string }) => void;
      }) => ({
        requestCode: vi.fn(() => {
          config.callback({ error: 'interaction_required' });
        }),
      })
    );

    vi.stubGlobal('window', { google: { accounts: { oauth2: { initCodeClient } } } });
    try {
      await expect(
        requestGoogleAccessToken('client.apps.googleusercontent.com', 'silent')
      ).rejects.toMatchObject({
        name: 'GoogleAuthError',
        code: 'interaction_required',
      });

      await expect(
        requestGoogleAccessToken('client.apps.googleusercontent.com', 'interactive')
      ).rejects.toMatchObject({
        name: 'GoogleAuthError',
        code: 'interaction_required',
      });

      initCodeClient.mockImplementationOnce((config) => ({
        requestCode: vi.fn(() =>
          config.error_callback?.({
            type: 'popup_failed_to_open',
            message: 'Failed to open popup window',
          })
        ),
      }));
      await expect(
        requestGoogleAccessToken('client.apps.googleusercontent.com', 'interactive')
      ).rejects.toMatchObject({
        name: 'GoogleAuthError',
        code: 'popup_failed_to_open',
      });

      initCodeClient.mockImplementationOnce((config) => ({
        requestCode: vi.fn(() => config.error_callback?.({ type: 'popup_closed' })),
      }));
      await expect(
        requestGoogleAccessToken('client.apps.googleusercontent.com', 'interactive')
      ).rejects.toMatchObject({
        name: 'GoogleAuthError',
        code: 'popup_closed',
      });
    } finally {
      if (previousWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        vi.stubGlobal('window', previousWindow);
      }
      if (previousFetch === undefined) {
        delete (globalThis as { fetch?: unknown }).fetch;
      } else {
        vi.stubGlobal('fetch', previousFetch);
      }
    }
  });

  it('invokes requestCode synchronously on interactive calls when GIS is already loaded and exchanges code at /api/auth/exchange', async () => {
    const previousWindow = (globalThis as { window?: unknown }).window;
    const previousFetch = (globalThis as { fetch?: unknown }).fetch;
    const fetchMock = vi.fn().mockImplementation(async () =>
      new Response(JSON.stringify({ access_token: 'fresh-token', expires_in: 3600 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    vi.stubGlobal('fetch', fetchMock);

    const requestCode = vi.fn();
    const initCodeClient = vi.fn(
      (config: {
        login_hint?: string;
        select_account?: boolean;
        callback: (resp: { code?: string; error?: string }) => void;
      }) => {
        requestCode.mockImplementation(() => {
          queueMicrotask(() => {
            config.callback({ code: 'auth-code-123' });
          });
        });
        return { requestCode };
      }
    );

    vi.stubGlobal('window', { google: { accounts: { oauth2: { initCodeClient } } } });
    try {
      const promiseWithHint = ensureGoogleAccessToken('client.apps.googleusercontent.com', {
        allowInteractive: true,
        hint: 'user@example.com',
      });
      expect(requestCode).toHaveBeenCalledTimes(1);
      expect(initCodeClient).toHaveBeenCalledWith(
        expect.objectContaining({
          ux_mode: 'popup',
          login_hint: 'user@example.com',
        })
      );
      await expect(promiseWithHint).resolves.toBe('fresh-token');
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/auth/exchange',
        expect.objectContaining({
          method: 'POST',
          credentials: 'same-origin',
          body: JSON.stringify({ code: 'auth-code-123' }),
        })
      );

      clearStoredToken();
      requestCode.mockClear();
      initCodeClient.mockClear();

      const promiseNoHint = ensureGoogleAccessToken('client.apps.googleusercontent.com', {
        allowInteractive: true,
      });
      expect(requestCode).toHaveBeenCalledTimes(1);
      expect(initCodeClient).toHaveBeenCalledWith(
        expect.objectContaining({
          ux_mode: 'popup',
          select_account: true,
        })
      );
      await expect(promiseNoHint).resolves.toBe('fresh-token');
    } finally {
      if (previousWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        vi.stubGlobal('window', previousWindow);
      }
      if (previousFetch === undefined) {
        delete (globalThis as { fetch?: unknown }).fetch;
      } else {
        vi.stubGlobal('fetch', previousFetch);
      }
    }
  });

  it('loadGoogleScript removes failed script tags and recovers on subsequent retry', async () => {
    const previousWindow = (globalThis as { window?: unknown }).window;
    const previousDocument = (globalThis as { document?: unknown }).document;
    const win: Record<string, unknown> = {};
    const scripts: Array<{
      src: string;
      async: boolean;
      defer: boolean;
      onload: (() => void) | null;
      onerror: (() => void) | null;
      remove: ReturnType<typeof vi.fn>;
    }> = [];
    const doc = {
      querySelector: vi.fn(() => scripts[0] ?? null),
      createElement: vi.fn(() => {
        const el = {
          src: '',
          async: false,
          defer: false,
          onload: null as (() => void) | null,
          onerror: null as (() => void) | null,
          remove: vi.fn(() => {
            const idx = scripts.indexOf(el);
            if (idx >= 0) scripts.splice(idx, 1);
          }),
        };
        return el;
      }),
      head: {
        appendChild: vi.fn((el: (typeof scripts)[number]) => {
          scripts.push(el);
        }),
      },
    };
    vi.stubGlobal('window', win);
    vi.stubGlobal('document', doc);

    try {
      // Pre-existing failed script from initial offline page load
      scripts.push({
        src: 'https://accounts.google.com/gsi/client',
        async: true,
        defer: true,
        onload: null,
        onerror: null,
        remove: vi.fn(() => {
          scripts.shift();
        }),
      });

      const firstAttempt = loadGoogleScript();
      expect(scripts).toHaveLength(1);
      scripts[0]!.onerror?.();
      await expect(firstAttempt).rejects.toThrow('Failed to load Google Sign-In script');
      expect(scripts).toHaveLength(0);

      // Next attempt after reconnect appends a new script and resolves once GIS loads
      const secondAttempt = loadGoogleScript();
      expect(scripts).toHaveLength(1);
      win.google = { accounts: { oauth2: { initCodeClient: vi.fn() } } };
      scripts[0]!.onload?.();
      await expect(secondAttempt).resolves.toBeUndefined();
    } finally {
      if (previousWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        vi.stubGlobal('window', previousWindow);
      }
      if (previousDocument === undefined) {
        delete (globalThis as { document?: unknown }).document;
      } else {
        vi.stubGlobal('document', previousDocument);
      }
    }
  });

  it('refreshes silently via /api/auth/refresh without loading GIS, deduping concurrent calls, and handles 401/503/offline', async () => {
    const previousWindow = (globalThis as { window?: unknown }).window;
    const previousFetch = (globalThis as { fetch?: unknown }).fetch;
    const previousNavigator = (globalThis as { navigator?: unknown }).navigator;
    vi.stubGlobal('window', {});
    vi.stubGlobal('navigator', { onLine: true });

    try {
      let resolveRefresh!: (resp: Response) => void;
      const fetchMock = vi.fn(
        (_url: string, _init?: RequestInit) =>
          new Promise<Response>((resolve) => {
            resolveRefresh = resolve;
          })
      );
      vi.stubGlobal('fetch', fetchMock);

      const p1 = ensureGoogleAccessToken('client.apps.googleusercontent.com', {
        allowInteractive: false,
      });
      const p2 = ensureGoogleAccessToken('client.apps.googleusercontent.com', {
        allowInteractive: false,
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0]!;
      expect(url).toBe('/api/auth/refresh');
      expect(init?.method).toBe('POST');
      expect(init?.credentials).toBe('same-origin');
      expect(new Headers(init?.headers).get('X-Tempo-Auth')).toBe('1');

      resolveRefresh(
        new Response(JSON.stringify({ access_token: 'proxy-token', expires_in: 3600 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );
      await expect(Promise.all([p1, p2])).resolves.toEqual(['proxy-token', 'proxy-token']);

      clearStoredToken();
      fetchMock.mockResolvedValueOnce(
        new Response(JSON.stringify({ error: 'upstream_unavailable' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        })
      );
      const err503 = await ensureGoogleAccessToken('client.apps.googleusercontent.com', {
        allowInteractive: false,
      }).catch((e: unknown) => e);
      expect(err503).toBeInstanceOf(Error);
      expect(isAuthInteractionError(err503)).toBe(false);

      fetchMock.mockResolvedValueOnce(
        new Response(JSON.stringify({ error: 'no_session' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        })
      );
      await expect(
        ensureGoogleAccessToken('client.apps.googleusercontent.com', {
          allowInteractive: false,
        })
      ).rejects.toMatchObject({
        name: 'GoogleAuthError',
        code: 'interaction_required',
      });

      vi.stubGlobal('navigator', { onLine: false });
      await expect(
        ensureGoogleAccessToken('client.apps.googleusercontent.com', {
          allowInteractive: false,
        })
      ).rejects.toMatchObject({ name: 'AuthOfflineError' });
    } finally {
      if (previousWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        vi.stubGlobal('window', previousWindow);
      }
      if (previousFetch === undefined) {
        delete (globalThis as { fetch?: unknown }).fetch;
      } else {
        vi.stubGlobal('fetch', previousFetch);
      }
      if (previousNavigator === undefined) {
        delete (globalThis as { navigator?: unknown }).navigator;
      } else {
        vi.stubGlobal('navigator', previousNavigator);
      }
    }
  });

  it('drops in-flight interactive code exchange when signed out mid-flight', async () => {
    const previousWindow = (globalThis as { window?: unknown }).window;
    const previousFetch = (globalThis as { fetch?: unknown }).fetch;
    let resolveExchange!: (resp: Response) => void;
    const fetchMock = vi.fn(
      (url: string) =>
        url === '/api/auth/logout'
          ? Promise.resolve(new Response(JSON.stringify({ ok: true }), { status: 200 }))
          : new Promise<Response>((resolve) => {
              resolveExchange = resolve;
            })
    );
    vi.stubGlobal('fetch', fetchMock);

    const initCodeClient = vi.fn(
      (config: { callback: (resp: { code?: string }) => void }) => ({
        requestCode: vi.fn(() => config.callback({ code: 'midflight-code' })),
      })
    );
    vi.stubGlobal('window', { google: { accounts: { oauth2: { initCodeClient } } } });

    try {
      const pending = ensureGoogleAccessToken('client.apps.googleusercontent.com', {
        allowInteractive: true,
      });
      await signOutGoogleSession();
      resolveExchange(
        new Response(JSON.stringify({ access_token: 'late-token', expires_in: 3600 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );
      await expect(pending).rejects.toThrow('Signed out');
      expect(getCachedAccessToken()).toBeNull();
    } finally {
      if (previousWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        vi.stubGlobal('window', previousWindow);
      }
      if (previousFetch === undefined) {
        delete (globalThis as { fetch?: unknown }).fetch;
      } else {
        vi.stubGlobal('fetch', previousFetch);
      }
    }
  });

  it('applyRemoteSignOut revokes an active in-memory token held by the tab', async () => {
    storeAccessToken('fake-token-123', 3600);
    const revoke = vi.fn((_token: string, done: () => void) => done());
    const previousWindow = (globalThis as { window?: unknown }).window;
    vi.stubGlobal('window', { google: { accounts: { oauth2: { revoke } } } });
    try {
      applyRemoteSignOut();
      expect(revoke).toHaveBeenCalledWith('fake-token-123', expect.any(Function));
      expect(getCachedAccessToken()).toBeNull();
    } finally {
      if (previousWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        vi.stubGlobal('window', previousWindow);
      }
    }
  });

  it('signOutGoogleSession falls back to POST https://oauth2.googleapis.com/revoke when GIS revoke invokes done({ successful: false }) or times out after 5_000 ms', async () => {
    vi.useFakeTimers();
    const previousWindow = (globalThis as { window?: unknown }).window;
    const previousFetch = (globalThis as { fetch?: unknown }).fetch;
    const fetchMock = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal('fetch', fetchMock);
    const revokeFail = vi.fn(
      (_token: string, done: (response?: { successful?: boolean }) => void) => {
        setTimeout(() => done({ successful: false }), 100);
      }
    );
    vi.stubGlobal('window', { google: { accounts: { oauth2: { revoke: revokeFail } } } });
    try {
      storeAccessToken('fake-token-fail', 3600);
      const pendingFail = signOutGoogleSession();
      await vi.advanceTimersByTimeAsync(100);
      await pendingFail;
      expect(revokeFail).toHaveBeenCalledWith('fake-token-fail', expect.any(Function));
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/auth/logout',
        expect.objectContaining({ method: 'POST' })
      );
      expect(fetchMock).toHaveBeenCalledWith('https://oauth2.googleapis.com/revoke', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'token=fake-token-fail',
      });

      fetchMock.mockClear();
      const revokeHang = vi.fn();
      vi.stubGlobal('window', { google: { accounts: { oauth2: { revoke: revokeHang } } } });
      storeAccessToken('fake-token-timeout', 3600);
      const pendingTimeout = signOutGoogleSession();
      await vi.advanceTimersByTimeAsync(5_000);
      await pendingTimeout;
      expect(revokeHang).toHaveBeenCalledWith('fake-token-timeout', expect.any(Function));
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/auth/logout',
        expect.objectContaining({ method: 'POST' })
      );
      expect(fetchMock).toHaveBeenCalledWith('https://oauth2.googleapis.com/revoke', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'token=fake-token-timeout',
      });
    } finally {
      vi.useRealTimers();
      if (previousWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        vi.stubGlobal('window', previousWindow);
      }
      if (previousFetch === undefined) {
        delete (globalThis as { fetch?: unknown }).fetch;
      } else {
        vi.stubGlobal('fetch', previousFetch);
      }
    }
  });
});
