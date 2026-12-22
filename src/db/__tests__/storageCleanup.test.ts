// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Task } from '../../types/task';
import { clearAllData, clearSampleTasks } from '../maintenance';
import { db } from '../schema';
import { softDeleteTask } from '../taskSave';
import { getTombstonesPrunedBefore, setTombstonesPrunedBefore } from '../../sync/syncWatermark';

function makeTask(id: string, overrides: Partial<Task> = {}): Task {
  return {
    id,
    title: `Task ${id}`,
    completionHistory: [],
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    ...overrides,
  };
}

describe('storage cleanup', () => {
  let taskStore: Map<string, Task>;

  const wireStore = <T extends { id: string }>(table: unknown, map: Map<string, T>) => {
    const t = table as {
      toArray: () => Promise<T[]>;
      bulkPut: (items: T[]) => Promise<void>;
      bulkDelete: (ids: string[]) => Promise<void>;
      get: (id: string) => Promise<T | undefined>;
      put: (item: T) => Promise<void>;
      clear: () => Promise<void>;
    };
    vi.spyOn(t, 'toArray').mockImplementation(async () =>
      Array.from(map.values()).map((item) => structuredClone(item))
    );
    vi.spyOn(t, 'bulkPut').mockImplementation(async (items: T[]) => {
      for (const item of items) map.set(item.id, structuredClone(item));
    });
    vi.spyOn(t, 'bulkDelete').mockImplementation(async (ids: string[]) => {
      for (const id of ids) map.delete(id);
    });
    vi.spyOn(t, 'get').mockImplementation(async (id: string) => map.get(id));
    vi.spyOn(t, 'put').mockImplementation(async (item: T) => {
      map.set(item.id, structuredClone(item));
    });
    vi.spyOn(t, 'clear').mockImplementation(async () => {
      map.clear();
    });
  };

  beforeEach(() => {
    localStorage.clear();
    taskStore = new Map();

    wireStore(db.tasks, taskStore);
    vi.spyOn(db, 'transaction').mockImplementation((async (...args: unknown[]) => {
      const cb = args[args.length - 1] as () => Promise<unknown>;
      return cb();
    }) as never);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('softDeleteTask strips sensitive fields on local IndexedDB tombstones', async () => {
    const now = 1_795_461_688_588;
    vi.useFakeTimers();
    vi.setSystemTime(now);

    const task = makeTask('task-1', {
      title: 'Sensitive Task',
      notes: 'This is a sensitive note.',
      subtasks: [{ id: 'sub-1', title: 'Subtask 1', completed: false }],
      tags: ['tag1', 'tag2'],
    });
    taskStore.set(task.id, task);

    await softDeleteTask(task.id);

    const tombstone = taskStore.get(task.id);
    expect(tombstone).toEqual({
      id: task.id,
      title: '',
      completionHistory: [],
      createdAt: task.createdAt,
      updatedAt: now,
      deletedAt: now,
    });
  });

  it('clearSampleTasks strips sensitive fields on local IndexedDB tombstones', async () => {
    const now = 1_795_461_688_588;
    vi.useFakeTimers();
    vi.setSystemTime(now);

    const sampleTask = makeTask('demo-1', {
      title: 'Sample Task',
      notes: 'This is a sample note.',
      subtasks: [{ id: 'sub-1', title: 'Subtask 1', completed: false }],
      tags: ['tag1', 'tag2'],
    });
    taskStore.set(sampleTask.id, sampleTask);

    await clearSampleTasks();

    const tombstone = taskStore.get(sampleTask.id);
    expect(tombstone).toEqual({
      id: sampleTask.id,
      title: '',
      completionHistory: [],
      createdAt: sampleTask.createdAt,
      updatedAt: now,
      deletedAt: now,
    });
  });

  it('clearAllData removes all tasks and tombstones without creating tombstones, clears sync watermarks, and deletes the "tempo-share" cache', async () => {
    const now = 1_795_461_688_588;
    vi.useFakeTimers();
    vi.setSystemTime(now);

    const task = makeTask('task-1', {
      title: 'Sensitive Task',
      notes: 'This is a sensitive note.',
      subtasks: [{ id: 'sub-1', title: 'Subtask 1', completed: false }],
      tags: ['tag1', 'tag2'],
    });
    const existingTombstone = makeTask('del-1', {
      title: '',
      deletedAt: now - 5_000,
      updatedAt: now - 5_000,
    });
    taskStore.set(task.id, task);
    taskStore.set(existingTombstone.id, existingTombstone);
    setTombstonesPrunedBefore(now - 10_000);

    const cachesStub = {
      delete: vi.fn().mockResolvedValue(true),
    };
    vi.stubGlobal('caches', cachesStub);

    const removed = await clearAllData();

    expect(removed).toBe(1);
    expect(taskStore.size).toBe(0);
    expect(getTombstonesPrunedBefore()).toBe(0);
    expect(cachesStub.delete).toHaveBeenCalledWith('tempo-share');
  });
});
