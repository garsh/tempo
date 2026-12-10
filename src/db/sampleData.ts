import type { Task } from '../types/task';
import { formatDate } from '../domain/recurrence';

/** Prefix shared by every sample task id. */
export const SAMPLE_ID_PREFIX = 'demo-';

export function isSampleId(id: string): boolean {
  return id.startsWith(SAMPLE_ID_PREFIX);
}

/**
 * Demo tasks, dated relative to `nowDate`.
 * Loaded on demand from Settings → "Load sample tasks".
 */
export function buildSampleData(nowDate: Date = new Date()): Task[] {
  const now = nowDate.getTime();
  const today = formatDate(nowDate);
  const tomorrow = formatDate(new Date(now + 86400000));
  const inThree = formatDate(new Date(now + 86400000 * 3));

  return [
    {
      id: 'demo-1',
      title: 'Water indoor plants',
      notes: 'Check soil moisture for the ferns and monstera',
      dueAt: null,
      recurrence: {
        type: 'after_completion',
        intervalValue: 3,
        maxIntervalValue: 5,
        intervalUnit: 'days',
      },
      createdAt: now - 86400000 * 10,
      updatedAt: now,
      completionHistory: [now - 86400000 * 4],
    },
    {
      id: 'demo-2',
      title: 'Back up laptop to external drive',
      notes: 'Run Time Machine / backup script',
      dueAt: today,
      recurrence: {
        type: 'fixed_interval',
        intervalValue: 1,
        intervalUnit: 'weeks',
      },
      createdAt: now - 86400000 * 7,
      updatedAt: now,
      completionHistory: [now - 86400000 * 7],
    },
    {
      id: 'demo-3',
      title: 'Buy groceries for the week',
      notes: 'Milk, eggs, greens',
      dueAt: today,
      recurrence: null,
      createdAt: now,
      updatedAt: now,
      completionHistory: [],
    },
    {
      id: 'demo-4',
      title: 'Deep clean coffee machine',
      notes: 'Run vinegar or descaler cycle',
      dueAt: null,
      recurrence: {
        type: 'after_completion',
        intervalValue: 2,
        maxIntervalValue: 3,
        intervalUnit: 'weeks',
      },
      createdAt: now - 86400000 * 30,
      updatedAt: now,
      completionHistory: [now - 86400000 * 24],
    },
    {
      id: 'demo-5',
      title: 'Call dentist to schedule checkup',
      dueAt: null,
      recurrence: null,
      createdAt: now,
      updatedAt: now,
      completionHistory: [],
    },
    {
      id: 'demo-6',
      title: 'Team standup notes',
      notes: 'Prep talking points',
      dueAt: tomorrow,
      recurrence: null,
      createdAt: now,
      updatedAt: now,
      completionHistory: [],
    },
    {
      id: 'demo-7',
      title: 'Pay rent',
      dueAt: inThree,
      recurrence: {
        type: 'fixed_interval',
        intervalValue: 1,
        intervalUnit: 'months',
        monthDay: 1,
      },
      createdAt: now,
      updatedAt: now,
      completionHistory: [],
    },
    {
      id: 'demo-8',
      title: 'Morning stretch',
      dueAt: today,
      recurrence: {
        type: 'fixed_interval',
        intervalValue: 1,
        intervalUnit: 'weeks',
        weekdays: [1, 2, 3, 4, 5],
      },
      createdAt: now,
      updatedAt: now,
      completionHistory: [],
    },
    {
      id: 'demo-9',
      title: 'Research solar panels for garage',
      notes: 'Compare quotes and battery options',
      dueAt: null,
      someday: true,
      recurrence: null,
      sortOrder: 1000,
      createdAt: now,
      updatedAt: now,
      completionHistory: [],
    },
    {
      id: 'demo-10',
      title: 'Plan autumn trip to Kyoto',
      dueAt: null,
      someday: true,
      recurrence: null,
      sortOrder: 2000,
      createdAt: now,
      updatedAt: now,
      completionHistory: [],
    },
  ];
}
