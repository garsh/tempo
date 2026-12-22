import Dexie, { type Table } from 'dexie';
import type { Task } from '../types/task';
import { getDueDatePart } from '../domain/dateUtils';

/** Strip any legacy `THH:MM` suffix from `task.dueAt` in-place without changing `updatedAt`. */
export function stripDueTimeFromTaskRecord(task: { dueAt?: string | null }): void {
  if (typeof task.dueAt === 'string' && task.dueAt.includes('T')) {
    task.dueAt = getDueDatePart(task.dueAt);
  }
}

export class TempoDatabase extends Dexie {
  tasks!: Table<Task, string>;

  constructor() {
    super('TempoDatabase');

    this.version(1).stores({
      tasks: 'id, dueDate, updatedAt, deletedAt',
    });

    this.version(2)
      .stores({
        tasks: 'id, listId, dueAt, updatedAt, deletedAt, completedAt',
        lists: 'id, sortOrder, updatedAt, deletedAt',
      })
      .upgrade(async (tx) => {
        await tx.table('tasks').clear();
      });

    // v3: Add folders and a folderId index on lists.
    this.version(3).stores({
      tasks: 'id, listId, dueAt, updatedAt, deletedAt, completedAt',
      lists: 'id, folderId, sortOrder, updatedAt, deletedAt',
      folders: 'id, sortOrder, updatedAt, deletedAt',
    });

    // v4: Add savedFilters.
    this.version(4).stores({
      tasks: 'id, listId, dueAt, updatedAt, deletedAt, completedAt',
      lists: 'id, folderId, sortOrder, updatedAt, deletedAt',
      folders: 'id, sortOrder, updatedAt, deletedAt',
      savedFilters: 'id, updatedAt, deletedAt',
    });

    // v5: Drop savedFilters.
    this.version(5).stores({
      savedFilters: null,
    });

    // v6: One-time soft-delete cleanup of legacy undated non-recurring tasks
    this.version(6)
      .stores({
        tasks: 'id, listId, dueAt, updatedAt, deletedAt, completedAt',
        lists: 'id, folderId, sortOrder, updatedAt, deletedAt',
        folders: 'id, sortOrder, updatedAt, deletedAt',
      })
      .upgrade(async (tx) => {
        const now = Date.now();
        await tx
          .table('tasks')
          .toCollection()
          .modify((t: Task) => {
            if (!t.dueAt && !t.recurrence && !t.deletedAt) {
              t.deletedAt = now;
              t.updatedAt = now;
            }
          });
      });

    // v7: Drop unused lists/folders and the legacy task listId field.
    this.version(7)
      .stores({
        tasks: 'id, dueAt, updatedAt, deletedAt, completedAt',
        lists: null,
        folders: null,
      })
      .upgrade(async (tx) => {
        await tx.table('tasks').toCollection().modify((task: Record<string, unknown>) => {
          delete task.listId;
        });
      });

    // v8: Strip legacy time-of-day suffixes (THH:MM) from existing task dueAt values without bumping updatedAt.
    this.version(8)
      .stores({
        tasks: 'id, dueAt, updatedAt, deletedAt, completedAt',
      })
      .upgrade(async (tx) => {
        await tx.table('tasks').toCollection().modify(stripDueTimeFromTaskRecord);
      });
  }
}

export const db = new TempoDatabase();

/** Open the local database. Never seeds tasks. */
export async function initDatabase(): Promise<void> {
  await db.open();
}
