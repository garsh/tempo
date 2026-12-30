import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { pathToFileURL } from 'node:url';
import { parseEncryptionKeys, sealRefreshToken, unsealRefreshToken } from './crypto.ts';
import {
  exchangeAuthCode,
  GoogleAuthProxyError,
  refreshAccessToken,
  revokeRefreshToken,
  type GoogleOAuthConfig,
} from './google.ts';

const COOKIE_NAME = 'tempo_rt';
const COOKIE_PATH = '/api/auth';
const COOKIE_MAX_AGE_SEC = 180 * 24 * 60 * 60;
const MAX_BODY_BYTES = 4096;
const MAX_CODE_LENGTH = 2048;

export interface AuthServerConfig {
  clientId: string;
  clientSecret: string;
  cookieKeys: readonly Buffer[];
  allowedOrigins: ReadonlySet<string>;
  secureCookies: boolean;
}

export interface AuthServerDeps {
  exchangeAuthCode?: typeof exchangeAuthCode;
  refreshAccessToken?: typeof refreshAccessToken;
  revokeRefreshToken?: typeof revokeRefreshToken;
}

class BodyReadError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

function sendJson(
  res: ServerResponse,
  status: number,
  payload: Record<string, unknown>,
  extraHeaders?: Record<string, string>
): void {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    Pragma: 'no-cache',
    'X-Content-Type-Options': 'nosniff',
    ...(extraHeaders ?? {}),
  };
  res.writeHead(status, headers);
  res.end(JSON.stringify(payload));
}

function readCookie(cookieHeader: string | undefined, name: string): string | null {
  if (!cookieHeader) return null;
  const prefix = `${name}=`;
  for (const part of cookieHeader.split(';')) {
    const trimmed = part.trim();
    if (trimmed.startsWith(prefix)) {
      const value = trimmed.slice(prefix.length);
      return value.length > 0 ? value : null;
    }
  }
  return null;
}

function buildSetCookie(value: string, maxAgeSec: number, secure: boolean): string {
  return `${COOKIE_NAME}=${value}; Path=${COOKIE_PATH}; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${secure ? '; Secure' : ''}`;
}

function validateCsrf(req: IncomingMessage, allowedOrigins: ReadonlySet<string>): boolean {
  if (req.headers['x-tempo-auth'] !== '1') {
    return false;
  }
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin : '';
  const fetchSiteHeader = req.headers['sec-fetch-site'];
  const fetchSite = typeof fetchSiteHeader === 'string' ? fetchSiteHeader.toLowerCase() : '';

  if (origin && !allowedOrigins.has(origin)) {
    return false;
  }
  if (fetchSite && fetchSite !== 'same-origin') {
    return false;
  }
  if (!origin && fetchSite !== 'same-origin') {
    return false;
  }
  return true;
}

async function readJsonBody(
  req: IncomingMessage,
  maxBytes: number
): Promise<Record<string, unknown>> {
  const declared = Number(req.headers['content-length'] || 0);
  if (Number.isFinite(declared) && declared > maxBytes) {
    req.resume();
    throw new BodyReadError(413, 'payload_too_large');
  }

  const chunks: Buffer[] = [];
  let total = 0;

  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.byteLength;
    if (total > maxBytes) {
      req.resume();
      throw new BodyReadError(413, 'payload_too_large');
    }
    chunks.push(buf);
  }

  const raw = Buffer.concat(chunks).toString('utf8');
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new BodyReadError(400, 'invalid_request');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new BodyReadError(400, 'invalid_request');
  }
  return parsed as Record<string, unknown>;
}

