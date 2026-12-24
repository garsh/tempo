import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import type { Task } from '../../types/task';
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
import { syncWithGoogleDrive } from '../driveSync';
import { TOMBSTONE_TTL_MS } from '../merge';
import { resetPrefsCache } from '../../prefs/prefs';
import { createMockStorage, wireMockDbTables as wireDbTables } from './driveTestHelpers';
function wireMockDbTables(seed: { tasks?: Task[] }) {
  return wireDbTables(db.tasks, seed);
}

describe('driveSync merge', () => {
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

  describe('syncWithGoogleDrive (merge, conflicts, pruning)', () => {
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

    it('merges shared tasks and drops pre-existing local-only tasks when this file was last synced at least 30 days ago', async () => {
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
      expect(mockFetch).toHaveBeenCalledTimes(3);
      expect(stores.tasks.get('shared')).toMatchObject({
        title: 'Local edit',
        notes: 'offline note',
        updatedAt: now - 1000,
      });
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

  });
});
