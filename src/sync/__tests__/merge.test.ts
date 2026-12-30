import { describe, it, expect } from 'vitest';
import { TOMBSTONE_TTL_MS, hasExpiredTombstones, mergeTasks } from '../merge';
import { MAX_HISTORY } from '../syncConstants';
import type { Task } from '../../types/task';

describe('Merge & Conflict Resolution Engine', () => {
  const resolveTaskConflict = (local: Task, remote: Task): Task => mergeTasks([local], [remote])[0];
  const baseTask: Task = {
    id: 'task-1',
    title: 'Water Fern',
    dueAt: '2026-09-25',
    recurrence: {
      type: 'fixed_interval',
      intervalValue: 3,
      intervalUnit: 'days',
    },
    createdAt: 1000,
    updatedAt: 1000,
    completionHistory: [500],
  };

  it('keeps local-only and adds remote-only tasks', () => {
    const localTask: Task = { ...baseTask, id: 'local-only' };
    const remoteTask: Task = { ...baseTask, id: 'remote-only' };

    const merged = mergeTasks([localTask], [remoteTask]);
    expect(merged.length).toBe(2);
    expect(merged.find((t) => t.id === 'local-only')).toBeDefined();
    expect(merged.find((t) => t.id === 'remote-only')).toBeDefined();
  });

  it('resolves metadata conflicts using Last-Write-Wins (LWW)', () => {
    const local: Task = {
      ...baseTask,
      title: 'Water Fern in Living Room',
      updatedAt: 2000,
    };
    const remote: Task = {
      ...baseTask,
      title: 'Water Small Fern',
      updatedAt: 1500,
    };

    const resolved = resolveTaskConflict(local, remote);
    expect(resolved.title).toBe('Water Fern in Living Room');
    expect(resolved.updatedAt).toBe(2000);
  });

  it('unions completion history when tasks are checked off across devices', () => {
    const phoneVersion: Task = {
      ...baseTask,
      completionHistory: [500, 1500],
      updatedAt: 1500,
    };
    const laptopVersion: Task = {
      ...baseTask,
      completionHistory: [500, 2500],
      updatedAt: 2500,
    };

    const resolved = resolveTaskConflict(phoneVersion, laptopVersion);
    expect(resolved.completionHistory).toEqual([500, 1500, 2500]);
  });

  it('caps the union of completion history at MAX_HISTORY entries', () => {
    const localHistory = Array.from({ length: 30_000 }, (_, i) => 1 + i);
    const remoteHistory = Array.from({ length: 30_000 }, (_, i) => 20_000 + i);
    const resolved = resolveTaskConflict(
      { ...baseTask, completionHistory: localHistory, updatedAt: 1 },
      { ...baseTask, completionHistory: remoteHistory, updatedAt: 2 }
    );
    expect(resolved.completionHistory).toHaveLength(MAX_HISTORY);
    expect(resolved.completionHistory[0]).toBe(49_999 - MAX_HISTORY + 1);
    expect(resolved.completionHistory.at(-1)).toBe(49_999);
  });

  it('unions skippedDates and preserves startDate across conflicts', () => {
    const phoneVersion: Task = {
      ...baseTask,
      startDate: '2026-09-01',
      skippedDates: ['2026-09-10'],
      updatedAt: 1500,
    };
    const laptopVersion: Task = {
      ...baseTask,
      skippedDates: ['2026-09-10', '2026-09-15'],
      updatedAt: 2500,
    };

    const resolved = resolveTaskConflict(phoneVersion, laptopVersion);
    expect(resolved.skippedDates).toEqual(['2026-09-10', '2026-09-15']);
    expect(resolved.startDate).toBe('2026-09-01');
  });

  it('respects soft-delete tombstones', () => {
    const activeLocal: Task = {
      ...baseTask,
      updatedAt: 1000,
    };
    const deletedRemote: Task = {
      ...baseTask,
      deletedAt: 1800,
      updatedAt: 1800,
    };

    const resolved = resolveTaskConflict(activeLocal, deletedRemote);
    expect(resolved.deletedAt).toBe(1800);
  });

  it('resurrects a task if an update occurred after a deletion', () => {
    const deletedRemote: Task = {
      ...baseTask,
      deletedAt: 1500,
      updatedAt: 1500,
    };
    const updatedLocal: Task = {
      ...baseTask,
      title: 'Resurrected Task',
      deletedAt: null,
      updatedAt: 2000,
    };

    const resolved = resolveTaskConflict(updatedLocal, deletedRemote);
    expect(resolved.deletedAt).toBeNull();
    expect(resolved.title).toBe('Resurrected Task');
  });

  it('merges one-off and recurring fields via LWW', () => {
    const local: Task = {
      ...baseTask,
      recurrence: null,
      updatedAt: 3000,
    };
    const remote: Task = {
      ...baseTask,
      recurrence: {
        type: 'fixed_interval',
        intervalValue: 1,
        intervalUnit: 'weeks',
      },
      updatedAt: 2000,
    };

    const resolved = resolveTaskConflict(local, remote);
    expect(resolved.recurrence).toBeNull();
  });

  it('unions removedCompletions CRDT tombstones, subtracts deleted entries, and clears startDate on window tasks', () => {
    const ts1 = new Date(2026, 4, 1, 12, 0, 0).getTime();
    const ts2 = new Date(2026, 4, 10, 12, 0, 0).getTime();
    const ts3 = new Date(2026, 4, 18, 12, 0, 0).getTime();

    const windowBase: Task = {
      id: 'approx-1',
      title: 'Vacuum rug',
      dueAt: null,
      startDate: '2026-05-01',
      recurrence: {
        type: 'after_completion',
        intervalValue: 5,
        maxIntervalValue: 8,
        intervalUnit: 'days',
      },
      completionHistory: [ts1],
      removedCompletions: [ts2],
      createdAt: 1000,
      updatedAt: 2000,
    };

    // Device B still has ts2 in history and also completed ts3, while removing ts1
    const remote: Task = {
      ...windowBase,
      startDate: '2026-04-20',
      completionHistory: [ts1, ts2, ts3],
      removedCompletions: [ts1],
      updatedAt: 3000,
    };

    const merged = mergeTasks([windowBase], [remote]);
    expect(merged).toHaveLength(1);
    expect(merged[0].removedCompletions).toEqual([ts1, ts2].sort((a, b) => a - b));
    expect(merged[0].completionHistory).toEqual([ts3]);
    expect(merged[0].startDate).toBeNull();
  });

  it('keeps an approximate firstOpenDate when the other copy omits it, and lets a newer explicit clear win', () => {
    const dated: Task = {
      id: 'approx-open',
      title: 'Filter',
      dueAt: null,
      startDate: null,
      firstOpenDate: '2026-06-01',
      recurrence: {
        type: 'after_completion',
        intervalValue: 3,
        maxIntervalValue: 6,
        intervalUnit: 'months',
      },
      completionHistory: [],
      createdAt: 1000,
      updatedAt: 2000,
    };
    const renamed = { ...dated, title: 'Furnace filter', updatedAt: 5000 };
    delete renamed.firstOpenDate;
    const kept = mergeTasks([dated], [renamed]);
    expect(kept[0].title).toBe('Furnace filter');
    expect(kept[0].firstOpenDate).toBe('2026-06-01');

    const cleared: Task = { ...dated, firstOpenDate: null, title: 'Cleared', updatedAt: 6000 };
    expect(mergeTasks([dated], [cleared])[0].firstOpenDate).toBeNull();

    const olderClear: Task = { ...dated, firstOpenDate: null, updatedAt: 1000 };
    expect(mergeTasks([dated], [olderClear])[0].firstOpenDate).toBe('2026-06-01');

    const newerDate: Task = { ...dated, firstOpenDate: '2026-07-01', updatedAt: 7000 };
    expect(mergeTasks([dated], [newerDate])[0].firstOpenDate).toBe('2026-07-01');
  });

  it('unions removedSkippedDates tombstones so unskipped dates do not resurrect and preserves winner rescheduledDates/scheduleHistory', () => {
    const local: Task = {
      id: 'rec-merge-1',
      title: 'Trash',
      dueAt: '2026-11-22',
      startDate: '2026-11-22',
      recurrence: { type: 'fixed_interval', intervalValue: 1, intervalUnit: 'weeks', weekdays: [0] },
      completionHistory: [],
      skippedDates: ['2026-11-07'],
      removedSkippedDates: ['2026-11-28'],
      rescheduledDates: { '2026-11-29': '2026-11-30' },
      scheduleHistory: [
        {
          startDate: '2026-11-01',
          endDate: '2026-11-20',
          recurrence: { type: 'fixed_interval', intervalValue: 1, intervalUnit: 'weeks', weekdays: [6] },
        },
      ],
      createdAt: 1000,
      updatedAt: 4000,
    };
    const remote: Task = {
      ...local,
      startDate: '2026-11-01',
      skippedDates: ['2026-11-07', '2026-11-28'],
      removedSkippedDates: undefined,
      rescheduledDates: undefined,
      scheduleHistory: undefined,
      updatedAt: 2000,
    };

    const merged = mergeTasks([local], [remote]);
    expect(merged).toHaveLength(1);
    expect(merged[0].skippedDates).toEqual(['2026-11-07']);
    expect(merged[0].removedSkippedDates).toEqual(['2026-11-28']);
    expect(merged[0].startDate).toBe('2026-11-22');
    expect(merged[0].rescheduledDates).toEqual({ '2026-11-29': '2026-11-30' });
    expect(merged[0].scheduleHistory).toHaveLength(1);
  });

  it('prunes tombstones with deletedAt <= prunedBefore', () => {
    const cutoff = 5000;
    const localTasks: Task[] = [
      { ...baseTask, id: 'old-del', deletedAt: 4000, updatedAt: 4000 },
      { ...baseTask, id: 'exact-del', deletedAt: 5000, updatedAt: 5000 },
      { ...baseTask, id: 'fresh-del', deletedAt: 5001, updatedAt: 5001 },
      { ...baseTask, id: 'active-task', updatedAt: 3000 },
    ];
    const remoteTasks: Task[] = [
      { ...baseTask, id: 'remote-old-del', deletedAt: 2000, updatedAt: 2000 },
      { ...baseTask, id: 'active-task', updatedAt: 3000 },
    ];
    const mergedTasks = mergeTasks(localTasks, remoteTasks, { prunedBefore: cutoff });
    expect(mergedTasks.map((t) => t.id)).toEqual(['fresh-del', 'active-task']);
  });

  it('drops stale active local items removed and pruned remotely while preserving offline edits and unsynced devices', () => {
    const prunedBefore = 5000;
    const localSyncedBefore = 4000;
    const localTasks: Task[] = [
      { ...baseTask, id: 'stale-active', updatedAt: 3000 },
      { ...baseTask, id: 'edited-offline', updatedAt: 4500 },
      { ...baseTask, id: 'kept-remote', updatedAt: 1000 },
    ];
    const remoteTasks: Task[] = [{ ...baseTask, id: 'kept-remote', updatedAt: 1000 }];

    const syncedMerge = mergeTasks(localTasks, remoteTasks, {
      prunedBefore,
      localSyncedBefore,
      hasRemote: true,
    });
    expect(syncedMerge.map((t) => t.id)).toEqual(['edited-offline', 'kept-remote']);

    // Fresh device (localSyncedBefore == null) keeps local active tasks instead of dropping them
    const freshDeviceMerge = mergeTasks(localTasks, remoteTasks, {
      prunedBefore,
      localSyncedBefore: null,
      hasRemote: true,
    });
    expect(freshDeviceMerge.map((t) => t.id)).toEqual([
      'stale-active',
      'edited-offline',
      'kept-remote',
    ]);
  });

  it('detects expired tombstones using TOMBSTONE_TTL_MS', () => {
    const now = 1_795_461_688_588;
    const cutoff = now - TOMBSTONE_TTL_MS;
    expect(hasExpiredTombstones([{ deletedAt: cutoff + 1 }], cutoff)).toBe(false);
    expect(hasExpiredTombstones([{ deletedAt: cutoff }], cutoff)).toBe(true);
    expect(hasExpiredTombstones([{ deletedAt: null }], cutoff)).toBe(false);
  });

  it('uses per-date skippedDateUpdatedAt LWW so skip -> unskip -> re-skip converges and clears stale startDate on non-recurring tasks', () => {
    const local: Task = {
      ...baseTask,
      id: 'reskip-1',
      startDate: '2026-11-01',
      recurrence: { type: 'fixed_interval', intervalValue: 1, intervalUnit: 'days' },
      skippedDates: ['2026-11-10'],
      skippedDateUpdatedAt: { '2026-11-10': 5000 },
      updatedAt: 5000,
    };
    const remote: Task = {
      ...local,
      skippedDates: [],
      removedSkippedDates: ['2026-11-10'],
      skippedDateUpdatedAt: { '2026-11-10': 3000 },
      updatedAt: 4000,
    };

    const merged = mergeTasks([local], [remote]);
    expect(merged[0].skippedDates).toEqual(['2026-11-10']);
    expect(merged[0].removedSkippedDates).toBeUndefined();
    expect(merged[0].skippedDateUpdatedAt).toEqual({ '2026-11-10': 5000 });

    const oneOffLocal: Task = {
      ...baseTask,
      id: 'oneoff-clean-start',
      startDate: '2026-10-01',
      recurrence: null,
      updatedAt: 2000,
    };
    const oneOffRemote: Task = {
      ...oneOffLocal,
      startDate: '2026-10-01',
      updatedAt: 1000,
    };
    const mergedOneOff = mergeTasks([oneOffLocal], [oneOffRemote]);
    expect(mergedOneOff[0].startDate).toBeNull();
  });

  it('merges per-date sortOrderByDate overrides by date key without clobbering across days and drops on non-fixed tasks', () => {
    const local: Task = {
      ...baseTask,
      id: 'rec-sort-1',
      startDate: '2026-12-01',
      recurrence: { type: 'fixed_interval', intervalValue: 1, intervalUnit: 'days' },
      sortOrder: 1000,
      sortOrderByDate: { '2026-12-08': 3000, '2026-12-10': 500 },
      sortOrderByDateUpdatedAt: { '2026-12-08': 2000, '2026-12-10': 4000, '2026-12-11': 5000 },
      updatedAt: 5000,
    };
    const remote: Task = {
      ...local,
      sortOrder: 2000,
      sortOrderByDate: { '2026-12-09': 1000, '2026-12-10': 2500, '2026-12-11': 1500 },
      sortOrderByDateUpdatedAt: { '2026-12-09': 3000, '2026-12-10': 3500, '2026-12-11': 2000 },
      updatedAt: 3500,
    };

    const merged = mergeTasks([local], [remote])[0]!;
    // Both Dec 8 (local) and Dec 9 (remote) survive; Dec 10 picks newer local (4000 > 3500); Dec 11 explicit clear (5000 > 2000) wins
    expect(merged.sortOrderByDate).toEqual({
      '2026-12-08': 3000,
      '2026-12-09': 1000,
      '2026-12-10': 500,
    });
    expect(merged.sortOrderByDateUpdatedAt).toEqual({
      '2026-12-08': 2000,
      '2026-12-09': 3000,
      '2026-12-10': 4000,
      '2026-12-11': 5000,
    });

    const nonFixedLocal: Task = {
      ...baseTask,
      id: 'non-fixed-sort',
      recurrence: null,
      sortOrderByDate: { '2026-12-08': 1000 },
      sortOrderByDateUpdatedAt: { '2026-12-08': 2000 },
      updatedAt: 3000,
    };
    const mergedNonFixed = mergeTasks([nonFixedLocal], [{ ...nonFixedLocal, updatedAt: 2000 }])[0]!;
    expect(mergedNonFixed.sortOrderByDate).toBeUndefined();
    expect(mergedNonFixed.sortOrderByDateUpdatedAt).toBeUndefined();
  });

  it('merges snoozedUntil and snoozedFrom via updatedAt LWW, keeps values over legacy copies, and drops on non-eligible tasks', () => {
    const snoozedFixed: Task = {
      ...baseTask,
      id: 'snooze-fixed',
      recurrence: { type: 'fixed_interval', intervalValue: 1, intervalUnit: 'weeks' },
      snoozedFrom: '2026-12-10',
      snoozedUntil: '2026-12-24',
      updatedAt: 3000,
    };
    const legacyRename: Task = { ...snoozedFixed, title: 'Renamed', updatedAt: 5000 };
    delete legacyRename.snoozedFrom;
    delete legacyRename.snoozedUntil;

    const kept = mergeTasks([snoozedFixed], [legacyRename])[0]!;
    expect(kept.title).toBe('Renamed');
    expect(kept.snoozedFrom).toBe('2026-12-10');
    expect(kept.snoozedUntil).toBe('2026-12-24');

    const cleared: Task = {
      ...snoozedFixed,
      snoozedFrom: null,
      snoozedUntil: null,
      updatedAt: 6000,
    };
    const clearedMerged = mergeTasks([snoozedFixed], [cleared])[0]!;
    expect(clearedMerged.snoozedFrom).toBeNull();
    expect(clearedMerged.snoozedUntil).toBeNull();

    const olderClear: Task = {
      ...snoozedFixed,
      snoozedFrom: null,
      snoozedUntil: null,
      updatedAt: 1000,
    };
    const keptOverOlderClear = mergeTasks([snoozedFixed], [olderClear])[0]!;
    expect(keptOverOlderClear.snoozedFrom).toBe('2026-12-10');
    expect(keptOverOlderClear.snoozedUntil).toBe('2026-12-24');

    const convertedToApprox: Task = {
      ...snoozedFixed,
      recurrence: { type: 'after_completion', intervalValue: 5, maxIntervalValue: 7, intervalUnit: 'days' },
      updatedAt: 7000,
    };
    const approxMerged = mergeTasks([snoozedFixed], [convertedToApprox])[0]!;
    expect(approxMerged.snoozedUntil).toBe('2026-12-24');
    expect(approxMerged.snoozedFrom).toBeNull();

    const convertedToOneTime: Task = {
      ...snoozedFixed,
      recurrence: null,
      updatedAt: 8000,
    };
    const oneTimeMerged = mergeTasks([snoozedFixed], [convertedToOneTime])[0]!;
    expect(oneTimeMerged.snoozedUntil).toBeNull();
    expect(oneTimeMerged.snoozedFrom).toBeNull();
  });

  it('merges concurrent single-occurrence move and series move independently of later title/notes edits (Bug C)', () => {
    const phoneOccMove: Task = {
      ...baseTask,
      id: 'sync-c-occ',
      title: 'Trash',
      startDate: '2026-11-02',
      dueAt: '2026-11-02',
      recurrence: { type: 'fixed_interval', intervalValue: 1, intervalUnit: 'weeks', weekdays: [1] },
      rescheduledDates: { '2026-11-09': '2026-11-10' },
      rescheduledDatesUpdatedAt: { '2026-11-09': 3000 },
      updatedAt: 3000,
    };
    const laptopRename: Task = {
      ...phoneOccMove,
      title: 'Trash & Recycling',
      notes: 'Put bin out early',
      rescheduledDates: undefined,
      rescheduledDatesUpdatedAt: undefined,
      updatedAt: 5000,
    };
    const mergedOcc = mergeTasks([phoneOccMove], [laptopRename])[0]!;
    expect(mergedOcc.title).toBe('Trash & Recycling');
    expect(mergedOcc.notes).toBe('Put bin out early');
    expect(mergedOcc.rescheduledDates).toEqual({ '2026-11-09': '2026-11-10' });
    expect(mergedOcc.rescheduledDatesUpdatedAt).toEqual({ '2026-11-09': 3000 });

    // Target-date collision resolves to newer per-key timestamp
    const collisionA: Task = {
      ...phoneOccMove,
      rescheduledDates: { '2026-11-09': '2026-11-12' },
      rescheduledDatesUpdatedAt: { '2026-11-09': 4000 },
      updatedAt: 4000,
    };
    const collisionB: Task = {
      ...phoneOccMove,
      rescheduledDates: { '2026-11-16': '2026-11-12' },
      rescheduledDatesUpdatedAt: { '2026-11-16': 6000 },
      updatedAt: 6000,
    };
    const mergedCollision = mergeTasks([collisionA], [collisionB])[0]!;
    expect(mergedCollision.rescheduledDates).toEqual({ '2026-11-16': '2026-11-12' });

    // Concurrent series move + later title edit keeps both
    const seriesMoved: Task = {
      ...baseTask,
      id: 'sync-c-series',
      title: 'Trash',
      startDate: '2026-11-19',
      dueAt: '2026-11-19',
      recurrence: { type: 'fixed_interval', intervalValue: 1, intervalUnit: 'weeks', weekdays: [4] },
      scheduleHistory: [
        {
          startDate: '2026-11-02',
          endDate: '2026-11-18',
          recurrence: { type: 'fixed_interval', intervalValue: 1, intervalUnit: 'weeks', weekdays: [1] },
        },
      ],
      scheduleUpdatedAt: 3000,
      updatedAt: 3000,
    };
    const seriesRenamed: Task = {
      ...baseTask,
      id: 'sync-c-series',
      title: 'Bin night',
      startDate: '2026-11-02',
      dueAt: '2026-11-02',
      recurrence: { type: 'fixed_interval', intervalValue: 1, intervalUnit: 'weeks', weekdays: [1] },
      scheduleUpdatedAt: 1000,
      updatedAt: 5000,
    };
    const mergedSeries = mergeTasks([seriesMoved], [seriesRenamed])[0]!;
    expect(mergedSeries.title).toBe('Bin night');
    expect(mergedSeries.recurrence?.weekdays).toEqual([4]);
    expect(mergedSeries.startDate).toBe('2026-11-19');
    expect(mergedSeries.dueAt).toBe('2026-11-19');
    expect(mergedSeries.scheduleHistory).toHaveLength(1);
    expect(mergedSeries.scheduleUpdatedAt).toBe(3000);

    // Skip on the same origDate with equal/newer timestamp drops an older reschedule
    const skippedLater: Task = {
      ...phoneOccMove,
      rescheduledDates: undefined,
      rescheduledDatesUpdatedAt: undefined,
      skippedDates: ['2026-11-09'],
      skippedDateUpdatedAt: { '2026-11-09': 4000 },
      updatedAt: 4000,
    };
    const mergedSkipWins = mergeTasks([phoneOccMove], [skippedLater])[0]!;
    expect(mergedSkipWins.skippedDates).toEqual(['2026-11-09']);
    expect(mergedSkipWins.rescheduledDates).toBeUndefined();

    // Type conversion to after_completion + later concurrent rename keeps rename and drops fixed-only fields
    const convertedApprox: Task = {
      ...baseTask,
      id: 'sync-c-convert',
      title: 'Water plants',
      dueAt: null,
      startDate: null,
      snoozedFrom: null,
      recurrence: {
        type: 'after_completion',
        intervalValue: 5,
        maxIntervalValue: 7,
        intervalUnit: 'days',
      },
      scheduleUpdatedAt: 3000,
      updatedAt: 3000,
    };
    const renamedFixed: Task = {
      ...baseTask,
      id: 'sync-c-convert',
      title: 'Water ferns',
      dueAt: '2026-11-09',
      startDate: '2026-11-02',
      snoozedFrom: '2026-11-09',
      rescheduledDates: { '2026-11-09': '2026-11-10' },
      scheduleHistory: [
        {
          startDate: '2026-10-01',
          endDate: '2026-11-01',
          recurrence: { type: 'fixed_interval', intervalValue: 1, intervalUnit: 'weeks', weekdays: [1] },
        },
      ],
      recurrence: { type: 'fixed_interval', intervalValue: 1, intervalUnit: 'weeks', weekdays: [1] },
      updatedAt: 5000,
    };
    const mergedConverted = mergeTasks([convertedApprox], [renamedFixed])[0]!;
    expect(mergedConverted.title).toBe('Water ferns');
    expect(mergedConverted.recurrence?.type).toBe('after_completion');
    expect(mergedConverted.dueAt).toBeNull();
    expect(mergedConverted.startDate).toBeNull();
    expect(mergedConverted.rescheduledDates).toBeUndefined();
    expect(mergedConverted.scheduleHistory).toBeUndefined();
    expect(mergedConverted.snoozedFrom).toBeNull();

    // Two-sided scheduleUpdatedAt vs updatedAt: newer schedule wins even when other device has newer updatedAt
    const schedNewer: Task = {
      ...baseTask,
      id: 'sync-c-two-sided',
      title: 'Old title',
      startDate: '2026-11-18',
      dueAt: '2026-11-18',
      recurrence: { type: 'fixed_interval', intervalValue: 1, intervalUnit: 'weeks', weekdays: [3] },
      scheduleUpdatedAt: 4000,
      updatedAt: 4000,
    };
    const titleNewer: Task = {
      ...baseTask,
      id: 'sync-c-two-sided',
      title: 'Latest Title',
      startDate: '2026-11-02',
      dueAt: '2026-11-02',
      recurrence: { type: 'fixed_interval', intervalValue: 1, intervalUnit: 'weeks', weekdays: [1] },
      scheduleUpdatedAt: 3000,
      updatedAt: 5000,
    };
    const mergedTwoSided = mergeTasks([schedNewer], [titleNewer])[0]!;
    expect(mergedTwoSided.title).toBe('Latest Title');
    expect(mergedTwoSided.recurrence?.weekdays).toEqual([3]);
    expect(mergedTwoSided.startDate).toBe('2026-11-18');
    expect(mergedTwoSided.scheduleUpdatedAt).toBe(4000);

    // Explicit deletion tombstone beats a legacy remote copy lacking rescheduledDatesUpdatedAt
    const localDeletedMove: Task = {
      ...phoneOccMove,
      rescheduledDates: undefined,
      rescheduledDatesUpdatedAt: { '2026-11-29': 5000 },
      updatedAt: 5000,
    };
    const legacyRemoteMove: Task = {
      ...phoneOccMove,
      rescheduledDates: { '2026-11-29': '2026-11-30' },
      rescheduledDatesUpdatedAt: undefined,
      updatedAt: 3000,
    };
    const mergedTombstone = mergeTasks([localDeletedMove], [legacyRemoteMove])[0]!;
    expect(mergedTombstone.rescheduledDates).toBeUndefined();
    expect(mergedTombstone.rescheduledDatesUpdatedAt).toEqual({ '2026-11-29': 5000 });
  });

  it('returns minimal tombstones without deleted recurring history and preserves undo updatedAt', () => {
    const richRecurring: Task = {
      ...baseTask,
      id: 'recurring-del',
      title: 'Water garden',
      notes: 'Front and back beds',
      startDate: '2026-01-01',
      dueAt: '2026-01-10',
      recurrence: { type: 'fixed_interval', intervalValue: 3, intervalUnit: 'days' },
      completionHistory: [1000, 2000, 3000],
      skippedDates: ['2026-01-04'],
      rescheduledDates: { '2026-01-07': '2026-01-08' },
      scheduleHistory: [
        {
          startDate: '2026-01-01',
          endDate: '2026-01-05',
          recurrence: { type: 'fixed_interval', intervalValue: 2, intervalUnit: 'days' },
        },
      ],
      scheduleUpdatedAt: 4000,
      sortOrderByDate: { '2026-01-10': 500 },
      updatedAt: 4000,
    };
    const deleteTombstone: Task = {
      id: 'recurring-del',
      title: '',
      completionHistory: [],
      createdAt: richRecurring.createdAt,
      updatedAt: 5000,
      deletedAt: 5000,
    };

    const merged = mergeTasks([deleteTombstone], [richRecurring])[0]!;
    expect(merged).toEqual({
      id: 'recurring-del',
      title: '',
      completionHistory: [],
      createdAt: richRecurring.createdAt,
      updatedAt: 5000,
      deletedAt: 5000,
    });
    expect(merged.recurrence).toBeUndefined();
    expect(merged.rescheduledDates).toBeUndefined();
    expect(merged.scheduleHistory).toBeUndefined();
    expect(merged.sortOrderByDate).toBeUndefined();
    expect(merged.scheduleUpdatedAt).toBeUndefined();
    expect(merged.notes).toBeUndefined();

    // Reverse direction (remote tombstone beats local rich copy)
    const mergedReverse = mergeTasks([richRecurring], [deleteTombstone])[0]!;
    expect(mergedReverse).toEqual(merged);
  });
});
