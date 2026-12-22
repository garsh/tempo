import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import type { SyncData } from '../../types/task';
vi.mock('../../db/schema', () => ({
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

import { db } from '../../db/schema';
import {
  DriveAuthError,
  DriveConflictError,
  SIMPLE_UPLOAD_MAX_BYTES,
  deleteGoogleDriveBackup,
  downloadDriveBackup,
  getOrCreateAppDataFile,
  uploadDriveBackup,
} from '../driveApi';
import { SYNC_VERSION, SyncPayloadError, utf8ByteLength } from '../syncConstants';
import { compactSyncData } from '../syncPayload';
import { resetPrefsCache } from '../../prefs/prefs';
import { createMockStorage } from './driveTestHelpers';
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
