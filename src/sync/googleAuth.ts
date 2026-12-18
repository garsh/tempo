import { removeLocalStorage } from '../domain/storage';

// Google Identity Services OAuth Helper

declare global {
  interface Window {
    google?: {
      accounts: {
        oauth2: {
          initCodeClient: (config: {
            client_id: string;
            scope: string;
            ux_mode?: 'popup' | 'redirect';
            login_hint?: string;
            select_account?: boolean;
            callback: (response: {
              code?: string;
              error?: string;
              error_description?: string;
            }) => void;
            error_callback?: (err: { type?: string; message?: string }) => void;
          }) => {
            requestCode: () => void;
          };
          /** Present when the GIS script has loaded. Revokes an access token. */
          revoke?: (
            accessToken: string,
            done: (response?: { successful?: boolean; error?: string; error_description?: string }) => void
          ) => void;
        };
      };
    };
  }
}

const SCOPES = 'https://www.googleapis.com/auth/drive.appdata';
const TOKEN_KEY = 'tempo_google_access_token';
const EXPIRES_KEY = 'tempo_google_token_expires_at';
const CLIENT_ID_KEY = 'tempo_google_client_id';
const SIGNOUT_CHANNEL = 'tempo-auth-signout';

/** Skew so we refresh slightly before real expiry. */
const EXPIRY_SKEW_MS = 60_000;
const GIS_SCRIPT_URL = 'https://accounts.google.com/gsi/client';
const GIS_SCRIPT_LOAD_TIMEOUT_MS = 15_000;
const GIS_REVOKE_TIMEOUT_MS = 5_000;
const AUTH_API_BASE = '/api/auth';
const AUTH_CSRF_HEADER = 'X-Tempo-Auth';
const PROXY_TIMEOUT_MS = 15_000;

type CachedToken = { token: string; expiresAt: number };

/** In-memory only. A reload uses the stateless refresh proxy instead of reading storage. */
let cachedToken: CachedToken | null = null;
let authGeneration = 0;
let loadScriptPromise: Promise<void> | null = null;
let inflightSilentRefresh: Promise<string> | null = null;

export class AuthOfflineError extends Error {
  constructor() {
    super('Offline; sync paused');
    this.name = 'AuthOfflineError';
  }
}

export function getAuthGeneration(): number {
  return authGeneration;
}

export function getStoredClientId(): string {
  const envId = (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined)?.trim();
  return envId || '';
}

function forgetLegacyCustomClientId(): void {
  removeLocalStorage(CLIENT_ID_KEY);
}

function forgetLegacySessionToken(): void {
  try {
    if (typeof sessionStorage === 'undefined') return;
    sessionStorage.removeItem(TOKEN_KEY);
    sessionStorage.removeItem(EXPIRES_KEY);
  } catch {
    /* private mode */
  }
}

// Older builds allowed a custom Client ID override and persisted the Drive token in sessionStorage.
forgetLegacyCustomClientId();
forgetLegacySessionToken();

export function clearStoredToken(): void {
  cachedToken = null;
  forgetLegacySessionToken();
}

export function storeAccessToken(token: string, expiresInSec?: number): void {
  const ttl = (expiresInSec && expiresInSec > 0 ? expiresInSec : 3600) * 1000;
  cachedToken = { token, expiresAt: Date.now() + ttl };
  forgetLegacySessionToken();
}

export function getCachedAccessToken(): string | null {
  if (!cachedToken) return null;
  if (Date.now() >= cachedToken.expiresAt - EXPIRY_SKEW_MS) {
    clearStoredToken();
    return null;
  }
  return cachedToken.token;
}

