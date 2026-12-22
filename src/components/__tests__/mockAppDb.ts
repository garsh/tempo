// Import this module before App. vi.mock runs when this file evaluates.
import { vi } from 'vitest';
import type { Task, TaskInput } from '../../types/task';

const hoisted = vi.hoisted(() => ({
  mockDbState: {
    tasks: [] as Task[],
    listeners: new Set<() => void>(),
    nextId: 1,
    saveTask: vi.fn(async (_input: TaskInput) => undefined as Task | undefined),
    setTaskEndOnDate: vi.fn(async () => undefined),
    softDeleteTask: vi.fn(async (_id: string) => undefined as void | null),
    stopRecurringTask: vi.fn(async () => null as Task | null),
    reorderTasks: vi.fn(async () => undefined),
    completeTask: vi.fn(async (_id: string, _dateStr?: string) => null as Task | null),
    uncompleteTask: vi.fn(async (_id: string, _dateStr?: string) => null as Task | null),
    undoCompleteSoonTask: vi.fn(
      async (_id: string, _opts?: { restoreSomeday?: boolean }) => null as Task | null,
    ),
    logTaskCompletion: vi.fn(async () => undefined),
    removeTaskCompletion: vi.fn(async () => undefined),
    skipTaskOccurrence: vi.fn(async (_id: string, _dateStr: string) => null as Task | null),
    unskipTaskOccurrence: vi.fn(async (_id: string, _dateStr: string) => null as Task | null),
    updateTaskCompletionDate: vi.fn(async () => null as Task | null),
    moveRecurringOccurrenceOnly: vi.fn(async () => null as Task | null),
    moveRecurringSeries: vi.fn(async () => null as Task | null),
    restoreTaskSnapshot: vi.fn(async (_snapshot: Task) => undefined as Task | undefined),
    restoreTaskSnapshots: vi.fn(async () => undefined),
    clearAllData: vi.fn(async () => 0),
    getClearAllDataPreview: vi.fn(async () => ({
      openTasks: 0,
      completedTasks: 0,
      activeTasks: 0,
    })),
    clearSampleTasks: vi.fn(async () => 0),
    loadSampleTasks: vi.fn(async () => 0),
    isSampleId: vi.fn(() => false),
  },
}));

export const mockDbState = hoisted.mockDbState;

export function notifyMockDbListeners() {
  for (const fn of hoisted.mockDbState.listeners) fn();
}

vi.mock('../../db/schema', () => ({
  db: {
    tasks: {
      toArray: vi.fn(async () => [...hoisted.mockDbState.tasks]),
      get: vi.fn(async (id: string) => hoisted.mockDbState.tasks.find((t) => t.id === id)),
      put: vi.fn(async (task: Task) => {
        const idx = hoisted.mockDbState.tasks.findIndex((t) => t.id === task.id);
        if (idx >= 0) hoisted.mockDbState.tasks[idx] = task;
        else hoisted.mockDbState.tasks.push(task);
        notifyMockDbListeners();
      }),
    },
  },
  initDatabase: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../../db/taskSave', () => ({
  saveTask: hoisted.mockDbState.saveTask,
  setTaskEndOnDate: hoisted.mockDbState.setTaskEndOnDate,
  softDeleteTask: hoisted.mockDbState.softDeleteTask,
  stopRecurringTask: hoisted.mockDbState.stopRecurringTask,
}));

vi.mock('../../db/taskReorder', () => ({
  reorderTasks: hoisted.mockDbState.reorderTasks,
}));

vi.mock('../../db/taskCompletion', () => ({
  completeTask: hoisted.mockDbState.completeTask,
  uncompleteTask: hoisted.mockDbState.uncompleteTask,
  undoCompleteSoonTask: hoisted.mockDbState.undoCompleteSoonTask,
  logTaskCompletion: hoisted.mockDbState.logTaskCompletion,
  removeTaskCompletion: hoisted.mockDbState.removeTaskCompletion,
  skipTaskOccurrence: hoisted.mockDbState.skipTaskOccurrence,
  unskipTaskOccurrence: hoisted.mockDbState.unskipTaskOccurrence,
  updateTaskCompletionDate: hoisted.mockDbState.updateTaskCompletionDate,
}));

vi.mock('../../db/taskMoveRecurring', () => ({
  moveRecurringOccurrenceOnly: hoisted.mockDbState.moveRecurringOccurrenceOnly,
  moveRecurringSeries: hoisted.mockDbState.moveRecurringSeries,
}));

vi.mock('../../db/taskSnapshot', () => ({
  restoreTaskSnapshot: hoisted.mockDbState.restoreTaskSnapshot,
  restoreTaskSnapshots: hoisted.mockDbState.restoreTaskSnapshots,
}));

vi.mock('../../db/maintenance', () => ({
  clearAllData: hoisted.mockDbState.clearAllData,
  getClearAllDataPreview: hoisted.mockDbState.getClearAllDataPreview,
  clearSampleTasks: hoisted.mockDbState.clearSampleTasks,
  loadSampleTasks: hoisted.mockDbState.loadSampleTasks,
}));

vi.mock('../../db/sampleData', () => ({
  isSampleId: hoisted.mockDbState.isSampleId,
}));

vi.mock('dexie-react-hooks', async () => {
  const React = await import('react');
  return {
    useLiveQuery: () => {
      const [tasks, setTasks] = React.useState<Task[]>(() => [...hoisted.mockDbState.tasks]);
      React.useEffect(() => {
        const update = () => setTasks([...hoisted.mockDbState.tasks]);
        hoisted.mockDbState.listeners.add(update);
        update();
        return () => {
          hoisted.mockDbState.listeners.delete(update);
        };
      }, []);
      return tasks;
    },
  };
});
