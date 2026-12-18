import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import type { SyncData, Task } from '../../types/task';

vi.mock('../../db/db', () => ({
  db: {
    transaction: vi.fn(async (...args: unknown[]) => {
      const cb = args[args.length - 1] as () => Promise<unknown>;
      return cb();
    }),
    tasks: {
      toArray: vi.fn().mockResolvedValue([]),
      bulkPut: vi.fn(),
      bulkGet: vi.fn().mockResolvedValue([]),
      bulkDelete: vi.fn(),
    },
  },
}));

import { db } from '../../db/db';
import { TOMBSTONE_TTL_MS } from '../../domain/merge';
import {
  getOrCreateAppDataFile,
  downloadDriveBackup,
  uploadDriveBackup,
  deleteGoogleDriveBackup,
  DriveAuthError,
  DriveBackupMissingError,
  DriveClockSkewError,
  DriveConflictError,
  SIMPLE_UPLOAD_MAX_BYTES,
  SYNC_VERSION,
  syncWithGoogleDrive,
} from '../googleDrive';
import { CLOCK_SKEW_MS, compactSyncData, SyncPayloadError, utf8ByteLength } from '../../domain/syncPayload';
import { clearSignedInSyncDisplayState, recordSyncedFile } from '../syncWatermark';
import {
  DEFAULT_PREFS,
  getSyncedPrefs,
  resetPrefsCache,
  saveSyncedPrefs,
  updatePrefs,
} from '../../prefs/prefs';

function createMockStorage(initial: Record<string, string> = {}) {
  const store = new Map<string, string>(Object.entries(initial));
  return {
    store,
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, String(v)),
    removeItem: (k: string) => store.delete(k),
    clear: () => store.clear(),
  };
}

function wireMockDbTables(seed: {
  tasks?: Task[];
}) {
  const wireTable = <T extends { id: string }>(table: unknown, initial: T[]) => {
    const map = new Map<string, T>(initial.map((item) => [item.id, structuredClone(item)]));
    const mockTable = table as {
      toArray: ReturnType<typeof vi.fn>;
      bulkPut: ReturnType<typeof vi.fn>;
      bulkGet: ReturnType<typeof vi.fn>;
      bulkDelete: ReturnType<typeof vi.fn>;
    };
    mockTable.toArray.mockImplementation(async () => Array.from(map.values()).map((x) => structuredClone(x)));
    mockTable.bulkPut.mockImplementation(async (items: T[]) => {
      for (const item of items) map.set(item.id, structuredClone(item));
    });
    mockTable.bulkGet.mockImplementation(async (ids: string[]) =>
      ids.map((id) => {
        const found = map.get(id);
        return found ? structuredClone(found) : undefined;
      })
    );
    mockTable.bulkDelete.mockImplementation(async (ids: string[]) => {
      for (const id of ids) map.delete(id);
    });
    return map;
  };

  return {
    tasks: wireTable(db.tasks, seed.tasks ?? []),
  };
}

