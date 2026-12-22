/**
 * Sync payload schema version: tasks and preferences.
 * Bump this whenever adding fields or enum variants that older builds would strip on upload.
 */
export const SYNC_VERSION = 6;

/** Refuse backup bodies larger than this before they are parsed. */
export const MAX_SYNC_BYTES = 50 * 1024 * 1024;

export const MAX_SYNC_RECORDS = 100_000;

export const MAX_HISTORY = 36_500;

export const MAX_SCHEDULE_HISTORY = 10_000;

/** Timestamps further ahead than this are hostile and are rewritten to `now`. */
export const CLOCK_SKEW_MS = 5 * 60 * 1000;

export type SyncPayloadErrorCode = 'too_large' | 'tasks_not_array' | 'invalid' | 'unsupported_version';

export class SyncPayloadError extends Error {
  readonly code: SyncPayloadErrorCode;

  constructor(message: string, code: SyncPayloadErrorCode) {
    super(message);
    this.name = 'SyncPayloadError';
    this.code = code;
  }
}

/** Compute UTF-8 byte length without allocating a full encoded buffer. */
export function utf8ByteLength(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code <= 0x7f) {
      bytes += 1;
    } else if (code <= 0x7ff) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff) {
      const next = i + 1 < text.length ? text.charCodeAt(i + 1) : 0;
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        i += 1;
      } else {
        bytes += 3;
      }
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

export function formatByteSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}
