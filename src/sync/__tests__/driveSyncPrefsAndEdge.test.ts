import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import type { SyncData, Task } from '../../types/task';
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
import { DriveBackupMissingError, DriveClockSkewError } from '../driveApi';
import { syncWithGoogleDrive } from '../driveSync';
import { TOMBSTONE_TTL_MS } from '../merge';
import { CLOCK_SKEW_MS, SYNC_VERSION } from '../syncConstants';
import { clearSignedInSyncDisplayState, recordSyncedFile } from '../syncWatermark';
import {
  DEFAULT_PREFS,
  getSyncedPrefs,
  resetPrefsCache,
  saveSyncedPrefs,
  updatePrefs,
} from '../../prefs/prefs';
import { createMockStorage, wireMockDbTables as wireDbTables } from './driveTestHelpers';
function wireMockDbTables(seed: { tasks?: Task[] }) {
  return wireDbTables(db.tasks, seed);
}

describe('driveSync prefs and edge cases', () => {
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

  describe('syncWithGoogleDrive (prefs, stale replace, edge cases)', () => {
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
        discardedStaleEditsCount: 1,
      });
      expect(stores.tasks.get('shared')?.title).toBe('Local stale edit');
      expect(stores.tasks.get('new-task')?.title).toBe('Added before sync');
      expect(stores.tasks.has('old-edited')).toBe(false);

      const uploadedBody = JSON.parse(String((mockFetch.mock.calls[2][1] as RequestInit).body));
      expect(uploadedBody.tasks.map((t: Task) => t.id).sort()).toEqual(['new-task', 'shared']);
      expect(uploadedBody.prefs).toBeUndefined();
    });

    it('merges shared tasks with LWW and completion union during 30-day stale sync', async () => {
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
            id: 'shared-local-newer',
            title: 'Local edit during outage',
            completionHistory: [100, lastSyncAt + 5000],
            createdAt: 10,
            updatedAt: lastSyncAt + 6000,
          },
          {
            id: 'shared-remote-newer',
            title: 'Old local title',
            completionHistory: [lastSyncAt + 2000],
            createdAt: 10,
            updatedAt: lastSyncAt + 2000,
          },
          {
            id: 'new-local',
            title: 'Brand new offline task',
            completionHistory: [],
            createdAt: lastSyncAt + 1000,
            updatedAt: lastSyncAt + 1000,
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
              tasks: [
                {
                  id: 'shared-local-newer',
                  title: 'Old remote title',
                  completionHistory: [100],
                  createdAt: 10,
                  updatedAt: 50,
                },
                {
                  id: 'shared-remote-newer',
                  title: 'Newer remote title',
                  completionHistory: [200, now - 500],
                  createdAt: 10,
                  updatedAt: now - 500,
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
        discardedStaleEditsCount: 0,
      });

      expect(stores.tasks.get('shared-local-newer')?.title).toBe('Local edit during outage');
      expect(stores.tasks.get('shared-local-newer')?.completionHistory).toEqual([100, lastSyncAt + 5000]);
      expect(stores.tasks.get('shared-remote-newer')?.title).toBe('Newer remote title');
      expect(stores.tasks.get('shared-remote-newer')?.completionHistory).toEqual([
        200,
        lastSyncAt + 2000,
        now - 500,
      ]);
      expect(stores.tasks.get('new-local')?.title).toBe('Brand new offline task');

      const uploadedBody = JSON.parse(String((mockFetch.mock.calls[2][1] as RequestInit).body));
      expect(uploadedBody.tasks.map((t: Task) => t.id).sort()).toEqual([
        'new-local',
        'shared-local-newer',
        'shared-remote-newer',
      ]);
    });

    it('drops pre-existing edited task missing from Drive during 30-day stale sync', async () => {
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
            id: 'expired-remote-delete',
            title: 'Edited locally after remote delete',
            completionHistory: [now - 1000],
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
              version: SYNC_VERSION,
              exportedAt: now - 1000,
              tasks: [],
            }),
        });
      vi.stubGlobal('fetch', mockFetch);

      const result = await syncWithGoogleDrive('token-123');
      expect(result).toMatchObject({
        success: true,
        staleReplaced: true,
        preservedNewTasksCount: 0,
        discardedStaleEditsCount: 1,
      });
      expect(stores.tasks.has('expired-remote-delete')).toBe(false);
      expect(mockFetch).toHaveBeenCalledTimes(2);
    });

    it('propagates fresh local deletes on shared tasks while ignoring expired local tombstones during 30-day stale sync', async () => {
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
            id: 'deleted-during-outage',
            title: 'Deleted offline',
            completionHistory: [],
            createdAt: 10,
            updatedAt: lastSyncAt + 5000,
            deletedAt: lastSyncAt + 5000,
          },
          {
            id: 'stale-local-tombstone',
            title: 'Old local delete',
            completionHistory: [],
            createdAt: 10,
            updatedAt: lastSyncAt - 1000,
            deletedAt: lastSyncAt - 1000,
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
              tasks: [
                {
                  id: 'deleted-during-outage',
                  title: 'Still on Drive',
                  completionHistory: [],
                  createdAt: 10,
                  updatedAt: 50,
                },
                {
                  id: 'stale-local-tombstone',
                  title: 'Revived remotely',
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
      expect(result.success).toBe(true);
      expect(result.staleReplaced).toBe(true);

      expect(stores.tasks.get('deleted-during-outage')?.deletedAt).toBe(lastSyncAt + 5000);
      expect(stores.tasks.get('stale-local-tombstone')?.deletedAt ?? null).toBeNull();
      expect(stores.tasks.get('stale-local-tombstone')?.title).toBe('Revived remotely');

      const uploadedBody = JSON.parse(String((mockFetch.mock.calls[2][1] as RequestInit).body));
      const uploadedById = new Map<string, Task>(
        uploadedBody.tasks.map((t: Task) => [t.id, t])
      );
      expect(uploadedById.get('deleted-during-outage')?.deletedAt).toBe(lastSyncAt + 5000);
      expect(uploadedById.get('stale-local-tombstone')?.deletedAt ?? null).toBeNull();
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
});
