import { vi } from 'vitest';
import type { Task } from '../../types/task';

export function createMockStorage(initial: Record<string, string> = {}) {
  const store = new Map<string, string>(Object.entries(initial));
  return {
    store,
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, String(v)),
    removeItem: (k: string) => store.delete(k),
    clear: () => store.clear(),
  };
}

export function wireMockDbTables(dbTasks: unknown, seed: { tasks?: Task[] }) {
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
    tasks: wireTable(dbTasks, seed.tasks ?? []),
  };
}
