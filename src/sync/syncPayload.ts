import { hasSyncedPrefs, sanitizeSyncedPrefs, type SyncedPrefs } from '../prefs/prefs';
import type { SyncData, Task } from '../types/task';
import {
  MAX_SYNC_BYTES,
  MAX_SYNC_RECORDS,
  SYNC_VERSION,
  SyncPayloadError,
  formatByteSize,
  utf8ByteLength,
} from './syncConstants';
import { asFinite, clampTimestamp, sanitizeTask } from './syncSanitize';

interface ParsedSyncPayload {
  tasks: Task[];
  /** Present when the backup named an exportedAt. Clamped the same way as record timestamps. */
  exportedAt?: number;
  /** Present when the backup declared a tombstone prune watermark. */
  tombstonesPrunedBefore?: number;
  /** Present when the backup included non-default or explicitly timestamped preferences. */
  prefs?: SyncedPrefs;
}

interface ParseSyncOptions {
  maxBytes?: number;
  maxRecords?: number;
  /** Clock used for the future-timestamp clamp. Defaults to Date.now(). */
  now?: number;
  /** Highest supported payload version. Defaults to SYNC_VERSION. */
  maxVersion?: number;
}

function exceedsMaxBytes(text: string, maxBytes: number): boolean {
  if (text.length > maxBytes) return true;
  if (text.length * 3 <= maxBytes) return false;
  return utf8ByteLength(text) > maxBytes;
}

function requireBoundedRecords(value: unknown, maxRecords: number): unknown[] {
  if (!Array.isArray(value)) return [];
  if (value.length > maxRecords) {
    throw new SyncPayloadError(
      `Backup has too many records (${value.length.toLocaleString()}, max ${maxRecords.toLocaleString()}).`,
      'too_large'
    );
  }
  return value;
}

/**
 * Parse a JSON backup (SyncData object or a legacy Task[]) into clean records.
 * Drops individual bad rows. Throws if the body is too large, not JSON, or `tasks` is not an array.
 */
export function parseSyncPayload(text: string, opts: ParseSyncOptions = {}): ParsedSyncPayload {
  const maxBytes = opts.maxBytes ?? MAX_SYNC_BYTES;
  const maxRecords = opts.maxRecords ?? MAX_SYNC_RECORDS;
  if (exceedsMaxBytes(text, maxBytes)) {
    throw new SyncPayloadError(
      `Backup is too large (${formatByteSize(utf8ByteLength(text))}, max ${formatByteSize(maxBytes)}).`,
      'too_large'
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new SyncPayloadError('Invalid backup JSON.', 'invalid');
  }
  const now = opts.now ?? Date.now();

  let taskRows: unknown[];
  let exportedAt: number | undefined;
  let tombstonesPrunedBefore: number | undefined;
  let prefs: SyncedPrefs | undefined;

  if (Array.isArray(parsed)) {
    taskRows = requireBoundedRecords(parsed, maxRecords);
  } else if (parsed && typeof parsed === 'object') {
    const record = parsed as Record<string, unknown>;
    const version = asFinite(record.version);
    const maxVersion = opts.maxVersion ?? SYNC_VERSION;
    if (version !== undefined && version > maxVersion) {
      throw new SyncPayloadError(
        'This backup was created by a newer version of Tempo. Refresh or update the app before syncing.',
        'unsupported_version'
      );
    }
    if (!Array.isArray(record.tasks)) {
      throw new SyncPayloadError('Invalid format: tasks array missing.', 'tasks_not_array');
    }
    taskRows = requireBoundedRecords(record.tasks, maxRecords);
    const stamped = asFinite(record.exportedAt);
    if (stamped !== undefined) exportedAt = clampTimestamp(stamped, now);
    const pruned = asFinite(record.tombstonesPrunedBefore);
    if (pruned !== undefined && pruned > 0) tombstonesPrunedBefore = clampTimestamp(pruned, now);
    if (record.prefs && typeof record.prefs === 'object' && !Array.isArray(record.prefs)) {
      const sanitized = sanitizeSyncedPrefs(record.prefs, (ts) => clampTimestamp(ts, now));
      if (hasSyncedPrefs(sanitized)) prefs = sanitized;
    }
  } else {
    throw new SyncPayloadError('Invalid format: tasks array missing.', 'invalid');
  }

  return {
    tasks: taskRows.map((row) => sanitizeTask(row, now)).filter((row): row is Task => row !== null),
    exportedAt,
    ...(tombstonesPrunedBefore !== undefined ? { tombstonesPrunedBefore } : {}),
    ...(prefs !== undefined ? { prefs } : {}),
  };
}

/** Read a response body, stopping once `maxBytes` is exceeded. */
export async function readResponseTextCapped(res: Response, maxBytes: number): Promise<string> {
  const declared = Number(res.headers.get('content-length') || 0);
  if (declared > maxBytes) {
    throw new SyncPayloadError(
      `Backup is too large (${formatByteSize(declared)}, max ${formatByteSize(maxBytes)}).`,
      'too_large'
    );
  }

  const body = res.body;
  if (!body || typeof body.getReader !== 'function') {
    const text = await res.text();
    if (exceedsMaxBytes(text, maxBytes)) {
      throw new SyncPayloadError(
        `Backup is too large (${formatByteSize(utf8ByteLength(text))}, max ${formatByteSize(maxBytes)}).`,
        'too_large'
      );
    }
    return text;
  }

  const reader = body.getReader();
  const decoder = new TextDecoder();
  let total = 0;
  let text = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      try {
        await reader.cancel();
      } catch {
        /* already consumed */
      }
      throw new SyncPayloadError(
        `Backup is too large (exceeds ${formatByteSize(maxBytes)} limit).`,
        'too_large'
      );
    }
    text += decoder.decode(value, { stream: true });
  }
  text += decoder.decode();
  return text;
}