export function loadGoogleScript(): Promise<void> {
  if (typeof window === 'undefined') {
    return Promise.resolve();
  }
  if (isGoogleScriptLoaded()) {
    return Promise.resolve();
  }
  if (loadScriptPromise) {
    return loadScriptPromise;
  }

  const existing = document.querySelector(`script[src="${GIS_SCRIPT_URL}"]`);
  existing?.remove();

  loadScriptPromise = new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = GIS_SCRIPT_URL;
    script.async = true;
    script.defer = true;

    let settled = false;
    const cleanup = () => {
      clearTimeout(timer);
      script.onload = null;
      script.onerror = null;
    };

    const fail = (message: string) => {
      if (settled) return;
      settled = true;
      cleanup();
      script.remove();
      loadScriptPromise = null;
      reject(new Error(message));
    };

    const timer = setTimeout(() => {
      fail('Timed out loading Google Sign-In script');
    }, GIS_SCRIPT_LOAD_TIMEOUT_MS);

    script.onload = () => {
      if (settled) return;
      settled = true;
      cleanup();
      loadScriptPromise = null;
      if (isGoogleScriptLoaded()) {
        resolve();
      } else {
        script.remove();
        reject(new Error('Google Sign-In script loaded without OAuth client'));
      }
    };

    script.onerror = () => {
      fail('Failed to load Google Sign-In script');
    };

    document.head.appendChild(script);
  });

  return loadScriptPromise;
}

export type TokenRequestMode = 'interactive' | 'silent';

export type AuthErrorCode =
  | 'popup_failed_to_open'
  | 'popup_closed'
  | 'interaction_required'
  | 'unknown';

const POPUP_BLOCKED_RE = /popup_failed_to_open|failed to open popup/i;
const INTERACTION_ERROR_RE =
  /interaction_required|login_required|consent_required|access_denied|user_logged_out|popup_closed|user_closed/i;

export class GoogleAuthError extends Error {
  readonly code: AuthErrorCode;

  constructor(message: string, code: AuthErrorCode) {
    super(message);
    this.name = 'GoogleAuthError';
    this.code = code;
  }
}

export function isPopupBlockedError(err: unknown): boolean {
  if (err instanceof GoogleAuthError) return err.code === 'popup_failed_to_open';
  const message = err instanceof Error ? err.message : String(err);
  return POPUP_BLOCKED_RE.test(message);
}

export function isAuthInteractionError(err: unknown): boolean {
  if (err instanceof GoogleAuthError) {
    return err.code === 'interaction_required' || err.code === 'popup_closed';
  }
  const message = err instanceof Error ? err.message : String(err);
  return INTERACTION_ERROR_RE.test(message);
}

export function isGoogleScriptLoaded(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.google?.accounts?.oauth2?.initCodeClient === 'function'
  );
}

async function fetchAuthProxy(path: string, init: RequestInit = {}): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROXY_TIMEOUT_MS);
  try {
    const headers = new Headers(init.headers);
    headers.set(AUTH_CSRF_HEADER, '1');
    return await fetch(`${AUTH_API_BASE}${path}`, {
      ...init,
      credentials: 'same-origin',
      headers,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

async function parseProxyJson(resp: Response): Promise<Record<string, unknown> | null> {
  try {
    const parsed: unknown = await resp.json();
    if (typeof parsed === 'object' && parsed !== null) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    /* ignore invalid or empty JSON */
  }
  return null;
}

/**
 * Refresh the 1-hour Drive access token invisibly via the stateless `/api/auth/refresh`
 * proxy using the browser's `HttpOnly` refresh cookie (zero OAuth popup or flash).
 */
async function refreshAccessTokenViaProxy(): Promise<string> {
  if (inflightSilentRefresh) return inflightSilentRefresh;

  const startGeneration = authGeneration;
  const pending = (async () => {
    let resp: Response;
    try {
      resp = await fetchAuthProxy('/refresh', { method: 'POST' });
    } catch {
      if (browserIsOffline()) throw new AuthOfflineError();
      throw new Error('Failed to refresh Google session');
    }

    const data = await parseProxyJson(resp);
    if (authGeneration !== startGeneration) {
      throw new Error('Signed out');
    }

    if (resp.status === 401) {
      clearStoredToken();
      const errCode = typeof data?.error === 'string' ? data.error : 'interaction_required';
      throw new GoogleAuthError(errCode, 'interaction_required');
    }

    if (!resp.ok) {
      const errCode = typeof data?.error === 'string' ? data.error : 'upstream_unavailable';
      throw new Error(errCode);
    }

    const accessToken = typeof data?.access_token === 'string' ? data.access_token : '';
    if (!accessToken) {
      throw new Error('No access token returned from auth refresh.');
    }

    const expiresIn = typeof data?.expires_in === 'number' ? data.expires_in : undefined;
    storeAccessToken(accessToken, expiresIn);
    return accessToken;
  })();

  inflightSilentRefresh = pending;
  try {
    return await pending;
  } finally {
    if (inflightSilentRefresh === pending) {
      inflightSilentRefresh = null;
    }
  }
}

async function exchangeAuthCodeViaProxy(code: string, startGeneration: number): Promise<string> {
  let resp: Response;
  try {
    resp = await fetchAuthProxy('/exchange', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code }),
    });
  } catch {
    if (browserIsOffline()) throw new AuthOfflineError();
    throw new Error('Failed to exchange Google sign-in code.');
  }

  const data = await parseProxyJson(resp);
  if (authGeneration !== startGeneration) {
    throw new Error('Signed out');
  }

  if (resp.status === 401) {
    clearStoredToken();
    const errCode = typeof data?.error === 'string' ? data.error : 'interaction_required';
    throw new GoogleAuthError(errCode, 'interaction_required');
  }

  if (!resp.ok) {
    const errCode =
      typeof data?.error === 'string' ? data.error : 'Failed to exchange Google sign-in code.';
    throw new Error(errCode);
  }

  const accessToken = typeof data?.access_token === 'string' ? data.access_token : '';
  if (!accessToken) {
    throw new Error('No access token returned from Google Sign-In.');
  }

  const expiresIn = typeof data?.expires_in === 'number' ? data.expires_in : undefined;
  storeAccessToken(accessToken, expiresIn);
  return accessToken;
}

