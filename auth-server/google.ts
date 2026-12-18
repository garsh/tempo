const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
const TOKEN_TIMEOUT_MS = 10_000;
const REVOKE_TIMEOUT_MS = 5_000;

export interface GoogleOAuthConfig {
  clientId: string;
  clientSecret: string;
}

export interface GoogleTokenResult {
  accessToken: string;
  expiresIn: number;
  refreshToken?: string;
}

export type ProxyErrorCode =
  | 'interaction_required'
  | 'invalid_request'
  | 'upstream_unavailable';

export class GoogleAuthProxyError extends Error {
  readonly code: ProxyErrorCode;
  readonly status: number;

  constructor(code: ProxyErrorCode, status: number, message: string) {
    super(message);
    this.name = 'GoogleAuthProxyError';
    this.code = code;
    this.status = status;
  }
}

async function postGoogleToken(
  params: URLSearchParams,
  fetchImpl: typeof fetch
): Promise<GoogleTokenResult> {
  let resp: Response;
  try {
    resp = await fetchImpl(GOOGLE_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString(),
      signal: AbortSignal.timeout(TOKEN_TIMEOUT_MS),
    });
  } catch {
    throw new GoogleAuthProxyError(
      'upstream_unavailable',
      503,
      'Upstream OAuth service unavailable'
    );
  }

  let data: Record<string, unknown> | null = null;
  try {
    const parsed: unknown = await resp.json();
    if (typeof parsed === 'object' && parsed !== null) {
      data = parsed as Record<string, unknown>;
    }
  } catch {
    data = null;
  }

  if (!resp.ok) {
    const errCode = typeof data?.error === 'string' ? data.error : '';
    if (errCode === 'invalid_grant' || errCode === 'unauthorized_client') {
      throw new GoogleAuthProxyError(
        'interaction_required',
        401,
        'Google authorization is no longer valid'
      );
    }
    if (resp.status >= 500 || resp.status === 429) {
      throw new GoogleAuthProxyError(
        'upstream_unavailable',
        503,
        'Upstream OAuth service error'
      );
    }
    throw new GoogleAuthProxyError(
      'invalid_request',
      400,
      errCode || 'OAuth token request failed'
    );
  }

  const accessToken = typeof data?.access_token === 'string' ? data.access_token : '';
  if (!accessToken) {
    throw new GoogleAuthProxyError(
      'upstream_unavailable',
      503,
      'Invalid token response from Google'
    );
  }

  const rawExpires = data?.expires_in;
  const expiresIn =
    typeof rawExpires === 'number' && Number.isFinite(rawExpires) && rawExpires > 0
      ? Math.floor(rawExpires)
      : 3600;
  const refreshToken =
    typeof data?.refresh_token === 'string' && data.refresh_token.length > 0
      ? data.refresh_token
      : undefined;

  return {
    accessToken,
    expiresIn,
    ...(refreshToken ? { refreshToken } : {}),
  };
}

/** Exchange a GIS popup authorization code for access and refresh tokens. */
export function exchangeAuthCode(
  code: string,
  config: GoogleOAuthConfig,
  fetchImpl: typeof fetch = fetch
): Promise<GoogleTokenResult> {
  const params = new URLSearchParams({
    code,
    client_id: config.clientId,
    client_secret: config.clientSecret,
    redirect_uri: 'postmessage',
    grant_type: 'authorization_code',
  });
  return postGoogleToken(params, fetchImpl);
}

/** Mint a fresh 1-hour access token from an existing refresh token. */
export function refreshAccessToken(
  refreshToken: string,
  config: GoogleOAuthConfig,
  fetchImpl: typeof fetch = fetch
): Promise<GoogleTokenResult> {
  const params = new URLSearchParams({
    refresh_token: refreshToken,
    client_id: config.clientId,
    client_secret: config.clientSecret,
    grant_type: 'refresh_token',
  });
  return postGoogleToken(params, fetchImpl);
}

/** Best-effort revocation of a Google refresh token on logout. */
export async function revokeRefreshToken(
  refreshToken: string,
  fetchImpl: typeof fetch = fetch
): Promise<boolean> {
  try {
    const resp = await fetchImpl(GOOGLE_REVOKE_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token: refreshToken }).toString(),
      signal: AbortSignal.timeout(REVOKE_TIMEOUT_MS),
    });
    return resp.ok;
  } catch {
    return false;
  }
}