describe('googleDrive', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetPrefsCache();
    vi.stubGlobal('localStorage', createMockStorage());
    (db.tasks.toArray as ReturnType<typeof vi.fn>).mockResolvedValue([]);
    (db.tasks.bulkGet as ReturnType<typeof vi.fn>).mockResolvedValue([]);
    (db.tasks.bulkPut as ReturnType<typeof vi.fn>).mockReset();
    (db.tasks.bulkDelete as ReturnType<typeof vi.fn>).mockReset();
  });

  afterEach(() => {
    resetPrefsCache();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  describe('getOrCreateAppDataFile', () => {
    it('returns existing file id if tempo_backup.json is found in appDataFolder', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          files: [{ id: 'existing-file-id-123', name: 'tempo_backup.json' }],
        }),
      });
      vi.stubGlobal('fetch', mockFetch);

      const fileId = await getOrCreateAppDataFile('test-access-token');
      expect(fileId).toBe('existing-file-id-123');

      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining('spaces=appDataFolder'),
        expect.objectContaining({
          headers: { Authorization: 'Bearer test-access-token' },
        })
      );
    });

    it('creates a new file in appDataFolder when search returns no files', async () => {
      const mockFetch = vi
        .fn()
        // 1st call: search returns empty list
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ files: [] }),
        })
        // 2nd call: create returns new file object
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ id: 'newly-created-file-id' }),
        })
        // 3rd call: recheck finds only the file just created
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            files: [
              {
                id: 'newly-created-file-id',
                createdTime: '2026-12-13T12:00:00.000Z',
                modifiedTime: '2026-12-13T12:00:00.000Z',
              },
            ],
          }),
        });
      vi.stubGlobal('fetch', mockFetch);

      const fileId = await getOrCreateAppDataFile('test-access-token');
      expect(fileId).toBe('newly-created-file-id');
      expect(mockFetch).toHaveBeenCalledTimes(3);
      expect(
        mockFetch.mock.calls.some((call) => (call[1] as RequestInit | undefined)?.method === 'DELETE')
      ).toBe(false);

      // Verify POST call
      expect(mockFetch).toHaveBeenNthCalledWith(
        2,
        'https://www.googleapis.com/drive/v3/files',
        expect.objectContaining({
          method: 'POST',
          headers: {
            Authorization: 'Bearer test-access-token',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            name: 'tempo_backup.json',
            parents: ['appDataFolder'],
          }),
        })
      );
    });

    it('throws when Drive search fails with non-ok status', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: false,
        statusText: 'Forbidden',
      });
      vi.stubGlobal('fetch', mockFetch);

      await expect(getOrCreateAppDataFile('bad-token')).rejects.toThrow(
        'Drive search failed: Forbidden'
      );
    });

    it('throws when file creation fails', async () => {
      const mockFetch = vi
        .fn()
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ files: [] }),
        })
        .mockResolvedValueOnce({
          ok: false,
          statusText: 'Internal Error',
        });
      vi.stubGlobal('fetch', mockFetch);

      await expect(getOrCreateAppDataFile('test-token')).rejects.toThrow(
        'Failed to create backup file in Drive: Internal Error'
      );
    });

    it('sorts unsorted fallback results by modifiedTime when orderBy is rejected with 400', async () => {
      const store = new Map<string, string>();
      vi.stubGlobal('localStorage', {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, v),
      });

      const mockFetch = vi
        .fn()
        .mockResolvedValueOnce({
          ok: false,
          status: 400,
          statusText: 'Bad Request',
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => ({
            files: [
              { id: 'older-file', name: 'tempo_backup.json', modifiedTime: '2026-11-01T12:00:00.000Z' },
              { id: 'newest-file', name: 'tempo_backup.json', modifiedTime: '2026-11-23T12:00:00.000Z' },
              { id: 'middle-file', name: 'tempo_backup.json', modifiedTime: '2026-11-10T12:00:00.000Z' },
            ],
          }),
        });
      vi.stubGlobal('fetch', mockFetch);

      const fileId = await getOrCreateAppDataFile('test-token');
      expect(fileId).toBe('newest-file');
      expect(store.get('tempo_drive_backup_file_id')).toBe('newest-file');
      expect(mockFetch).toHaveBeenCalledTimes(2);
    });

    it('deletes the later race file and keeps the earlier one when this device created the later file', async () => {
      const store = new Map<string, string>();
      vi.stubGlobal('localStorage', {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, v),
      });

      const mockFetch = vi
        .fn()
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ files: [] }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ id: 'later-file' }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            files: [
              { id: 'later-file', createdTime: '2026-12-13T12:00:02.000Z', modifiedTime: '2026-12-13T12:00:02.000Z' },
              { id: 'earlier-file', createdTime: '2026-12-13T12:00:00.000Z', modifiedTime: '2026-12-13T12:00:00.000Z' },
            ],
          }),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 204,
        });
      vi.stubGlobal('fetch', mockFetch);

      const fileId = await getOrCreateAppDataFile('test-token');
      expect(fileId).toBe('earlier-file');
      expect(store.get('tempo_drive_backup_file_id')).toBe('earlier-file');

      expect(mockFetch).toHaveBeenCalledWith(
        'https://www.googleapis.com/drive/v3/files/later-file',
        expect.objectContaining({ method: 'DELETE' })
      );

      expect(mockFetch.mock.calls.filter((call) => call[0].includes('/earlier-file')).length).toBe(0);
    });

    it('deletes the later race file when this device created the earlier file', async () => {
      const store = new Map<string, string>();
      vi.stubGlobal('localStorage', {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, v),
      });

      const mockFetch = vi
        .fn()
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ files: [] }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ id: 'earlier-file' }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            files: [
              { id: 'later-file', createdTime: '2026-12-13T12:00:02.000Z', modifiedTime: '2026-12-13T12:00:02.000Z' },
              { id: 'earlier-file', createdTime: '2026-12-13T12:00:00.000Z', modifiedTime: '2026-12-13T12:00:00.000Z' },
            ],
          }),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 204,
        });
      vi.stubGlobal('fetch', mockFetch);

      const fileId = await getOrCreateAppDataFile('test-token');
      expect(fileId).toBe('earlier-file');
      expect(store.get('tempo_drive_backup_file_id')).toBe('earlier-file');

      expect(mockFetch).toHaveBeenCalledWith(
        'https://www.googleapis.com/drive/v3/files/later-file',
        expect.objectContaining({ method: 'DELETE' })
      );

      expect(mockFetch.mock.calls.filter((call) => call[0].includes('/earlier-file')).length).toBe(0);
    });

    it('treats a 404 duplicate delete as already removed', async () => {
      const store = new Map<string, string>();
      vi.stubGlobal('localStorage', {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, v),
      });

      const mockFetch = vi
        .fn()
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ files: [] }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ id: 'later-file' }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            files: [
              { id: 'later-file', createdTime: '2026-12-13T12:00:02.000Z', modifiedTime: '2026-12-13T12:00:02.000Z' },
              { id: 'earlier-file', createdTime: '2026-12-13T12:00:00.000Z', modifiedTime: '2026-12-13T12:00:00.000Z' },
            ],
          }),
        })
        .mockResolvedValueOnce({
          ok: false,
          status: 404,
          statusText: 'Not Found',
        });
      vi.stubGlobal('fetch', mockFetch);

      const fileId = await getOrCreateAppDataFile('test-token');
      expect(fileId).toBe('earlier-file');
      expect(store.get('tempo_drive_backup_file_id')).toBe('earlier-file');

      expect(mockFetch).toHaveBeenCalledWith(
        'https://www.googleapis.com/drive/v3/files/later-file',
        expect.objectContaining({ method: 'DELETE' })
      );

      expect(mockFetch.mock.calls.filter((call) => call[0].includes('/earlier-file')).length).toBe(0);
    });

    it('removes only the new file when recheck finds an established backup', async () => {
      const store = new Map<string, string>();
      vi.stubGlobal('localStorage', {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, v),
      });

      const mockFetch = vi
        .fn()
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ files: [] }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ id: 'our-file' }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            files: [
              { id: 'our-file', createdTime: '2026-12-13T12:00:00.000Z', modifiedTime: '2026-12-13T12:00:00.000Z' },
              { id: 'established-file', createdTime: '2026-12-01T00:00:00.000Z', modifiedTime: '2026-12-12T00:00:00.000Z' },
            ],
          }),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 204,
        });
      vi.stubGlobal('fetch', mockFetch);

      const fileId = await getOrCreateAppDataFile('test-token');
      expect(fileId).toBe('established-file');
      expect(store.get('tempo_drive_backup_file_id')).toBe('established-file');

      expect(mockFetch).toHaveBeenCalledWith(
        'https://www.googleapis.com/drive/v3/files/our-file',
        expect.objectContaining({ method: 'DELETE' })
      );

      expect(mockFetch.mock.calls.filter((call) => call[0].includes('/established-file')).length).toBe(0);
    });
  });

  describe('downloadDriveBackup', () => {
    it('downloads and parses JSON payload with ETag', async () => {
      const mockPayload: SyncData = {
        version: 4,
        exportedAt: 123456,
        tasks: [{ id: 't1', title: 'Task 1', completionHistory: [], createdAt: 1, updatedAt: 1 }],
      };

      const mockHeaders = new Headers({ ETag: '"etag-version-1"' });
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: mockHeaders,
        text: async () => JSON.stringify(mockPayload),
      });
      vi.stubGlobal('fetch', mockFetch);

      const result = await downloadDriveBackup('file-123', 'token-abc');
      expect(result.data).toEqual({ ...mockPayload, version: SYNC_VERSION });
      expect(result.etag).toBe('"etag-version-1"');
      expect(mockFetch).toHaveBeenCalledWith(
        'https://www.googleapis.com/drive/v3/files/file-123?alt=media',
        expect.objectContaining({ headers: { Authorization: 'Bearer token-abc' } })
      );
    });

    it('returns null data when file is not found (404)', async () => {
      const mockHeaders = new Headers();
      const mockFetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 404,
        headers: mockHeaders,
      });
      vi.stubGlobal('fetch', mockFetch);

      const result = await downloadDriveBackup('file-123', 'token-abc');
      expect(result.data).toBeNull();
    });

    it('returns null data when file content length is 0 or text is empty', async () => {
      const mockHeaders = new Headers({ 'content-length': '0', ETag: '"empty"' });
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: mockHeaders,
        text: async () => '',
      });
      vi.stubGlobal('fetch', mockFetch);

      const result = await downloadDriveBackup('file-123', 'token-abc');
      expect(result.data).toBeNull();
      expect(result.etag).toBe('"empty"');
    });

    it('rejects corrupted JSON instead of treating the backup as empty', async () => {
      const mockHeaders = new Headers({ ETag: '"corrupt"' });
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: mockHeaders,
        text: async () => '{{{bad json text',
      });
      vi.stubGlobal('fetch', mockFetch);

      await expect(downloadDriveBackup('file-123', 'token-abc')).rejects.toThrow(SyncPayloadError);
    });

    it('throws error when response status is non-ok and not 404', async () => {
      const mockHeaders = new Headers();
      const mockFetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 500,
        statusText: 'Server Error',
        headers: mockHeaders,
      });
      vi.stubGlobal('fetch', mockFetch);

      await expect(downloadDriveBackup('file-123', 'token-abc')).rejects.toThrow(
        'Failed to download backup: 500 Server Error'
      );
    });

    it('downloads and parses legacy pretty-printed backups larger than 5 MB', async () => {
      const bigNote = 'n'.repeat(9_000);
      const mockPayload: SyncData = {
        version: 4,
        exportedAt: 123456,
        tasks: Array.from({ length: 650 }, (_, i) => ({
          id: `t-${i}`,
          title: `Task ${i}`,
          notes: bigNote,
          completionHistory: [],
          createdAt: 1,
          updatedAt: 1,
        })),
      };
      const prettyText = JSON.stringify(mockPayload, null, 2);
      expect(utf8ByteLength(prettyText)).toBeGreaterThan(5 * 1024 * 1024);

      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: new Headers({ ETag: '"big-etag"' }),
        text: async () => prettyText,
      });
      vi.stubGlobal('fetch', mockFetch);

      const result = await downloadDriveBackup('file-123', 'token-abc');
      expect(result.data?.tasks).toHaveLength(650);
      expect(result.etag).toBe('"big-etag"');
    });
  });

  describe('uploadDriveBackup', () => {
    it('uploads data with PATCH and returns new ETag', async () => {
      const mockHeaders = new Headers({ ETag: '"etag-version-2"' });
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: mockHeaders,
      });
      vi.stubGlobal('fetch', mockFetch);

      const payload: SyncData = {
        version: 4,
        exportedAt: 123456,
        tasks: [],
      };

      const newEtag = await uploadDriveBackup('file-123', 'token-abc', payload);
      expect(newEtag).toBe('"etag-version-2"');

      expect(mockFetch).toHaveBeenCalledWith(
        'https://www.googleapis.com/upload/drive/v3/files/file-123?uploadType=media',
        expect.objectContaining({
          method: 'PATCH',
          headers: {
            Authorization: 'Bearer token-abc',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(payload),
        })
      );
    });

    it('compacts tombstones and omits pretty-print whitespace and empty fields on upload', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: new Headers({ ETag: '"compact-etag"' }),
      });
      vi.stubGlobal('fetch', mockFetch);

      const payload: SyncData = {
        version: 4,
        exportedAt: 123456,
        tasks: [
          {
            id: 't1',
            title: 'Active',
            notes: '',
            dueAt: null,
            startDate: null,
            priority: 'none',
            pinned: false,
            subtasks: [],
            recurrence: null,
            completedAt: null,
            completionHistory: [],
            skippedDates: [],
            deletedAt: null,
            createdAt: 10,
            updatedAt: 20,
          },
          {
            id: 't2',
            title: 'Deleted task with secret notes',
            notes: 'x'.repeat(200),
            completionHistory: [100, 200],
            deletedAt: 50,
            createdAt: 10,
            updatedAt: 50,
          },
        ],
      };

      await uploadDriveBackup('file-123', 'token-abc', payload);

      const requestInit = mockFetch.mock.calls[0]?.[1] as RequestInit;
      const body = String(requestInit.body);
      expect(body).not.toContain('\n  ');
      expect(body).not.toContain('Deleted task with secret notes');
      expect(JSON.parse(body)).toEqual({
        version: 4,
        exportedAt: 123456,
        tasks: [
          {
            id: 't1',
            title: 'Active',
            completionHistory: [],
            createdAt: 10,
            updatedAt: 20,
          },
          {
            id: 't2',
            title: '',
            completionHistory: [],
            createdAt: 10,
            updatedAt: 50,
            deletedAt: 50,
          },
        ],
      });
    });

    it('uses two-step resumable upload when compacted payload exceeds SIMPLE_UPLOAD_MAX_BYTES', async () => {
      const sessionUri = 'https://www.googleapis.com/upload/drive/v3/files/file-123?uploadType=resumable&upload_id=session-1';
      const mockFetch = vi
        .fn()
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          headers: new Headers({ Location: sessionUri }),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          headers: new Headers({ ETag: '"resumable-etag"' }),
        });
      vi.stubGlobal('fetch', mockFetch);

      const bigNote = 'a'.repeat(10_000);
      const payload: SyncData = {
        version: 4,
        exportedAt: 123456,
        tasks: Array.from({ length: 450 }, (_, i) => ({
          id: `t-${i}`,
          title: `Task ${i}`,
          notes: bigNote,
          completionHistory: [],
          createdAt: 1,
          updatedAt: 1,
        })),
      };
      const expectedBody = JSON.stringify(compactSyncData(payload));
      expect(utf8ByteLength(expectedBody)).toBeGreaterThan(SIMPLE_UPLOAD_MAX_BYTES);

      const newEtag = await uploadDriveBackup('file-123', 'token-abc', payload, '"etag-v1"');
      expect(newEtag).toBe('"resumable-etag"');
      expect(mockFetch).toHaveBeenCalledTimes(2);

      expect(mockFetch).toHaveBeenNthCalledWith(
        1,
        'https://www.googleapis.com/upload/drive/v3/files/file-123?uploadType=resumable',
        expect.objectContaining({
          method: 'PATCH',
          headers: {
            Authorization: 'Bearer token-abc',
            'Content-Type': 'application/json; charset=UTF-8',
            'X-Upload-Content-Type': 'application/json',
            'X-Upload-Content-Length': String(utf8ByteLength(expectedBody)),
            'If-Match': '"etag-v1"',
          },
          body: '{}',
        })
      );

      expect(mockFetch).toHaveBeenNthCalledWith(
        2,
        sessionUri,
        expect.objectContaining({
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
          },
          body: expectedBody,
        })
      );
    });

    it('throws DriveConflictError on 412 during resumable init and rejects untrusted Location URLs', async () => {
      const bigNote = 'b'.repeat(10_000);
      const bigPayload: SyncData = {
        version: 4,
        exportedAt: 123456,
        tasks: Array.from({ length: 450 }, (_, i) => ({
          id: `t-${i}`,
          title: `Task ${i}`,
          notes: bigNote,
          completionHistory: [],
          createdAt: 1,
          updatedAt: 1,
        })),
      };

      const conflictFetch = vi.fn().mockResolvedValueOnce({
        ok: false,
        status: 412,
        statusText: 'Precondition Failed',
        headers: new Headers(),
      });
      vi.stubGlobal('fetch', conflictFetch);
      await expect(
        uploadDriveBackup('file-123', 'token-abc', bigPayload, '"stale-etag"')
      ).rejects.toThrow(DriveConflictError);

      const evilLocationFetch = vi.fn().mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers({ Location: 'https://evil.example.com/upload/drive/v3/files/x' }),
      });
      vi.stubGlobal('fetch', evilLocationFetch);
      await expect(
        uploadDriveBackup('file-123', 'token-abc', bigPayload, '"etag-v1"')
      ).rejects.toThrow('Failed to upload to Drive: invalid resumable upload URL');
      expect(evilLocationFetch).toHaveBeenCalledTimes(1);
    });

    it('includes If-Match header when etag is provided', async () => {
      const mockHeaders = new Headers({ ETag: '"new-etag"' });
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: mockHeaders,
      });
      vi.stubGlobal('fetch', mockFetch);

      const payload: SyncData = {
        version: 4,
        exportedAt: 123456,
        tasks: [],
      };

      await uploadDriveBackup('file-123', 'token-abc', payload, '"etag-v1"');

      expect(mockFetch).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          headers: expect.objectContaining({
            'If-Match': '"etag-v1"',
          }),
        })
      );
    });

    it('throws DriveConflictError when upload returns 412 Precondition Failed', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 412,
        statusText: 'Precondition Failed',
        headers: new Headers(),
      });
      vi.stubGlobal('fetch', mockFetch);

      const payload: SyncData = {
        version: 4,
        exportedAt: 123456,
        tasks: [],
      };

      await expect(
        uploadDriveBackup('file-123', 'token-abc', payload, '"stale-etag"')
      ).rejects.toThrow(DriveConflictError);
    });

    it('throws generic error when upload fails with non-412 status', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 503,
        statusText: 'Service Unavailable',
        headers: new Headers(),
      });
      vi.stubGlobal('fetch', mockFetch);

      const payload: SyncData = {
        version: 4,
        exportedAt: 123456,
        tasks: [],
      };

      await expect(
        uploadDriveBackup('file-123', 'token-abc', payload)
      ).rejects.toThrow('Failed to upload to Drive: 503 Service Unavailable');
    });
  });

  describe('syncWithGoogleDrive', () => {
    it('runs full sync flow: gets fileId, downloads backup, merges, and uploads with ETag', async () => {
      wireMockDbTables({
        tasks: [
          {
            id: 'local-1',
            title: 'Local task',
            completionHistory: [],
            createdAt: 10,
            updatedAt: 20,
          },
        ],
      });
      const mockFetch = vi
        .fn()
        // 1. getOrCreateAppDataFile search
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ files: [{ id: 'drive-file-123' }] }),
        })
        // 2. downloadDriveBackup
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          headers: new Headers({ ETag: '"v1"' }),
          text: async () =>
            JSON.stringify({
              version: 4,
              exportedAt: 100,
              tasks: [],
            }),
        })
        // 3. uploadDriveBackup
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          headers: new Headers({ ETag: '"v2"' }),
        });
      vi.stubGlobal('fetch', mockFetch);

      const result = await syncWithGoogleDrive('token-123');
      expect(result.success).toBe(true);
      expect(result.tasksCount).toBe(1);
      expect(result.syncedAt).toBeGreaterThan(0);
      expect(mockFetch).toHaveBeenCalledTimes(3);
    });

    it('skips uploadDriveBackup when remote and merged content signatures match', async () => {
      wireMockDbTables({
        tasks: [
          {
            id: 'same-1',
            title: 'Same task',
            completionHistory: [],
            createdAt: 10,
            updatedAt: 20,
          },
        ],
      });
      const mockFetch = vi
        .fn()
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ files: [{ id: 'drive-file-123' }] }),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          headers: new Headers({ ETag: '"v1"' }),
          text: async () =>
            JSON.stringify({
              version: 4,
              exportedAt: 100,
              tasks: [
                {
                  id: 'same-1',
                  title: 'Same task',
                  completionHistory: [],
                  createdAt: 10,
                  updatedAt: 20,
                },
              ],
            }),
        });
      vi.stubGlobal('fetch', mockFetch);

      const result = await syncWithGoogleDrive('token-123');
      expect(result.success).toBe(true);
      expect(result.tasksCount).toBe(1);
      expect(mockFetch).toHaveBeenCalledTimes(2);
    });

    it('retries once when upload encounters DriveConflictError (412)', async () => {
      wireMockDbTables({
        tasks: [
          {
            id: 'local-conflict',
            title: 'Local task',
            completionHistory: [],
            createdAt: 10,
            updatedAt: 20,
          },
        ],
      });
      const mockFetch = vi
        .fn()
        // 1. getOrCreateAppDataFile search
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ files: [{ id: 'drive-file-123' }] }),
        })
        // 2. downloadDriveBackup (1st attempt)
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          headers: new Headers({ ETag: '"v1"' }),
          text: async () => JSON.stringify({ version: 4, exportedAt: 100, tasks: [] }),
        })
        // 3. uploadDriveBackup (1st attempt -> 412 conflict)
        .mockResolvedValueOnce({
          ok: false,
          status: 412,
          statusText: 'Precondition Failed',
          headers: new Headers(),
        })
        // 4. downloadDriveBackup (2nd attempt retry)
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          headers: new Headers({ ETag: '"v2"' }),
          text: async () => JSON.stringify({ version: 4, exportedAt: 200, tasks: [] }),
        })
        // 5. uploadDriveBackup (2nd attempt retry -> succeeds)
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          headers: new Headers({ ETag: '"v3"' }),
        });
      vi.stubGlobal('fetch', mockFetch);

      const result = await syncWithGoogleDrive('token-123');
      expect(result.success).toBe(true);
      expect(mockFetch).toHaveBeenCalledTimes(5);
    });

    it('automatically prunes tombstones older than 30 days and updates local DB and watermark', async () => {
      const now = 1_795_461_688_588;
      vi.useFakeTimers();
      vi.setSystemTime(now);
      const storage = createMockStorage();
      vi.stubGlobal('localStorage', storage);

      const expiredAt = now - TOMBSTONE_TTL_MS - 5 * 24 * 60 * 60 * 1000;
      const recentDelAt = now - 5 * 24 * 60 * 60 * 1000;
      const stores = wireMockDbTables({
        tasks: [
          {
            id: 'active-1',
            title: 'Active Task',
            completionHistory: [],
            createdAt: 100,
            updatedAt: now - 1000,
          },
          {
            id: 'old-del-task',
            title: '',
            completionHistory: [],
            createdAt: 100,
            updatedAt: expiredAt,
            deletedAt: expiredAt,
          },
          {
            id: 'recent-del-task',
            title: '',
            completionHistory: [],
            createdAt: 100,
            updatedAt: recentDelAt,
            deletedAt: recentDelAt,
          },
        ],
      });

      const mockFetch = vi
        .fn()
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ files: [{ id: 'drive-file-123' }] }),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          headers: new Headers({ ETag: '"v1"' }),
          text: async () => JSON.stringify({ version: 4, exportedAt: 100, tasks: [] }),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          headers: new Headers({ ETag: '"v2"' }),
        });
      vi.stubGlobal('fetch', mockFetch);

      const result = await syncWithGoogleDrive('token-123');
      expect(result.success).toBe(true);
      expect(result.tasksCount).toBe(2);

      const uploadedBody = JSON.parse(String((mockFetch.mock.calls[2][1] as RequestInit).body));
      expect(uploadedBody.tombstonesPrunedBefore).toBe(now - TOMBSTONE_TTL_MS);
      expect(uploadedBody.tasks.map((t: Task) => t.id)).toEqual(['active-1', 'recent-del-task']);
      expect(uploadedBody).not.toHaveProperty('lists');
      expect(uploadedBody).not.toHaveProperty('folders');

      expect(Array.from(stores.tasks.keys())).toEqual(['active-1', 'recent-del-task']);
      expect(storage.store.get('tempo_tombstones_pruned_before')).toBe(String(now - TOMBSTONE_TTL_MS));
      expect(storage.store.get('tempo_last_synced_file_id')).toBe('drive-file-123');
    });

    it('drops stale active items on a previously synced device while keeping offline edits and honoring legacy drive file fallback', async () => {
      const lastSyncAt = 1_795_000_000_000;
      const pruneAt = 1_795_400_000_000;
      const now = 1_795_461_688_588;
      vi.useFakeTimers();
      vi.setSystemTime(now);

      const storage = createMockStorage({
        tempo_drive_backup_file_id: 'drive-file-123',
        tempo_last_synced_at: String(lastSyncAt),
      });
      vi.stubGlobal('localStorage', storage);

      const stores = wireMockDbTables({
        tasks: [
          {
            id: 'kept-task',
            title: 'Kept',
            completionHistory: [],
            createdAt: 10,
            updatedAt: 100,
          },
          {
            id: 'stale-imported',
            title: 'Stale completed task',
            completionHistory: [50],
            completedAt: 50,
            createdAt: 50,
            updatedAt: lastSyncAt - 1000,
          },
          {
            id: 'offline-edit',
            title: 'Edited Offline',
            completionHistory: [],
            createdAt: 10,
            updatedAt: lastSyncAt + 5000,
          },
          {
            id: 'old-tombstone',
            title: '',
            completionHistory: [],
            createdAt: 10,
            updatedAt: pruneAt - 100,
            deletedAt: pruneAt - 100,
          },
        ],
      });

      const mockFetch = vi
        .fn()
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ files: [{ id: 'drive-file-123' }] }),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          headers: new Headers({ ETag: '"v1"' }),
          text: async () =>
            JSON.stringify({
              version: 4,
              exportedAt: pruneAt,
              tombstonesPrunedBefore: pruneAt,
              tasks: [
                {
                  id: 'kept-task',
                  title: 'Kept',
                  completionHistory: [],
                  createdAt: 10,
                  updatedAt: 100,
                },
              ],
            }),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          headers: new Headers({ ETag: '"v2"' }),
        });
      vi.stubGlobal('fetch', mockFetch);

      const result = await syncWithGoogleDrive('token-123');
      expect(result.tasksCount).toBe(2);

      const uploadedBody = JSON.parse(String((mockFetch.mock.calls[2][1] as RequestInit).body));
      expect(uploadedBody.tombstonesPrunedBefore).toBe(pruneAt);
      expect(uploadedBody.tasks.map((t: Task) => t.id)).toEqual(['kept-task', 'offline-edit']);
      expect(Array.from(stores.tasks.keys())).toEqual(['kept-task', 'offline-edit']);
    });

    it('replaces local tasks with the Drive snapshot when this file was last synced at least 30 days ago', async () => {
      const now = 1_795_461_688_588;
      vi.useFakeTimers();
      vi.setSystemTime(now);
      const lastSyncAt = now - TOMBSTONE_TTL_MS;
      vi.stubGlobal(
        'localStorage',
        createMockStorage({
          tempo_last_synced_at: String(lastSyncAt),
          tempo_last_synced_file_id: 'drive-file-123',
        })
      );

      const stores = wireMockDbTables({
        tasks: [
          {
            id: 'shared',
            title: 'Local edit',
            notes: 'offline note',
            completionHistory: [],
            createdAt: 10,
            updatedAt: now - 1000,
          },
          {
            id: 'local-only',
            title: 'Only on this device',
            completionHistory: [],
            createdAt: 10,
            updatedAt: now - 1000,
          },
        ],
      });

      const mockFetch = vi
        .fn()
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ files: [{ id: 'drive-file-123' }] }),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          headers: new Headers({ ETag: '"v1"' }),
          text: async () =>
            JSON.stringify({
              version: 4,
              exportedAt: lastSyncAt,
              tasks: [
                {
                  id: 'shared',
                  title: 'From Drive',
                  completionHistory: [],
                  createdAt: 10,
                  updatedAt: 50,
                },
                {
                  id: 'remote-only',
                  title: 'Remote',
                  completionHistory: [],
                  createdAt: 10,
                  updatedAt: 60,
                },
              ],
            }),
        });
      vi.stubGlobal('fetch', mockFetch);

      const result = await syncWithGoogleDrive('token-123');
      expect(result.success).toBe(true);
      expect(result.tasksCount).toBe(2);
      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(stores.tasks.get('shared')).toMatchObject({ title: 'From Drive', updatedAt: 50 });
      expect(stores.tasks.get('shared')?.notes).toBeUndefined();
      expect(stores.tasks.has('local-only')).toBe(false);
      expect(stores.tasks.get('remote-only')?.title).toBe('Remote');
    });

    it('keeps item merge when the last sync of this file is just under 30 days ago', async () => {
      const now = 1_795_461_688_588;
      vi.useFakeTimers();
      vi.setSystemTime(now);
      const lastSyncAt = now - TOMBSTONE_TTL_MS + 1;
      vi.stubGlobal(
        'localStorage',
        createMockStorage({
          tempo_last_synced_at: String(lastSyncAt),
          tempo_last_synced_file_id: 'drive-file-123',
        })
      );

      const stores = wireMockDbTables({
        tasks: [
          {
            id: 'shared',
            title: 'Local edit',
            completionHistory: [],
            createdAt: 10,
            updatedAt: now - 1000,
          },
          {
            id: 'local-only',
            title: 'Only on this device',
            completionHistory: [],
            createdAt: 10,
            updatedAt: now - 1000,
          },
        ],
      });

      const mockFetch = vi
        .fn()
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ files: [{ id: 'drive-file-123' }] }),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          headers: new Headers({ ETag: '"v1"' }),
          text: async () =>
            JSON.stringify({
              version: 4,
              exportedAt: lastSyncAt,
              tasks: [
                {
                  id: 'shared',
                  title: 'From Drive',
                  completionHistory: [],
                  createdAt: 10,
                  updatedAt: 50,
                },
                {
                  id: 'remote-only',
                  title: 'Remote',
                  completionHistory: [],
                  createdAt: 10,
                  updatedAt: 60,
                },
              ],
            }),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          headers: new Headers({ ETag: '"v2"' }),
        });
      vi.stubGlobal('fetch', mockFetch);

      const result = await syncWithGoogleDrive('token-123');
      expect(result.success).toBe(true);
      expect(stores.tasks.get('shared')?.title).toBe('Local edit');
      expect(stores.tasks.get('local-only')?.title).toBe('Only on this device');
      expect(stores.tasks.get('remote-only')?.title).toBe('Remote');

      const uploadedBody = JSON.parse(String((mockFetch.mock.calls[2][1] as RequestInit).body));
      expect(uploadedBody.tasks.map((t: Task) => t.id).sort()).toEqual([
        'local-only',
        'remote-only',
        'shared',
      ]);
    });

    it('does not replace local tasks when the last sync was for a different Drive file', async () => {
      const now = 1_795_461_688_588;
      vi.useFakeTimers();
      vi.setSystemTime(now);
      vi.stubGlobal(
        'localStorage',
        createMockStorage({
          tempo_last_synced_at: String(now - TOMBSTONE_TTL_MS - 1000),
          tempo_last_synced_file_id: 'other-file',
        })
      );

      const stores = wireMockDbTables({
        tasks: [
          {
            id: 'local-only',
            title: 'Only on this device',
            completionHistory: [],
            createdAt: 10,
            updatedAt: now - 1000,
          },
        ],
      });

      const mockFetch = vi
        .fn()
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ files: [{ id: 'drive-file-123' }] }),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          headers: new Headers({ ETag: '"v1"' }),
          text: async () => JSON.stringify({ version: 4, exportedAt: 100, tasks: [] }),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          headers: new Headers({ ETag: '"v2"' }),
        });
      vi.stubGlobal('fetch', mockFetch);

      await syncWithGoogleDrive('token-123');
      expect(stores.tasks.get('local-only')?.title).toBe('Only on this device');
      const uploadedBody = JSON.parse(String((mockFetch.mock.calls[2][1] as RequestInit).body));
      expect(uploadedBody.tasks.map((t: Task) => t.id)).toEqual(['local-only']);
    });

    it('leaves local tasks in place when a 30-day sync cannot download the Drive file', async () => {
      const now = 1_795_461_688_588;
      vi.useFakeTimers();
      vi.setSystemTime(now);
      vi.stubGlobal(
        'localStorage',
        createMockStorage({
          tempo_last_synced_at: String(now - TOMBSTONE_TTL_MS),
          tempo_last_synced_file_id: 'drive-file-123',
        })
      );

      const stores = wireMockDbTables({
        tasks: [
          {
            id: 'local-only',
            title: 'Only on this device',
            completionHistory: [],
            createdAt: 10,
            updatedAt: now - 1000,
          },
        ],
      });

      const mockFetch = vi
        .fn()
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ files: [{ id: 'drive-file-123' }] }),
        })
        .mockResolvedValueOnce({
          ok: false,
          status: 500,
          statusText: 'Server Error',
          headers: new Headers(),
        });
      vi.stubGlobal('fetch', mockFetch);

      await expect(syncWithGoogleDrive('token-123')).rejects.toThrow(/Failed to download backup/);
      expect(stores.tasks.get('local-only')?.title).toBe('Only on this device');
      expect(db.tasks.bulkDelete).not.toHaveBeenCalled();
    });

    it('waits until uploadDriveBackup succeeds before bulkDeleting pruned tombstones on 412 retry', async () => {
      const now = 1_795_461_688_588;
      vi.useFakeTimers();
      vi.setSystemTime(now);
      vi.stubGlobal('localStorage', createMockStorage());

      const expiredAt = now - TOMBSTONE_TTL_MS - 1000;
      const stores = wireMockDbTables({
        tasks: [
          {
            id: 'expired-tombstone',
            title: '',
            completionHistory: [],
            createdAt: 1,
            updatedAt: expiredAt,
            deletedAt: expiredAt,
          },
        ],
      });

      let sawTombstoneOnRetry = false;
      const mockFetch = vi
        .fn()
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ files: [{ id: 'drive-file-123' }] }),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          headers: new Headers({ ETag: '"v1"' }),
          text: async () => JSON.stringify({ version: 4, exportedAt: 100, tasks: [] }),
        })
        .mockImplementationOnce(async () => {
          expect(stores.tasks.has('expired-tombstone')).toBe(true);
          return {
            ok: false,
            status: 412,
            statusText: 'Precondition Failed',
            headers: new Headers(),
          };
        })
        .mockImplementationOnce(async () => {
          sawTombstoneOnRetry = stores.tasks.has('expired-tombstone');
          return {
            ok: true,
            status: 200,
            headers: new Headers({ ETag: '"v2"' }),
            text: async () => JSON.stringify({ version: 4, exportedAt: 200, tasks: [] }),
          };
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          headers: new Headers({ ETag: '"v3"' }),
        });
      vi.stubGlobal('fetch', mockFetch);

      const result = await syncWithGoogleDrive('token-123');
      expect(result.success).toBe(true);
      expect(sawTombstoneOnRetry).toBe(true);
      expect(stores.tasks.has('expired-tombstone')).toBe(false);
    });

    it('uploads customized local prefs to Drive even when tasks match', async () => {
      const storage = createMockStorage();
      vi.stubGlobal('localStorage', storage);
      resetPrefsCache();
      updatePrefs({ theme: 'dark', weekStart: 1 }, 5000);

      wireMockDbTables({
        tasks: [
          {
            id: 'same-1',
            title: 'Same task',
            completionHistory: [],
            createdAt: 10,
            updatedAt: 20,
          },
        ],
      });

      const mockFetch = vi
        .fn()
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ files: [{ id: 'drive-file-123' }] }),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          headers: new Headers({ ETag: '"v1"' }),
          text: async () =>
            JSON.stringify({
              version: 5,
              exportedAt: 100,
              tasks: [
                {
                  id: 'same-1',
                  title: 'Same task',
                  completionHistory: [],
                  createdAt: 10,
                  updatedAt: 20,
                },
              ],
            }),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          headers: new Headers({ ETag: '"v2"' }),
        });
      vi.stubGlobal('fetch', mockFetch);

      const result = await syncWithGoogleDrive('token-123');
      expect(result.success).toBe(true);
      expect(mockFetch).toHaveBeenCalledTimes(3);
      const uploadBody = JSON.parse(String(mockFetch.mock.calls[2]?.[1]?.body)) as SyncData;
      expect(uploadBody.version).toBe(SYNC_VERSION);
      expect(uploadBody.prefs?.values.theme).toBe('dark');
      expect(uploadBody.prefs?.values.weekStart).toBe(1);
      expect(uploadBody.prefs?.updatedAt).toEqual({ theme: 5000, weekStart: 5000 });
    });

    it('downloads and applies remote prefs on a fresh device and skips upload', async () => {
      const storage = createMockStorage();
      vi.stubGlobal('localStorage', storage);
      resetPrefsCache();
      wireMockDbTables({ tasks: [] });

      const remotePrefs = {
        values: { ...DEFAULT_PREFS, theme: 'light' as const, hemisphere: 'south' as const },
        updatedAt: { theme: 2000, hemisphere: 2000 },
      };

      const mockFetch = vi
        .fn()
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ files: [{ id: 'drive-file-123' }] }),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          headers: new Headers({ ETag: '"v1"' }),
          text: async () =>
            JSON.stringify({
              version: SYNC_VERSION,
              exportedAt: 3000,
              tasks: [],
              prefs: remotePrefs,
            }),
        });
      vi.stubGlobal('fetch', mockFetch);

      const result = await syncWithGoogleDrive('token-123');
      expect(result.success).toBe(true);
      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(getSyncedPrefs().values.theme).toBe('light');
      expect(getSyncedPrefs().values.hemisphere).toBe('south');
    });

    it('merges concurrent per-field pref edits across local and remote and uploads merged result', async () => {
      const storage = createMockStorage();
      vi.stubGlobal('localStorage', storage);
      resetPrefsCache();
      updatePrefs({ theme: 'dark', showDetails: true }, 4000);
      wireMockDbTables({ tasks: [] });

      const mockFetch = vi
        .fn()
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ files: [{ id: 'drive-file-123' }] }),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          headers: new Headers({ ETag: '"v1"' }),
          text: async () =>
            JSON.stringify({
              version: SYNC_VERSION,
              exportedAt: 5000,
              tasks: [],
              prefs: {
                values: {
                  ...DEFAULT_PREFS,
                  theme: 'light',
                  weekStart: 1,
                },
                updatedAt: {
                  theme: 3000,
                  weekStart: 6000,
                },
              },
            }),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          headers: new Headers({ ETag: '"v2"' }),
        });
      vi.stubGlobal('fetch', mockFetch);

      await syncWithGoogleDrive('token-123');
      expect(mockFetch).toHaveBeenCalledTimes(3);
      const uploadBody = JSON.parse(String(mockFetch.mock.calls[2]?.[1]?.body)) as SyncData;
      expect(uploadBody.prefs?.values.theme).toBe('dark');
      expect(uploadBody.prefs?.values.showDetails).toBe(true);
      expect(uploadBody.prefs?.values.weekStart).toBe(1);
      expect(getSyncedPrefs().values.weekStart).toBe(1);
      expect(getSyncedPrefs().values.theme).toBe('dark');
    });

    it('does not clobber a local preference changed while syncWithGoogleDrive is in-flight', async () => {
      const storage = createMockStorage();
      vi.stubGlobal('localStorage', storage);
      resetPrefsCache();
      updatePrefs({ theme: 'light', showDetails: true }, 1000);
      wireMockDbTables({ tasks: [] });

      const mockFetch = vi
        .fn()
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ files: [{ id: 'drive-file-123' }] }),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          headers: new Headers({ ETag: '"v1"' }),
          text: async () =>
            JSON.stringify({
              version: SYNC_VERSION,
              exportedAt: 2500,
              tasks: [],
              prefs: {
                values: { ...DEFAULT_PREFS, theme: 'dark', weekStart: 1 },
                updatedAt: { theme: 2000, weekStart: 2000 },
              },
            }),
        })
        .mockImplementationOnce(async () => {
          // User edits theme locally while upload is in-flight
          updatePrefs({ theme: 'system' }, 5000);
          return {
            ok: true,
            status: 200,
            headers: new Headers({ ETag: '"v2"' }),
          };
        });
      vi.stubGlobal('fetch', mockFetch);

      await syncWithGoogleDrive('token-123');
      expect(getSyncedPrefs().values.theme).toBe('system');
      expect(getSyncedPrefs().values.weekStart).toBe(1);
    });

    it('adopts remote prefs on 30-day stale snapshot replacement when present in Drive backup', async () => {
      const now = 1_795_461_688_588;
      vi.useFakeTimers();
      vi.setSystemTime(now);

      const storage = createMockStorage({
        tempo_drive_backup_file_id: 'drive-file-123',
        tempo_last_synced_file_id: 'drive-file-123',
        tempo_last_synced_at: String(now - TOMBSTONE_TTL_MS - 1000),
      });
      vi.stubGlobal('localStorage', storage);
      resetPrefsCache();
      saveSyncedPrefs(
        {
          values: { ...DEFAULT_PREFS, theme: 'dark', weekStart: 6 },
          updatedAt: { theme: now - 5000, weekStart: now - 5000 },
        },
        storage
      );
      wireMockDbTables({ tasks: [] });

      const mockFetch = vi
        .fn()
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ files: [{ id: 'drive-file-123' }] }),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          headers: new Headers({ ETag: '"v1"' }),
          text: async () =>
            JSON.stringify({
              version: SYNC_VERSION,
              exportedAt: now - 10_000,
              tasks: [],
              prefs: {
                values: { ...DEFAULT_PREFS, theme: 'light', weekStart: 1 },
                updatedAt: { theme: now - 20_000, weekStart: now - 20_000 },
              },
            }),
        });
      vi.stubGlobal('fetch', mockFetch);

      await syncWithGoogleDrive('token-123');
      expect(getSyncedPrefs().values.theme).toBe('light');
      expect(getSyncedPrefs().values.weekStart).toBe(1);
    });

    it('rejects remote backups with version > SYNC_VERSION without uploading or modifying local DB', async () => {
      vi.stubGlobal('localStorage', createMockStorage());
      const stores = wireMockDbTables({ tasks: [] });
      const mockFetch = vi
        .fn()
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ files: [{ id: 'drive-file-123' }] }),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          headers: new Headers({ ETag: '"v1"' }),
          text: async () =>
            JSON.stringify({
              version: SYNC_VERSION + 1,
              exportedAt: 1000,
              tasks: [
                {
                  id: 'r1',
                  title: 'Remote',
                  completionHistory: [],
                  createdAt: 10,
                  updatedAt: 10,
                },
              ],
            }),
        });
      vi.stubGlobal('fetch', mockFetch);

      await expect(syncWithGoogleDrive('token-123')).rejects.toMatchObject({
        name: 'SyncPayloadError',
        code: 'unsupported_version',
      });
      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(db.tasks.bulkPut).not.toHaveBeenCalled();
      expect(stores.tasks.size).toBe(0);
    });

    it('preserves stale-replace protection after plain sign-out when re-signing into the same Drive file', async () => {
      const now = 1_795_461_688_588;
      vi.useFakeTimers();
      vi.setSystemTime(now);
      const lastSyncAt = now - TOMBSTONE_TTL_MS - 5000;
      const storage = createMockStorage();
      vi.stubGlobal('localStorage', storage);

      recordSyncedFile('drive-file-123', lastSyncAt);
      storage.setItem('tempo_last_synced_at', String(lastSyncAt));
      storage.setItem('tempo_drive_backup_file_id', 'drive-file-123');
      clearSignedInSyncDisplayState();

      expect(storage.getItem('tempo_last_synced_at')).toBeNull();
      expect(storage.getItem('tempo_last_synced_file_id')).toBe('drive-file-123');
      expect(storage.getItem('tempo_last_synced_file_at')).toBe(String(lastSyncAt));

      const stores = wireMockDbTables({
        tasks: [
          {
            id: 'deleted-long-ago',
            title: 'Deleted remotely',
            completionHistory: [],
            createdAt: 10,
            updatedAt: 20,
          },
        ],
      });

      const mockFetch = vi
        .fn()
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ files: [{ id: 'drive-file-123' }] }),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          headers: new Headers({ ETag: '"v1"' }),
          text: async () =>
            JSON.stringify({
              version: SYNC_VERSION,
              exportedAt: now - 1000,
              tasks: [],
            }),
        });
      vi.stubGlobal('fetch', mockFetch);

      const res = await syncWithGoogleDrive('token-123');
      expect(res.staleReplaced).toBe(true);
      expect(stores.tasks.has('deleted-long-ago')).toBe(false);
      expect(mockFetch).toHaveBeenCalledTimes(2);
    });

    it('preserves newly created local tasks and does not upload stale localPrefs during 30-day stale replacement', async () => {
      const now = 1_795_461_688_588;
      vi.useFakeTimers();
      vi.setSystemTime(now);
      const lastSyncAt = now - TOMBSTONE_TTL_MS - 1000;
      const storage = createMockStorage({
        tempo_last_synced_at: String(lastSyncAt),
        tempo_last_synced_file_id: 'drive-file-123',
        tempo_drive_backup_file_id: 'drive-file-123',
      });
      vi.stubGlobal('localStorage', storage);
      resetPrefsCache();
      saveSyncedPrefs(
        {
          values: { ...DEFAULT_PREFS, theme: 'dark' },
          updatedAt: { theme: now - 5000 },
        },
        storage
      );

      const stores = wireMockDbTables({
        tasks: [
          {
            id: 'new-task',
            title: 'Added before sync',
            completionHistory: [],
            createdAt: lastSyncAt + 500,
            updatedAt: now - 100,
          },
          {
            id: 'old-edited',
            title: 'Edited stale deleted task',
            completionHistory: [],
            createdAt: 10,
            updatedAt: now - 200,
          },
          {
            id: 'shared',
            title: 'Local stale edit',
            completionHistory: [],
            createdAt: 10,
            updatedAt: now - 200,
          },
        ],
      });

      const mockFetch = vi
        .fn()
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ files: [{ id: 'drive-file-123' }] }),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          headers: new Headers({ ETag: '"v1"' }),
          text: async () =>
            JSON.stringify({
              version: SYNC_VERSION,
              exportedAt: lastSyncAt,
              tasks: [
                {
                  id: 'shared',
                  title: 'From Drive',
                  completionHistory: [],
                  createdAt: 10,
                  updatedAt: 50,
                },
              ],
            }),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          headers: new Headers({ ETag: '"v2"' }),
        });
      vi.stubGlobal('fetch', mockFetch);

      const result = await syncWithGoogleDrive('token-123');
      expect(result).toMatchObject({
        success: true,
        staleReplaced: true,
        preservedNewTasksCount: 1,
        discardedStaleEditsCount: 2,
      });
      expect(stores.tasks.get('shared')?.title).toBe('From Drive');
      expect(stores.tasks.get('new-task')?.title).toBe('Added before sync');
      expect(stores.tasks.has('old-edited')).toBe(false);

      const uploadedBody = JSON.parse(String((mockFetch.mock.calls[2][1] as RequestInit).body));
      expect(uploadedBody.tasks.map((t: Task) => t.id).sort()).toEqual(['new-task', 'shared']);
      expect(uploadedBody.prefs).toBeUndefined();
    });

    it('does not upload localPrefs during 30-day stale replacement when remote omits prefs and there are no new tasks', async () => {
      const now = 1_795_461_688_588;
      vi.useFakeTimers();
      vi.setSystemTime(now);
      const lastSyncAt = now - TOMBSTONE_TTL_MS - 1000;
      const storage = createMockStorage({
        tempo_last_synced_at: String(lastSyncAt),
        tempo_last_synced_file_id: 'drive-file-123',
        tempo_drive_backup_file_id: 'drive-file-123',
      });
      vi.stubGlobal('localStorage', storage);
      resetPrefsCache();
      saveSyncedPrefs(
        {
          values: { ...DEFAULT_PREFS, theme: 'dark' },
          updatedAt: { theme: now - 5000 },
        },
        storage
      );

      wireMockDbTables({
        tasks: [
          {
            id: 'shared',
            title: 'Local stale',
            completionHistory: [],
            createdAt: 10,
            updatedAt: 10,
          },
        ],
      });

      const mockFetch = vi
        .fn()
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ files: [{ id: 'drive-file-123' }] }),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          headers: new Headers({ ETag: '"v1"' }),
          text: async () =>
            JSON.stringify({
              version: SYNC_VERSION,
              exportedAt: lastSyncAt,
              tasks: [
                {
                  id: 'shared',
                  title: 'From Drive',
                  completionHistory: [],
                  createdAt: 10,
                  updatedAt: 50,
                },
              ],
            }),
        });
      vi.stubGlobal('fetch', mockFetch);

      const result = await syncWithGoogleDrive('token-123');
      expect(result.success).toBe(true);
      expect(mockFetch).toHaveBeenCalledTimes(2);
    });

    it('preserves concurrent local edits made while stale sync is in flight and sets needsFollowUpSync', async () => {
      const now = 1_795_461_688_588;
      vi.useFakeTimers();
      vi.setSystemTime(now);
      const lastSyncAt = now - TOMBSTONE_TTL_MS - 1000;
      vi.stubGlobal(
        'localStorage',
        createMockStorage({
          tempo_last_synced_at: String(lastSyncAt),
          tempo_last_synced_file_id: 'drive-file-123',
        })
      );

      const stores = wireMockDbTables({
        tasks: [
          {
            id: 'shared',
            title: 'Stale',
            completionHistory: [],
            createdAt: 10,
            updatedAt: 10,
          },
        ],
      });

      const mockFetch = vi
        .fn()
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ files: [{ id: 'drive-file-123' }] }),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          headers: new Headers({ ETag: '"v1"' }),
          text: async () =>
            JSON.stringify({
              version: SYNC_VERSION,
              exportedAt: lastSyncAt,
              tasks: [
                {
                  id: 'shared',
                  title: 'From Drive',
                  completionHistory: [],
                  createdAt: 10,
                  updatedAt: 50,
                },
              ],
            }),
        });
      vi.stubGlobal('fetch', mockFetch);

      // Simulate an in-flight local edit happening after snapshotStartedAt (`now`)
      const originalBulkGet = db.tasks.bulkGet;
      vi.spyOn(db.tasks, 'bulkGet').mockImplementationOnce(((ids: readonly string[]) => {
        stores.tasks.set('shared', {
          id: 'shared',
          title: 'Edited mid-sync',
          completionHistory: [],
          createdAt: 10,
          updatedAt: now + 5000,
        });
        return originalBulkGet([...ids]);
      }) as typeof db.tasks.bulkGet);

      const result = await syncWithGoogleDrive('token-123');
      expect(result.needsFollowUpSync).toBe(true);
      expect(stores.tasks.get('shared')?.title).toBe('Edited mid-sync');
    });

    it('throws DriveClockSkewError when device clock is behind last sync beyond CLOCK_SKEW_MS and allows minor skew', async () => {
      const now = 1_795_461_688_588;
      vi.useFakeTimers();
      vi.setSystemTime(now);
      vi.stubGlobal(
        'localStorage',
        createMockStorage({
          tempo_last_synced_at: String(now + CLOCK_SKEW_MS + 60_000),
          tempo_last_synced_file_at: String(now + CLOCK_SKEW_MS + 60_000),
          tempo_last_synced_file_id: 'drive-file-123',
        })
      );

      wireMockDbTables({ tasks: [] });
      const mockFetch = vi
        .fn()
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ files: [{ id: 'drive-file-123' }] }),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          headers: new Headers({ ETag: '"v1"' }),
          text: async () => JSON.stringify({ version: SYNC_VERSION, exportedAt: now, tasks: [] }),
        });
      vi.stubGlobal('fetch', mockFetch);

      await expect(syncWithGoogleDrive('token-123')).rejects.toBeInstanceOf(DriveClockSkewError);
      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(db.tasks.bulkPut).not.toHaveBeenCalled();

      // Minor skew within CLOCK_SKEW_MS succeeds
      vi.stubGlobal(
        'localStorage',
        createMockStorage({
          tempo_last_synced_at: String(now + 60_000),
          tempo_last_synced_file_at: String(now + 60_000),
          tempo_last_synced_file_id: 'drive-file-123',
        })
      );
      const okFetch = vi
        .fn()
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ files: [{ id: 'drive-file-123' }] }),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          headers: new Headers({ ETag: '"v1"' }),
          text: async () => JSON.stringify({ version: SYNC_VERSION, exportedAt: now, tasks: [] }),
        });
      vi.stubGlobal('fetch', okFetch);

      const res = await syncWithGoogleDrive('token-123');
      expect(res.success).toBe(true);
    });

    it('throws DriveBackupMissingError when remembered file is missing unless allowCreateIfMissing is true', async () => {
      vi.stubGlobal(
        'localStorage',
        createMockStorage({
          tempo_drive_backup_file_id: 'old-file-id',
        })
      );
      wireMockDbTables({ tasks: [] });

      const missingFetch = vi.fn().mockResolvedValueOnce({
        ok: true,
        json: async () => ({ files: [] }),
      });
      vi.stubGlobal('fetch', missingFetch);

      await expect(syncWithGoogleDrive('token-123')).rejects.toBeInstanceOf(DriveBackupMissingError);
      expect(missingFetch).toHaveBeenCalledTimes(1);

      const recreateFetch = vi
        .fn()
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ files: [] }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ id: 'recreated-id' }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            files: [
              {
                id: 'recreated-id',
                createdTime: '2026-12-18T12:00:00.000Z',
                modifiedTime: '2026-12-18T12:00:00.000Z',
              },
            ],
          }),
        })
        .mockResolvedValueOnce({
          ok: false,
          status: 404,
          headers: new Headers(),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          headers: new Headers({ ETag: '"v1"' }),
        });
      vi.stubGlobal('fetch', recreateFetch);

      const res = await syncWithGoogleDrive('token-123', { allowCreateIfMissing: true });
      expect(res.success).toBe(true);
      expect(recreateFetch).toHaveBeenCalledTimes(5);
    });
  });

  describe('deleteGoogleDriveBackup', () => {
    it('deletes all matching tempo_backup.json files in appDataFolder and ignores 404', async () => {
      const mockFetch = vi
        .fn()
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => ({
            files: [{ id: 'file-1' }, { id: 'file-2' }],
          }),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 204,
          headers: new Headers(),
        })
        .mockResolvedValueOnce({
          ok: false,
          status: 404,
          statusText: 'Not Found',
          headers: new Headers(),
        });
      vi.stubGlobal('fetch', mockFetch);

      const res = await deleteGoogleDriveBackup('token-abc');

      expect(res).toEqual({ deletedFiles: 1 });
      expect(mockFetch).toHaveBeenCalledTimes(3);
      expect(mockFetch.mock.calls[0]?.[0]).toContain('spaces=appDataFolder');
      expect(mockFetch.mock.calls[1]).toEqual([
        'https://www.googleapis.com/drive/v3/files/file-1',
        expect.objectContaining({
          method: 'DELETE',
          headers: { Authorization: 'Bearer token-abc' },
        }),
      ]);
      expect(mockFetch.mock.calls[2]).toEqual([
        'https://www.googleapis.com/drive/v3/files/file-2',
        expect.objectContaining({
          method: 'DELETE',
          headers: { Authorization: 'Bearer token-abc' },
        }),
      ]);
    });

    it('throws DriveAuthError when Drive returns 401', async () => {
      const mockFetch = vi.fn().mockResolvedValueOnce({
        ok: false,
        status: 401,
        statusText: 'Unauthorized',
        headers: new Headers(),
      });
      vi.stubGlobal('fetch', mockFetch);

      await expect(deleteGoogleDriveBackup('expired-token')).rejects.toBeInstanceOf(DriveAuthError);
    });
  });
});
