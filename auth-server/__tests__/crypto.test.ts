import { describe, expect, it } from 'vitest';
import { parseEncryptionKey, parseEncryptionKeys, sealRefreshToken, unsealRefreshToken } from '../crypto.ts';

describe('parseEncryptionKey', () => {
  it('accepts a 64-character hex string', () => {
    const hexKey = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    const key = parseEncryptionKey(hexKey);
    expect(key).toBeInstanceOf(Buffer);
    expect(key.length).toBe(32);
  });

  it('accepts a 32-byte base64/base64url string', () => {
    const raw = Buffer.alloc(32, 0xab);
    const keyB64 = parseEncryptionKey(raw.toString('base64'));
    const keyB64Url = parseEncryptionKey(raw.toString('base64url'));
    expect(keyB64).toBeInstanceOf(Buffer);
    expect(keyB64.length).toBe(32);
    expect(keyB64Url.equals(raw)).toBe(true);
  });

  it('rejects invalid/short keys', () => {
    expect(() => parseEncryptionKey('invalid')).toThrow(/TEMPO_COOKIE_KEY must decode to 32 bytes/);
    expect(() => parseEncryptionKey('0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcde')).toThrow(/TEMPO_COOKIE_KEY must decode to 32 bytes/);
  });
});

describe('sealRefreshToken', () => {
  it('round-trips a refresh token with a 32-byte key', () => {
    const key = parseEncryptionKey('0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef');
    const token = '1//0g-test-refresh-token';
    const sealed = sealRefreshToken(token, key);
    const unsealed = unsealRefreshToken(sealed, [key]);
    expect(unsealed).toBe(token);
  });

  it('produces different sealed strings due to random 12-byte IVs', () => {
    const key = parseEncryptionKey('0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef');
    const token = '1//0g-test-refresh-token';
    const sealed1 = sealRefreshToken(token, key);
    const sealed2 = sealRefreshToken(token, key);
    expect(sealed1).not.toBe(sealed2);
  });
});

describe('unsealRefreshToken', () => {
  it('returns null on tampered ciphertext byte', () => {
    const key = parseEncryptionKey('0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef');
    const token = '1//0g-test-refresh-token';
    const parts = sealRefreshToken(token, key).split('.');
    const badChar = parts[2][0] === 'A' ? 'B' : 'A';
    parts[2] = badChar + parts[2].slice(1);
    expect(unsealRefreshToken(parts.join('.'), [key])).toBeNull();
  });

  it('returns null on tampered IV byte', () => {
    const key = parseEncryptionKey('0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef');
    const token = '1//0g-test-refresh-token';
    const parts = sealRefreshToken(token, key).split('.');
    const badChar = parts[1][0] === 'A' ? 'B' : 'A';
    parts[1] = badChar + parts[1].slice(1);
    expect(unsealRefreshToken(parts.join('.'), [key])).toBeNull();
  });

  it('returns null on tampered auth tag byte', () => {
    const key = parseEncryptionKey('0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef');
    const token = '1//0g-test-refresh-token';
    const parts = sealRefreshToken(token, key).split('.');
    const badChar = parts[3][0] === 'A' ? 'B' : 'A';
    parts[3] = badChar + parts[3].slice(1);
    expect(unsealRefreshToken(parts.join('.'), [key])).toBeNull();
  });

  it('returns null on wrong key', () => {
    const key1 = parseEncryptionKey('0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef');
    const key2 = parseEncryptionKey('fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210');
    const token = '1//0g-test-refresh-token';
    const sealed = sealRefreshToken(token, key1);
    expect(unsealRefreshToken(sealed, [key2])).toBeNull();
  });

  it('returns null on empty/malformed string', () => {
    expect(unsealRefreshToken('', [parseEncryptionKey('0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef')])).toBeNull();
    expect(unsealRefreshToken('v1', [parseEncryptionKey('0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef')])).toBeNull();
  });

  it('returns null on wrong version prefix', () => {
    const key = parseEncryptionKey('0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef');
    const token = '1//0g-test-refresh-token';
    const sealed = sealRefreshToken(token, key);
    const tampered = 'v2.' + sealed.split('.').slice(1).join('.');
    expect(unsealRefreshToken(tampered, [key])).toBeNull();
  });

  it('returns null on wrong number of parts', () => {
    const key = parseEncryptionKey('0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef');
    const token = '1//0g-test-refresh-token';
    const sealed = sealRefreshToken(token, key);
    const tampered = sealed.split('.').slice(0, 3).join('.');
    expect(unsealRefreshToken(tampered, [key])).toBeNull();
  });
});

describe('parseEncryptionKeys', () => {
  it('parses primary encryption key and optional previous key for rotation', () => {
    const primaryHexKey = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    const prevHexKey = 'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210';
    const thirdHexKey = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
    const keys = parseEncryptionKeys(primaryHexKey, prevHexKey);
    expect(keys.length).toBe(2);
    const prevSealed = sealRefreshToken('1//prev-token', keys[1]);
    expect(unsealRefreshToken(prevSealed, keys)).toBe('1//prev-token');
    const thirdSealed = sealRefreshToken('1//third-token', parseEncryptionKey(thirdHexKey));
    expect(unsealRefreshToken(thirdSealed, keys)).toBeNull();
  });

  it('handles missing previous key', () => {
    const primaryHexKey = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    const keys = parseEncryptionKeys(primaryHexKey);
    expect(keys.length).toBe(1);
    expect(keys[0]).toBeInstanceOf(Buffer);
    expect(keys[0].length).toBe(32);
  });
});
