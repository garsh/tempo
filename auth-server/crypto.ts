import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

const COOKIE_VERSION = 'v1';
const AAD = Buffer.from('tempo-rt-v1', 'utf8');
const IV_BYTES = 12;
const TAG_BYTES = 16;
const KEY_BYTES = 32;

const HEX_64_RE = /^[0-9a-fA-F]{64}$/;

/** Parse a 32-byte encryption key from 64 hex chars or base64/base64url. */
export function parseEncryptionKey(raw: string): Buffer {
  const trimmed = raw.trim();
  let buf: Buffer;
  if (HEX_64_RE.test(trimmed)) {
    buf = Buffer.from(trimmed, 'hex');
  } else {
    const normalized = trimmed.replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=');
    buf = Buffer.from(padded, 'base64');
  }
  if (buf.length !== KEY_BYTES) {
    throw new Error('TEMPO_COOKIE_KEY must decode to 32 bytes (64 hex chars or 32-byte base64)');
  }
  return buf;
}

/** Parse primary encryption key and optional previous key for rotation. */
export function parseEncryptionKeys(primaryRaw: string, prevRaw?: string): Buffer[] {
  const keys = [parseEncryptionKey(primaryRaw)];
  if (prevRaw && prevRaw.trim().length > 0) {
    keys.push(parseEncryptionKey(prevRaw));
  }
  return keys;
}

/** Encrypt a refresh token with AES-256-GCM into a versioned cookie payload. */
export function sealRefreshToken(refreshToken: string, key: Buffer): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(AAD);
  const plaintext = Buffer.from(JSON.stringify({ v: 1, rt: refreshToken }), 'utf8');
  const ct = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${COOKIE_VERSION}.${iv.toString('base64url')}.${ct.toString('base64url')}.${authTag.toString('base64url')}`;
}

/** Verify and decrypt a sealed refresh token cookie across active/previous keys. */
export function unsealRefreshToken(sealed: string, keys: readonly Buffer[]): string | null {
  if (!sealed || typeof sealed !== 'string') return null;
  const parts = sealed.split('.');
  if (parts.length !== 4 || parts[0] !== COOKIE_VERSION) return null;

  let iv: Buffer;
  let ct: Buffer;
  let tag: Buffer;
  try {
    iv = Buffer.from(parts[1], 'base64url');
    ct = Buffer.from(parts[2], 'base64url');
    tag = Buffer.from(parts[3], 'base64url');
  } catch {
    return null;
  }

  if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES || ct.length === 0) {
    return null;
  }

  for (const key of keys) {
    try {
      const decipher = createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAAD(AAD);
      decipher.setAuthTag(tag);
      const plaintext = Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
      const parsed: unknown = JSON.parse(plaintext);
      if (
        typeof parsed === 'object' &&
        parsed !== null &&
        (parsed as { v?: unknown }).v === 1 &&
        typeof (parsed as { rt?: unknown }).rt === 'string' &&
        ((parsed as { rt: string }).rt).length > 0
      ) {
        return (parsed as { rt: string }).rt;
      }
    } catch {
      /* try next key */
    }
  }

  return null;
}
