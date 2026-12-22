const DRIVE_FILE_ID_RE = /^[A-Za-z0-9_-]+$/;

export function isSafeDriveFileId(id: string): boolean {
  return DRIVE_FILE_ID_RE.test(id);
}

/**
 * Keep using the remembered file when it is still in the list.
 * Otherwise use the newest safe id. This steady-state choice never deletes extras.
 * `idsNewestFirst` must already be ordered by modifiedTime descending.
 */
export function selectBackupFileId(remembered: string | null, idsNewestFirst: string[]): string | null {
  const safe = idsNewestFirst.filter(isSafeDriveFileId);
  if (remembered && isSafeDriveFileId(remembered) && safe.includes(remembered)) return remembered;
  return safe[0] ?? null;
}

export interface BackupFileListing {
  id?: string;
  modifiedTime?: string;
  createdTime?: string;
}

interface CreatedBackupPlan {
  keepId: string;
  deleteIds: string[];
}

/**
 * Two devices that both see an empty app folder can each create a file before either
 * search sees the other. Files created within this window of each other are that race.
 * Older files are established backups and are not deleted from this path.
 */
const BACKUP_CREATE_RACE_WINDOW_MS = 2 * 60 * 1000;

function parseDriveTime(value: string | undefined): number | null {
  if (!value) return null;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : ms;
}

function safeBackupFiles(
  files: ReadonlyArray<BackupFileListing>
): Array<BackupFileListing & { id: string }> {
  return files.filter(
    (file): file is BackupFileListing & { id: string } =>
      typeof file.id === 'string' && isSafeDriveFileId(file.id)
  );
}

/**
 * Earliest createdTime wins so the first file in the race is the one both devices keep.
 * Equal timestamps tie-break by id. modifiedTime is ignored because an upload changes it.
 * Missing createdTime sorts last.
 */
export function chooseCreatedBackupWinner(files: ReadonlyArray<BackupFileListing>): string | null {
  const safe = safeBackupFiles(files);
  if (safe.length === 0) return null;
  const ranked = [...safe].sort((a, b) => {
    const created = compareDriveTimeAsc(a.createdTime, b.createdTime);
    if (created !== 0) return created;
    if (a.id === b.id) return 0;
    return a.id < b.id ? -1 : 1;
  });
  return ranked[0].id;
}

function compareDriveTimeAsc(a: string | undefined, b: string | undefined): number {
  const aMs = parseDriveTime(a);
  const bMs = parseDriveTime(b);
  if (aMs === bMs) return 0;
  if (aMs == null) return 1;
  if (bMs == null) return -1;
  return aMs < bMs ? -1 : 1;
}

/**
 * Decide which file to sync after this device created one because the folder looked empty.
 * Same-race duplicates are removed. A file created earlier than the race window is kept,
 * and only the file this device just created is removed in that case.
 */
export function planCreatedBackupReconcile(
  createdId: string,
  files: ReadonlyArray<BackupFileListing>,
  raceWindowMs = BACKUP_CREATE_RACE_WINDOW_MS
): CreatedBackupPlan {
  const safe = safeBackupFiles(files);
  const ours = safe.find((file) => file.id === createdId);

  if (!ours) {
    if (safe.length === 0) return { keepId: createdId, deleteIds: [] };
    if (safe.length === 1) return { keepId: safe[0].id, deleteIds: [] };
    const keepId = selectBackupFileId(null, orderBackupFileIdsNewestFirst(safe)) ?? safe[0].id;
    return { keepId, deleteIds: [] };
  }

  if (safe.length === 1) return { keepId: ours.id, deleteIds: [] };

  const ourTime = parseDriveTime(ours.createdTime);
  const peers = safe.filter((file) => file.id !== createdId);
  const datedPeers = peers.flatMap((file) => {
    const created = parseDriveTime(file.createdTime);
    return created == null ? [] : [{ file, created }];
  });

  if (ourTime == null) {
    const keepId = selectBackupFileId(null, orderBackupFileIdsNewestFirst(peers)) ?? peers[0].id;
    return { keepId, deleteIds: [createdId] };
  }

  const preexisting = datedPeers.filter((peer) => ourTime - peer.created >= raceWindowMs);
  if (preexisting.length > 0) {
    const keepId =
      selectBackupFileId(
        null,
        orderBackupFileIdsNewestFirst(preexisting.map((peer) => peer.file))
      ) ?? preexisting[0].file.id;
    return { keepId, deleteIds: [createdId] };
  }

  const racePeers = datedPeers.filter((peer) => ourTime - peer.created < raceWindowMs);
  if (racePeers.length === 0) {
    const keepId = selectBackupFileId(null, orderBackupFileIdsNewestFirst(peers)) ?? peers[0].id;
    return { keepId, deleteIds: [createdId] };
  }

  const cluster = [ours, ...racePeers.map((peer) => peer.file)];
  const keepId = chooseCreatedBackupWinner(cluster) ?? createdId;
  const deleteIds = cluster.map((file) => file.id).filter((id) => id !== keepId);
  return { keepId, deleteIds };
}

/**
 * Order Drive file metadata objects newest-first by `modifiedTime` descending.
 * Entries without a valid timestamp are sorted after dated ones, preserving order on ties.
 */
export function orderBackupFileIdsNewestFirst(
  files: ReadonlyArray<{ id?: string; modifiedTime?: string }>
): string[] {
  const parseModifiedMs = (value: string | undefined): number => {
    if (!value) return -Infinity;
    const ms = Date.parse(value);
    return Number.isNaN(ms) ? -Infinity : ms;
  };
  return [...files]
    .sort((a, b) => {
      const aTime = parseModifiedMs(a.modifiedTime);
      const bTime = parseModifiedMs(b.modifiedTime);
      if (aTime === bTime) return 0;
      return bTime > aTime ? 1 : -1;
    })
    .map((file) => file.id ?? '');
}

export function driveFileResourcePath(fileId: string): string {
  if (!isSafeDriveFileId(fileId)) throw new Error('Invalid Drive file id');
  return `/files/${encodeURIComponent(fileId)}`;
}

