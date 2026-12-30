import { createServer, type Server } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseEncryptionKeys, sealRefreshToken, unsealRefreshToken } from '../crypto.ts';
import { GoogleAuthProxyError } from '../google.ts';
import {
  createAuthHandler,
  type AuthServerConfig,
  type AuthServerDeps,
} from '../server.ts';

const TEST_HEX_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

function makeConfig(overrides: Partial<AuthServerConfig> = {}): AuthServerConfig {
  return {
    clientId: 'test-client-id',
    clientSecret: 'test-client-secret',
    cookieKeys: parseEncryptionKeys(TEST_HEX_KEY),
    allowedOrigins: new Set(['https://tempo.bot.nu']),
    secureCookies: true,
    ...overrides,
  };
}

const activeServers = new Set<Server>();

async function startTestServer(
  config: AuthServerConfig = makeConfig(),
  deps: AuthServerDeps = {}
): Promise<string> {
  const handler = createAuthHandler(config, deps);
  const server = createServer((req, res) => {
    void handler(req, res);
  });
  activeServers.add(server);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    throw new Error('Unexpected server address');
  }
  return `http://127.0.0.1:${addr.port}`;
}

afterEach(async () => {
  await Promise.all(
    Array.from(activeServers).map(
      (srv) =>
        new Promise<void>((resolve) => {
          srv.close(() => resolve());
        })
    )
  );
  activeServers.clear();
});