/**
 * Request a Drive AppData access token.
 * - interactive: opens Google's Authorization Code popup and exchanges the code at `/api/auth/exchange`
 * - silent: posts to `/api/auth/refresh` using the `HttpOnly` refresh cookie (no popup)
 * The access token stays in memory for this page load only.
 */
export function requestGoogleAccessToken(
  clientId: string,
  mode: TokenRequestMode = 'interactive',
  opts: { hint?: string } = {}
): Promise<string> {
  const cached = getCachedAccessToken();
  if (cached) return Promise.resolve(cached);

  if (mode === 'silent') {
    return refreshAccessTokenViaProxy();
  }

  return new Promise((resolve, reject) => {
    if (
      typeof window === 'undefined' ||
      typeof window.google?.accounts?.oauth2?.initCodeClient !== 'function'
    ) {
      reject(new Error('Google Identity Services script not loaded.'));
      return;
    }

    const startGeneration = authGeneration;
    let settled = false;

    const finishResolve = (token: string) => {
      if (settled) return;
      settled = true;
      resolve(token);
    };

    const finishReject = (err: unknown) => {
      if (settled) return;
      settled = true;
      reject(err);
    };

    try {
      const client = window.google.accounts.oauth2.initCodeClient({
        client_id: clientId,
        scope: SCOPES,
        ux_mode: 'popup',
        ...(opts.hint ? { login_hint: opts.hint } : { select_account: true }),
        callback: (resp) => {
          if (authGeneration !== startGeneration) {
            finishReject(new Error('Signed out'));
            return;
          }
          if (resp.error) {
            clearStoredToken();
            finishReject(
              new GoogleAuthError(
                resp.error,
                INTERACTION_ERROR_RE.test(resp.error) ? 'interaction_required' : 'unknown'
              )
            );
          } else if (resp.code) {
            void exchangeAuthCodeViaProxy(resp.code, startGeneration).then(
              finishResolve,
              finishReject
            );
          } else {
            finishReject(new Error('No authorization code returned from Google Sign-In.'));
          }
        },
        error_callback: (err) => {
          const rawMessage = err?.message || err?.type || 'Token request failed';
          if (err?.type === 'popup_failed_to_open' || POPUP_BLOCKED_RE.test(rawMessage)) {
            finishReject(
              new GoogleAuthError(
                err?.message || 'Failed to open popup window',
                'popup_failed_to_open'
              )
            );
          } else if (err?.type === 'popup_closed') {
            finishReject(new GoogleAuthError(rawMessage, 'popup_closed'));
          } else {
            finishReject(new GoogleAuthError(rawMessage, 'unknown'));
          }
        },
      });

      client.requestCode();
    } catch (err) {
      finishReject(err);
    }
  });
}

function browserIsOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

/**
 * Prefer the in-memory token; otherwise refresh silently via `/api/auth/refresh`
 * or start an interactive GIS code popup.
 * Interactive requests run synchronously once the GIS script is loaded so
 * browser user-gesture activation is preserved for OAuth popups.
 * Offline reloads fail soft with AuthOfflineError so the cached account stays put.
 */
export async function ensureGoogleAccessToken(
  clientId: string,
  opts: { allowInteractive?: boolean; hint?: string } = {}
): Promise<string> {
  const cached = getCachedAccessToken();
  if (cached) return cached;

  if (browserIsOffline()) throw new AuthOfflineError();

  if (!opts.allowInteractive) {
    return requestGoogleAccessToken(clientId, 'silent', { hint: opts.hint });
  }

  if (!isGoogleScriptLoaded()) {
    await loadGoogleScript();
    if (browserIsOffline()) throw new AuthOfflineError();
  }

  return requestGoogleAccessToken(clientId, 'interactive', { hint: opts.hint });
}

function broadcastSignOut(): void {
  if (typeof BroadcastChannel === 'undefined') return;
  try {
    const channel = new BroadcastChannel(SIGNOUT_CHANNEL);
    channel.postMessage({ type: 'signout' });
    channel.close();
  } catch {
    /* ignore */
  }
}

function dropLocalAuthState(): string | null {
  const token = cachedToken?.token ?? null;
  authGeneration += 1;
  inflightSilentRefresh = null;
  clearStoredToken();
  return token;
}

/** Other tabs (and this tab's listener) drop the in-memory token, stop sync, and revoke any live token. */
export function applyRemoteSignOut(): void {
  const token = dropLocalAuthState();
  if (token) void revokeTokenBestEffort(token);
}

export function subscribeGoogleSignOut(listener: () => void): () => void {
  if (typeof BroadcastChannel === 'undefined') return () => {};
  const channel = new BroadcastChannel(SIGNOUT_CHANNEL);
  const onMessage = () => listener();
  channel.addEventListener('message', onMessage);
  return () => {
    channel.removeEventListener('message', onMessage);
    channel.close();
  };
}

async function revokeWithGis(token: string): Promise<boolean> {
  const revoke = typeof window !== 'undefined' ? window.google?.accounts?.oauth2?.revoke : undefined;
  if (!revoke) return false;
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(ok);
    };
    const timer = setTimeout(() => finish(false), GIS_REVOKE_TIMEOUT_MS);
    try {
      revoke(token, (resp) => finish(resp?.successful !== false));
    } catch {
      finish(false);
    }
  });
}

async function revokeWithHttp(token: string): Promise<void> {
  try {
    await fetch('https://oauth2.googleapis.com/revoke', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `token=${encodeURIComponent(token)}`,
    });
  } catch {
    /* offline or blocked; local sign-out still stands */
  }
}

async function revokeTokenBestEffort(token: string): Promise<void> {
  const revoked = await revokeWithGis(token);
  if (!revoked) await revokeWithHttp(token);
}

async function logoutProxyBestEffort(): Promise<void> {
  try {
    await fetch(`${AUTH_API_BASE}/logout`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { [AUTH_CSRF_HEADER]: '1' },
      keepalive: true,
    });
  } catch {
    /* offline or blocked; local sign-out still stands */
  }
}

/**
 * Drop the token, tell other tabs, clear the refresh cookie, and best-effort revoke at Google.
 * Does not block on the network. Does not delete local tasks.
 */
export async function signOutGoogleSession(): Promise<void> {
  const token = dropLocalAuthState();
  broadcastSignOut();
  await Promise.all([
    logoutProxyBestEffort(),
    token ? revokeTokenBestEffort(token) : Promise.resolve(),
  ]);
}