function compactTaskForSync(task: Task): Task {
  if (task.deletedAt) {
    return {
      id: task.id,
      title: '',
      completionHistory: [],
      createdAt: task.createdAt,
      updatedAt: task.updatedAt,
      deletedAt: task.deletedAt,
    };
  }
  const compact: Task = {
    id: task.id,
    title: task.title,
    completionHistory: task.completionHistory ?? [],
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
  };
  if (task.notes) compact.notes = task.notes;
  if (task.dueAt) {
    const tIdx = task.dueAt.indexOf('T');
    compact.dueAt = tIdx === -1 ? task.dueAt : task.dueAt.slice(0, tIdx);
  }
  if (task.startDate) compact.startDate = task.startDate;
  if (typeof task.firstOpenDate === 'string') compact.firstOpenDate = task.firstOpenDate;
  else if (task.firstOpenDate === null) compact.firstOpenDate = null;
  if (typeof task.snoozedUntil === 'string') compact.snoozedUntil = task.snoozedUntil;
  else if (task.snoozedUntil === null) compact.snoozedUntil = null;
  if (typeof task.snoozedFrom === 'string') compact.snoozedFrom = task.snoozedFrom;
  else if (task.snoozedFrom === null) compact.snoozedFrom = null;
  if (task.priority && task.priority !== 'none') compact.priority = task.priority;
  if (task.pinned === true) compact.pinned = true;
  if (task.tags && task.tags.length > 0) compact.tags = task.tags;
  if (task.subtasks && task.subtasks.length > 0) compact.subtasks = task.subtasks;
  if (task.recurrence != null) compact.recurrence = task.recurrence;
  if (typeof task.someday === 'boolean' && !compact.dueAt && compact.recurrence == null) {
    compact.someday = task.someday;
  }
  if (task.completedAt != null) compact.completedAt = task.completedAt;
  if (task.removedCompletions && task.removedCompletions.length > 0) {
    compact.removedCompletions = task.removedCompletions;
  }
  if (task.skippedDates && task.skippedDates.length > 0) compact.skippedDates = task.skippedDates;
  if (task.removedSkippedDates && task.removedSkippedDates.length > 0) {
    compact.removedSkippedDates = task.removedSkippedDates;
  }
  if (task.skippedDateUpdatedAt && Object.keys(task.skippedDateUpdatedAt).length > 0) {
    compact.skippedDateUpdatedAt = task.skippedDateUpdatedAt;
  }
  if (task.rescheduledDates && Object.keys(task.rescheduledDates).length > 0) {
    compact.rescheduledDates = task.rescheduledDates;
  }
  if (task.rescheduledDatesUpdatedAt && Object.keys(task.rescheduledDatesUpdatedAt).length > 0) {
    compact.rescheduledDatesUpdatedAt = task.rescheduledDatesUpdatedAt;
  }
  if (task.scheduleHistory && task.scheduleHistory.length > 0) {
    compact.scheduleHistory = task.scheduleHistory;
  }
  if (
    typeof task.scheduleUpdatedAt === 'number' &&
    Number.isFinite(task.scheduleUpdatedAt) &&
    task.scheduleUpdatedAt > 0
  ) {
    compact.scheduleUpdatedAt = task.scheduleUpdatedAt;
  }
  if (task.sortOrder !== undefined) compact.sortOrder = task.sortOrder;
  if (task.sortOrderByDate && Object.keys(task.sortOrderByDate).length > 0) {
    compact.sortOrderByDate = task.sortOrderByDate;
  }
  if (task.sortOrderByDateUpdatedAt && Object.keys(task.sortOrderByDateUpdatedAt).length > 0) {
    compact.sortOrderByDateUpdatedAt = task.sortOrderByDateUpdatedAt;
  }
  return compact;
}

/** Strip redundant whitespace/default fields and tombstone payloads before uploading to Drive. */
export function compactSyncData(data: SyncData): SyncData {
  const cleanPrefs = data.prefs ? sanitizeSyncedPrefs(data.prefs) : undefined;
  return {
    version: data.version,
    exportedAt: data.exportedAt,
    ...(typeof data.tombstonesPrunedBefore === 'number' &&
    Number.isFinite(data.tombstonesPrunedBefore) &&
    data.tombstonesPrunedBefore > 0
      ? { tombstonesPrunedBefore: data.tombstonesPrunedBefore }
      : {}),
    tasks: data.tasks.map(compactTaskForSync),
    ...(cleanPrefs && hasSyncedPrefs(cleanPrefs) ? { prefs: cleanPrefs } : {}),
  };
}