describe('auth-server HTTP handler', () => {
  it('GET /api/auth/health returns 200 { ok: true } with Cache-Control: no-store', async () => {
    const baseUrl = await startTestServer();
    const resp = await fetch(`${baseUrl}/api/auth/health`);
    expect(resp.status).toBe(200);
    expect(resp.headers.get('cache-control')).toBe('no-store');
    expect(await resp.json()).toEqual({ ok: true });
  });

  it('returns 405 for wrong method and 404 for unknown paths', async () => {
    const baseUrl = await startTestServer();

    const wrongMethod = await fetch(`${baseUrl}/api/auth/refresh`, { method: 'GET' });
    expect(wrongMethod.status).toBe(405);
    expect(await wrongMethod.json()).toEqual({ error: 'method_not_allowed' });

    const wrongHealthMethod = await fetch(`${baseUrl}/api/auth/health`, { method: 'POST' });
    expect(wrongHealthMethod.status).toBe(405);

    const notFound = await fetch(`${baseUrl}/api/auth/unknown`, { method: 'POST' });
    expect(notFound.status).toBe(404);
    expect(await notFound.json()).toEqual({ error: 'not_found' });
  });

  describe('CSRF protection on POST endpoints', () => {
    const endpoints = ['/api/auth/exchange', '/api/auth/refresh', '/api/auth/logout'] as const;

    for (const endpoint of endpoints) {
      it(`rejects ${endpoint} when X-Tempo-Auth header is missing`, async () => {
        const baseUrl = await startTestServer();
        const resp = await fetch(`${baseUrl}${endpoint}`, {
          method: 'POST',
          headers: { Origin: 'https://tempo.bot.nu' },
        });
        expect(resp.status).toBe(403);
        expect(await resp.json()).toEqual({ error: 'forbidden' });
      });

      it(`rejects ${endpoint} when Origin is untrusted`, async () => {
        const baseUrl = await startTestServer();
        const resp = await fetch(`${baseUrl}${endpoint}`, {
          method: 'POST',
          headers: {
            'X-Tempo-Auth': '1',
            Origin: 'https://evil.example',
          },
        });
        expect(resp.status).toBe(403);
        expect(await resp.json()).toEqual({ error: 'forbidden' });
      });

      it(`rejects ${endpoint} when Sec-Fetch-Site is cross-site`, async () => {
        const baseUrl = await startTestServer();
        const resp = await fetch(`${baseUrl}${endpoint}`, {
          method: 'POST',
          headers: {
            'X-Tempo-Auth': '1',
            Origin: 'https://tempo.bot.nu',
            'Sec-Fetch-Site': 'cross-site',
          },
        });
        expect(resp.status).toBe(403);
        expect(await resp.json()).toEqual({ error: 'forbidden' });
      });
    }
  });

  describe('POST /api/auth/exchange', () => {
    it('exchanges auth code, seals refresh token into HttpOnly Secure cookie, and returns access token', async () => {
      const config = makeConfig();
      const exchangeAuthCode = vi.fn().mockResolvedValue({
        accessToken: 'access-123',
        expiresIn: 3599,
        refreshToken: '1//refresh-abc',
      });
      const baseUrl = await startTestServer(config, { exchangeAuthCode });

      const resp = await fetch(`${baseUrl}/api/auth/exchange`, {
        method: 'POST',
        headers: {
          'X-Tempo-Auth': '1',
          Origin: 'https://tempo.bot.nu',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ code: 'auth-code-1' }),
      });

      expect(resp.status).toBe(200);
      expect(resp.headers.get('cache-control')).toBe('no-store');
      expect(await resp.json()).toEqual({ access_token: 'access-123', expires_in: 3599 });
      expect(exchangeAuthCode).toHaveBeenCalledWith('auth-code-1', {
        clientId: 'test-client-id',
        clientSecret: 'test-client-secret',
      });

      const setCookie = resp.headers.get('set-cookie') || '';
      expect(setCookie).toContain('tempo_rt=v1.');
      expect(setCookie).toContain('Path=/api/auth');
      expect(setCookie).toContain('HttpOnly');
      expect(setCookie).toContain('SameSite=Lax');
      expect(setCookie).toContain('Max-Age=15552000');
      expect(setCookie).toContain('Secure');

      const cookieValue = setCookie.split(';')[0]!.slice('tempo_rt='.length);
      expect(unsealRefreshToken(cookieValue, config.cookieKeys)).toBe('1//refresh-abc');
    });

    it('rejects missing/empty code and invalid JSON with 400 and oversized body with 413', async () => {
      const baseUrl = await startTestServer();

      const emptyCode = await fetch(`${baseUrl}/api/auth/exchange`, {
        method: 'POST',
        headers: {
          'X-Tempo-Auth': '1',
          Origin: 'https://tempo.bot.nu',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ code: '   ' }),
      });
      expect(emptyCode.status).toBe(400);
      expect(await emptyCode.json()).toEqual({ error: 'invalid_request' });

      const badJson = await fetch(`${baseUrl}/api/auth/exchange`, {
        method: 'POST',
        headers: {
          'X-Tempo-Auth': '1',
          Origin: 'https://tempo.bot.nu',
          'Content-Type': 'application/json',
        },
        body: '{not-json',
      });
      expect(badJson.status).toBe(400);
      expect(await badJson.json()).toEqual({ error: 'invalid_request' });

      const oversized = await fetch(`${baseUrl}/api/auth/exchange`, {
        method: 'POST',
        headers: {
          'X-Tempo-Auth': '1',
          Origin: 'https://tempo.bot.nu',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ code: 'x'.repeat(5000) }),
      });
      expect(oversized.status).toBe(413);
      expect(await oversized.json()).toEqual({ error: 'payload_too_large' });
    });

    it('omits Secure attribute when secureCookies is false', async () => {
      const config = makeConfig({ secureCookies: false });
      const exchangeAuthCode = vi.fn().mockResolvedValue({
        accessToken: 'dev-access',
        expiresIn: 3600,
        refreshToken: '1//dev-refresh',
      });
      const baseUrl = await startTestServer(config, { exchangeAuthCode });

      const resp = await fetch(`${baseUrl}/api/auth/exchange`, {
        method: 'POST',
        headers: {
          'X-Tempo-Auth': '1',
          Origin: 'https://tempo.bot.nu',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ code: 'dev-code' }),
      });

      expect(resp.status).toBe(200);
      const setCookie = resp.headers.get('set-cookie') || '';
      expect(setCookie).toContain('HttpOnly');
      expect(setCookie).not.toContain('Secure');
    });
  });

  describe('POST /api/auth/refresh', () => {
    it('refreshes access token from sealed cookie and rolls cookie', async () => {
      const config = makeConfig();
      const sealed = sealRefreshToken('1//orig-rt', config.cookieKeys[0]);
      const refreshAccessToken = vi.fn().mockResolvedValue({
        accessToken: 'fresh-access-token',
        expiresIn: 3600,
      });
      const baseUrl = await startTestServer(config, { refreshAccessToken });

      const resp = await fetch(`${baseUrl}/api/auth/refresh`, {
        method: 'POST',
        headers: {
          'X-Tempo-Auth': '1',
          Origin: 'https://tempo.bot.nu',
          Cookie: `tempo_rt=${sealed}`,
        },
      });

      expect(resp.status).toBe(200);
      expect(await resp.json()).toEqual({
        access_token: 'fresh-access-token',
        expires_in: 3600,
      });
      expect(refreshAccessToken).toHaveBeenCalledWith('1//orig-rt', {
        clientId: 'test-client-id',
        clientSecret: 'test-client-secret',
      });

      const setCookie = resp.headers.get('set-cookie') || '';
      expect(setCookie).toContain('tempo_rt=v1.');
      expect(setCookie).toContain('Max-Age=15552000');
      const rolled = setCookie.split(';')[0]!.slice('tempo_rt='.length);
      expect(rolled).not.toBe(sealed);
      expect(unsealRefreshToken(rolled, config.cookieKeys)).toBe('1//orig-rt');
    });

    it('returns 401 no_session and clears cookie when cookie is missing or tampered', async () => {
      const baseUrl = await startTestServer();

      const missing = await fetch(`${baseUrl}/api/auth/refresh`, {
        method: 'POST',
        headers: { 'X-Tempo-Auth': '1', Origin: 'https://tempo.bot.nu' },
      });
      expect(missing.status).toBe(401);
      expect(await missing.json()).toEqual({ error: 'no_session' });
      expect(missing.headers.get('set-cookie')).toContain('tempo_rt=;');
      expect(missing.headers.get('set-cookie')).toContain('Max-Age=0');

      const tampered = await fetch(`${baseUrl}/api/auth/refresh`, {
        method: 'POST',
        headers: {
          'X-Tempo-Auth': '1',
          Origin: 'https://tempo.bot.nu',
          Cookie: 'tempo_rt=v1.bad.bad.bad',
        },
      });
      expect(tampered.status).toBe(401);
      expect(await tampered.json()).toEqual({ error: 'no_session' });
      expect(tampered.headers.get('set-cookie')).toContain('Max-Age=0');
    });

    it('returns 401 and clears cookie when Google rejects with interaction_required', async () => {
      const config = makeConfig();
      const sealed = sealRefreshToken('1//revoked-rt', config.cookieKeys[0]);
      const refreshAccessToken = vi
        .fn()
        .mockRejectedValue(new GoogleAuthProxyError('interaction_required', 401, 'revoked'));
      const baseUrl = await startTestServer(config, { refreshAccessToken });

      const resp = await fetch(`${baseUrl}/api/auth/refresh`, {
        method: 'POST',
        headers: {
          'X-Tempo-Auth': '1',
          Origin: 'https://tempo.bot.nu',
          Cookie: `tempo_rt=${sealed}`,
        },
      });

      expect(resp.status).toBe(401);
      expect(await resp.json()).toEqual({ error: 'interaction_required' });
      expect(resp.headers.get('set-cookie')).toContain('tempo_rt=;');
      expect(resp.headers.get('set-cookie')).toContain('Max-Age=0');
    });

    it('returns 503 and preserves cookie on transient upstream failure', async () => {
      const config = makeConfig();
      const sealed = sealRefreshToken('1//valid-rt', config.cookieKeys[0]);
      const refreshAccessToken = vi
        .fn()
        .mockRejectedValue(new GoogleAuthProxyError('upstream_unavailable', 503, 'down'));
      const baseUrl = await startTestServer(config, { refreshAccessToken });

      const resp = await fetch(`${baseUrl}/api/auth/refresh`, {
        method: 'POST',
        headers: {
          'X-Tempo-Auth': '1',
          Origin: 'https://tempo.bot.nu',
          Cookie: `tempo_rt=${sealed}`,
        },
      });

      expect(resp.status).toBe(503);
      expect(await resp.json()).toEqual({ error: 'upstream_unavailable' });
      expect(resp.headers.get('set-cookie')).toBeNull();
    });
  });

  describe('POST /api/auth/logout', () => {
    it('revokes decrypted refresh token best-effort and clears cookie', async () => {
      const config = makeConfig();
      const sealed = sealRefreshToken('1//logout-rt', config.cookieKeys[0]);
      const revokeRefreshToken = vi.fn().mockResolvedValue(true);
      const baseUrl = await startTestServer(config, { revokeRefreshToken });

      const resp = await fetch(`${baseUrl}/api/auth/logout`, {
        method: 'POST',
        headers: {
          'X-Tempo-Auth': '1',
          Origin: 'https://tempo.bot.nu',
          Cookie: `tempo_rt=${sealed}`,
        },
      });

      expect(resp.status).toBe(200);
      expect(await resp.json()).toEqual({ ok: true });
      expect(revokeRefreshToken).toHaveBeenCalledWith('1//logout-rt');
      expect(resp.headers.get('set-cookie')).toContain('tempo_rt=;');
      expect(resp.headers.get('set-cookie')).toContain('Max-Age=0');
    });

    it('clears cookie cleanly even when no cookie is sent', async () => {
      const revokeRefreshToken = vi.fn();
      const baseUrl = await startTestServer(makeConfig(), { revokeRefreshToken });

      const resp = await fetch(`${baseUrl}/api/auth/logout`, {
        method: 'POST',
        headers: {
          'X-Tempo-Auth': '1',
          Origin: 'https://tempo.bot.nu',
        },
      });

      expect(resp.status).toBe(200);
      expect(await resp.json()).toEqual({ ok: true });
      expect(revokeRefreshToken).not.toHaveBeenCalled();
      expect(resp.headers.get('set-cookie')).toContain('Max-Age=0');
    });
  });

  describe('input hardening', () => {
    it('returns 400 invalid_request for malformed request URLs without throwing', async () => {
      const handler = createAuthHandler(makeConfig());
      let status = 0;
      let body = '';
      const req = { url: '//[::1', method: 'GET', headers: {} } as never;
      const res = {
        writeHead(s: number) {
          status = s;
        },
        end(chunk?: string) {
          body = chunk ?? '';
        },
      } as never;

      await expect(handler(req, res)).resolves.toBeUndefined();
      expect(status).toBe(400);
      expect(JSON.parse(body)).toEqual({ error: 'invalid_request' });
    });

    it('returns 413 payload_too_large for oversized streaming bodies without content-length', async () => {
      const baseUrl = await startTestServer(makeConfig());
      const oversized = new ReadableStream<Uint8Array>({
        start(controller) {
          const payload = JSON.stringify({ code: 'a'.repeat(5000) });
          controller.enqueue(new TextEncoder().encode(payload));
          controller.close();
        },
      });

      const resp = await fetch(`${baseUrl}/api/auth/exchange`, {
        method: 'POST',
        headers: {
          'X-Tempo-Auth': '1',
          Origin: 'https://tempo.bot.nu',
          'Content-Type': 'application/json',
        },
        body: oversized,
        duplex: 'half',
      } as RequestInit);

      expect(resp.status).toBe(413);
      expect(await resp.json()).toEqual({ error: 'payload_too_large' });
    });
  });
});