/** Build the stateless HTTP request handler for `/api/auth/*`. */
export function createAuthHandler(
  config: AuthServerConfig,
  deps: AuthServerDeps = {}
): (req: IncomingMessage, res: ServerResponse) => Promise<void> {
  const exchange = deps.exchangeAuthCode ?? exchangeAuthCode;
  const refresh = deps.refreshAccessToken ?? refreshAccessToken;
  const revoke = deps.revokeRefreshToken ?? revokeRefreshToken;
  const googleConfig: GoogleOAuthConfig = {
    clientId: config.clientId,
    clientSecret: config.clientSecret,
  };
  const primaryKey = config.cookieKeys[0];

  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    let pathname: string;
    try {
      pathname = new URL(req.url || '/', 'http://localhost').pathname;
    } catch {
      sendJson(res, 400, { error: 'invalid_request' });
      return;
    }
    const method = (req.method || 'GET').toUpperCase();

    if (pathname === '/api/auth/health') {
      if (method !== 'GET') {
        sendJson(res, 405, { error: 'method_not_allowed' });
        return;
      }
      sendJson(res, 200, { ok: true });
      return;
    }

    if (
      pathname !== '/api/auth/exchange' &&
      pathname !== '/api/auth/refresh' &&
      pathname !== '/api/auth/logout'
    ) {
      sendJson(res, 404, { error: 'not_found' });
      return;
    }

    if (method !== 'POST') {
      sendJson(res, 405, { error: 'method_not_allowed' });
      return;
    }

    if (!validateCsrf(req, config.allowedOrigins)) {
      sendJson(res, 403, { error: 'forbidden' });
      return;
    }

    if (pathname === '/api/auth/exchange') {
      let body: Record<string, unknown>;
      try {
        body = await readJsonBody(req, MAX_BODY_BYTES);
      } catch (err) {
        if (err instanceof BodyReadError) {
          sendJson(res, err.status, { error: err.code });
          return;
        }
        sendJson(res, 400, { error: 'invalid_request' });
        return;
      }

      const rawCode = body.code;
      if (
        typeof rawCode !== 'string' ||
        rawCode.trim().length === 0 ||
        rawCode.length > MAX_CODE_LENGTH
      ) {
        sendJson(res, 400, { error: 'invalid_request' });
        return;
      }

      try {
        const result = await exchange(rawCode.trim(), googleConfig);
        const headers: Record<string, string> = {};
        if (result.refreshToken) {
          headers['Set-Cookie'] = buildSetCookie(
            sealRefreshToken(result.refreshToken, primaryKey),
            COOKIE_MAX_AGE_SEC,
            config.secureCookies
          );
        }
        sendJson(
          res,
          200,
          { access_token: result.accessToken, expires_in: result.expiresIn },
          headers
        );
      } catch (err) {
        if (err instanceof GoogleAuthProxyError) {
          sendJson(res, err.status, { error: err.code });
          return;
        }
        sendJson(res, 503, { error: 'upstream_unavailable' });
      }
      return;
    }

    if (pathname === '/api/auth/refresh') {
      const sealed = readCookie(req.headers.cookie, COOKIE_NAME);
      const refreshToken = sealed ? unsealRefreshToken(sealed, config.cookieKeys) : null;
      if (!refreshToken) {
        sendJson(
          res,
          401,
          { error: 'no_session' },
          { 'Set-Cookie': buildSetCookie('', 0, config.secureCookies) }
        );
        return;
      }

      try {
        const result = await refresh(refreshToken, googleConfig);
        const nextRefreshToken = result.refreshToken || refreshToken;
        sendJson(
          res,
          200,
          { access_token: result.accessToken, expires_in: result.expiresIn },
          {
            'Set-Cookie': buildSetCookie(
              sealRefreshToken(nextRefreshToken, primaryKey),
              COOKIE_MAX_AGE_SEC,
              config.secureCookies
            ),
          }
        );
      } catch (err) {
        if (err instanceof GoogleAuthProxyError) {
          if (err.code === 'interaction_required') {
            sendJson(
              res,
              401,
              { error: 'interaction_required' },
              { 'Set-Cookie': buildSetCookie('', 0, config.secureCookies) }
            );
            return;
          }
          sendJson(res, err.status, { error: err.code });
          return;
        }
        sendJson(res, 503, { error: 'upstream_unavailable' });
      }
      return;
    }

    // POST /api/auth/logout
    const sealed = readCookie(req.headers.cookie, COOKIE_NAME);
    const refreshToken = sealed ? unsealRefreshToken(sealed, config.cookieKeys) : null;
    if (refreshToken) {
      await revoke(refreshToken);
    }
    sendJson(
      res,
      200,
      { ok: true },
      { 'Set-Cookie': buildSetCookie('', 0, config.secureCookies) }
    );
  };
}

/** Load and validate required OAuth proxy settings from environment variables. */
function loadConfigFromEnv(env: NodeJS.ProcessEnv = process.env): AuthServerConfig {
  const clientId = (env.TEMPO_GOOGLE_CLIENT_ID || env.VITE_GOOGLE_CLIENT_ID || '').trim();
  if (!clientId) {
    throw new Error('TEMPO_GOOGLE_CLIENT_ID (or VITE_GOOGLE_CLIENT_ID) is required');
  }
  const clientSecret = (env.TEMPO_GOOGLE_CLIENT_SECRET || '').trim();
  if (!clientSecret) {
    throw new Error('TEMPO_GOOGLE_CLIENT_SECRET is required');
  }
  const cookieKeys = parseEncryptionKeys(env.TEMPO_COOKIE_KEY || '', env.TEMPO_COOKIE_KEY_PREV);

  const rawOrigins = (env.ALLOWED_ORIGINS || 'https://tempo.bot.nu')
    .split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0);
  if (rawOrigins.length === 0) {
    throw new Error('ALLOWED_ORIGINS must contain at least one origin');
  }

  return {
    clientId,
    clientSecret,
    cookieKeys,
    allowedOrigins: new Set(rawOrigins),
    secureCookies: env.SECURE_COOKIES !== 'false',
  };
}

const isMainEntry =
  typeof process !== 'undefined' &&
  Boolean(process.argv[1]) &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMainEntry) {
  const config = loadConfigFromEnv();
  const handler = createAuthHandler(config);
  const port = Number(process.env.PORT || 3002);
  const host = process.env.HOST || '0.0.0.0';

  const server = createServer((req, res) => {
    void handler(req, res).catch(() => {
      if (!res.headersSent) {
        sendJson(res, 500, { error: 'internal_error' });
      } else if (!res.writableEnded) {
        res.end();
      }
    });
  });

  server.listen(port, host, () => {
    console.log(`tempo-auth listening on http://${host}:${port}`);
  });

  const shutdown = () => {
    server.close(() => {
      process.exit(0);
    });
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
