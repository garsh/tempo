import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { MAX_SYNC_BYTES, formatByteSize } from '../../sync/syncConstants';
import { triggerDebouncedSync } from '../../sync/autoSync';
import { ConfirmDialog } from '../ui/Sheet';
import {
  exportJsonBackup,
  importJsonBackup,
  previewJsonBackup,
  readFileText,
  type JsonImportPreview,
} from './dataTransfer';
import { ExportIcon, ImportIcon } from './settingsIcons';
import {
  BusyStatusBanner,
  Card,
  SETTINGS_NEUTRAL_BTN,
  type SettingsPageProps,
  type Status,
} from './settingsUi';
import { useBusyAction } from './useBusyAction';

function FileRow({
  icon,
  label,
  accept,
  disabled,
  onFile,
}: {
  icon: ReactNode;
  label: string;
  accept: string;
  disabled?: boolean;
  onFile: (file: File) => void;
}) {
  return (
    <label
      className={`${SETTINGS_NEUTRAL_BTN} focus-within:ring-2 focus-within:ring-accent ${
        disabled ? 'opacity-50 pointer-events-none' : ''
      }`}
    >
      <span className="w-5 h-5 shrink-0 flex items-center justify-center">{icon}</span>
      <span>{label}</span>
      <input
        type="file"
        accept={accept}
        disabled={disabled}
        className="sr-only"
        aria-label={label}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onFile(f);
          e.target.value = '';
        }}
      />
    </label>
  );
}

export function BackupPage({
  syncStatus,
  setStatus,
  onChildDialogChange,
}: SettingsPageProps & {
  setStatus: (s: Status) => void;
  onChildDialogChange?: (open: boolean) => void;
}) {
  const [pendingImport, setPendingImport] = useState<{
    fileName: string;
    fileSize: number;
    content: string;
    preview: JsonImportPreview;
  } | null>(null);
  const { busyLabel, setBusyLabel, run } = useBusyAction(setStatus);

  useEffect(() => {
    onChildDialogChange?.(pendingImport !== null);
    return () => onChildDialogChange?.(false);
  }, [pendingImport, onChildDialogChange]);

  const handleSelectBackupFile = async (f: File) => {
    if (busyLabel) return;
    if (f.size > MAX_SYNC_BYTES) {
      setStatus({
        type: 'error',
        message: `Import failed: Backup is too large (${formatByteSize(f.size)}, max ${formatByteSize(MAX_SYNC_BYTES)}).`,
      });
      return;
    }
    setStatus(null);
    setBusyLabel('Reading JSON backup…');
    try {
      await new Promise((r) => setTimeout(r, 16));
      const content = await readFileText(f);
      const preview = await previewJsonBackup(content);
      setPendingImport({ fileName: f.name, fileSize: f.size, content, preview });
    } catch (err: unknown) {
      setStatus({
        type: 'error',
        message: `Import failed: ${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      setBusyLabel(null);
    }
  };

  const handleConfirmImport = () => {
    const target = pendingImport;
    if (!target) return;
    setPendingImport(null);
    void run(
      'Restoring JSON backup…',
      async () => {
        const message = await importJsonBackup(target.content);
        triggerDebouncedSync();
        return message;
      },
      'Import failed',
    );
  };

  const importDialogMessage = useMemo(() => {
    if (!pendingImport) return null;
    const { fileName, fileSize, preview } = pendingImport;
    const exportedText = preview.exportedAt ? new Date(preview.exportedAt).toLocaleString() : null;
    return (
      <>
        <p>
          File: <strong className="text-ink">{fileName}</strong> ({formatByteSize(fileSize)}
          {exportedText ? `, exported ${exportedText}` : ''}).
        </p>
        <ul className="list-disc pl-4 space-y-1">
          <li>
            <strong>In backup:</strong> {preview.incomingActiveTasks.toLocaleString()} active task(s) (
            {preview.incomingOpenTasks.toLocaleString()} open, {preview.incomingCompletedTasks.toLocaleString()}{' '}
            completed
            {preview.incomingRecurringTasks > 0
              ? `, ${preview.incomingRecurringTasks.toLocaleString()} recurring`
              : ''}
            ).
          </li>
          <li>
            <strong>Merge impact:</strong> {preview.newTasksToAdd.toLocaleString()} new task(s) added,{' '}
            {preview.existingTasksToUpdate.toLocaleString()} existing task(s) updated, and{' '}
            {preview.existingLocalTasksKept.toLocaleString()} local task(s) not in this file kept.
          </li>
          {preview.incomingTombstonedTasks > 0 && (
            <li>
              <strong>Deleted markers in file:</strong> {preview.incomingTombstonedTasks.toLocaleString()} deleted task
              tombstone(s)
              {preview.skippedPrunedTombstones > 0
                ? ` (${preview.skippedPrunedTombstones.toLocaleString()} already pruned and skipped; any remaining may delete older matching local tasks)`
                : ' (may delete older matching local tasks)'}
              .
            </li>
          )}
          {(preview.incomingPrefsChanged ?? 0) > 0 && (
            <li>
              <strong>Preferences:</strong> {preview.incomingPrefsChanged} preference(s) will be updated.
            </li>
          )}
        </ul>
        <p>
          Tempo merges backups using newest-edit-wins and combines completion history rather than wiping unrelated
          tasks.
          {syncStatus.account
            ? ` Merged changes will also sync to Google Drive (${syncStatus.account.email}) on the next sync.`
            : ''}
        </p>
      </>
    );
  }, [pendingImport, syncStatus.account]);

  return (
    <>
      <BusyStatusBanner busyLabel={busyLabel} />
      <Card className="p-4 space-y-3">
        <p className="text-[18px] desktop:text-[15px] leading-relaxed text-secondary">
          Exports your active tasks and preferences. Restoring a JSON backup merges with your current tasks and preferences after confirmation.
        </p>
        <div className="space-y-2.5">
          <button
            type="button"
            onClick={() => void run('Exporting JSON backup…', exportJsonBackup, 'Export failed')}
            className={SETTINGS_NEUTRAL_BTN}
          >
            <span className="w-5 h-5 shrink-0 flex items-center justify-center">
              <ExportIcon />
            </span>
            <span>Export JSON backup</span>
          </button>
          <FileRow
            icon={<ImportIcon />}
            label="Restore JSON backup"
            accept=".json,application/json"
            disabled={!!busyLabel}
            onFile={(f) => void handleSelectBackupFile(f)}
          />
        </div>
      </Card>
      <ConfirmDialog
        open={pendingImport !== null}
        title="Restore JSON backup?"
        message={importDialogMessage}
        confirmLabel="Restore Backup"
        tone="primary"
        onCancel={() => setPendingImport(null)}
        onConfirm={handleConfirmImport}
      />
    </>
  );
}
