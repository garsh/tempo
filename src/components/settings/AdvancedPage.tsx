import { useEffect, useMemo, useState } from 'react';
import { Copy, Sparkles, Trash2 } from 'lucide-react';
import {
  type ClearAllDataPreview,
  clearAllData,
  clearSampleTasks,
  getClearAllDataPreview,
  loadSampleTasks,
} from '../../db/maintenance';
import { isSampleId } from '../../db/sampleData';
import { db } from '../../db/schema';
import { BUILD_ID, buildDiagnosticsSummary } from '../../domain/diagnostics';
import { deleteDriveBackupAndSignOut, triggerDebouncedSync } from '../../sync/autoSync';
import { getStoredClientId } from '../../sync/googleAuth';
import { ConfirmDialog } from '../ui/Sheet';
import {
  BusyStatusBanner,
  Card,
  SectionLabel,
  SETTINGS_DANGER_BTN,
  SETTINGS_MUTED_BTN,
  SETTINGS_NEUTRAL_BTN,
  type SettingsPageProps,
  type Status,
} from './settingsUi';
import { useBusyAction } from './useBusyAction';

export function AdvancedPage({
  tasks,
  syncStatus,
  onSyncStatusChange,
  diagnosticsContext,
  setStatus,
  onChildDialogChange,
}: SettingsPageProps & {
  setStatus: (s: Status) => void;
  onChildDialogChange?: (open: boolean) => void;
}) {
  const [clearPreview, setClearPreview] = useState<ClearAllDataPreview | null>(null);
  const [confirmDeleteDrive, setConfirmDeleteDrive] = useState(false);
  const { busyLabel, setBusyLabel, run } = useBusyAction(setStatus);
  const anyDialogOpen = clearPreview !== null || confirmDeleteDrive;

  useEffect(() => {
    onChildDialogChange?.(anyDialogOpen);
    return () => onChildDialogChange?.(false);
  }, [anyDialogOpen, onChildDialogChange]);

  const diag = buildDiagnosticsSummary(tasks, diagnosticsContext);
  const hasSampleTasks = useMemo(() => tasks.some((t) => isSampleId(t.id) && !t.deletedAt), [tasks]);

  const handleCopyDiagnostics = async () => {
    const idbTasks = await db.tasks.toArray().catch(() => []);
    const reportTasks = idbTasks.length > 0 && tasks.length === 0 ? idbTasks : tasks;
    const report = buildDiagnosticsSummary(reportTasks, {
      ...diagnosticsContext,
      origin: typeof window !== 'undefined' ? window.location.origin : '',
      liveQueryTaskCount: tasks.length,
      idbTaskCount: idbTasks.length,
      sync: {
        hasClientId: Boolean(getStoredClientId()),
        lastSyncedAt: syncStatus.lastSyncedAt,
        lastError: syncStatus.lastError,
      },
    });
    const json = JSON.stringify(report, null, 2);
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(json);
        setStatus({ type: 'success', message: 'Copied diagnostics JSON to clipboard.' });
        return;
      }
    } catch {
      /* fallback below when clipboard permission is unavailable */
    }
    setStatus({
      type: 'error',
      message: `Clipboard unavailable. Build ${report.buildId}: ${report.counts.datedOneTimeTasks} dated, ${report.counts.undatedOneTimeTasks} soon, ${report.counts.somedayTasks} someday, ${report.counts.fixedRecurringTasks} fixed, ${report.counts.approximateTasks} approximate, ${report.counts.annualWindowTasks} time-of-year, ${report.counts.completedTasks} completed, ${report.counts.tombstonedTasks} tombstones.`,
    });
  };

  const handleOpenClear = async () => {
    if (busyLabel) return;
    setStatus(null);
    setBusyLabel('Scanning current data…');
    try {
      const preview = await getClearAllDataPreview();
      setClearPreview(preview);
    } catch (err: unknown) {
      setStatus({
        type: 'error',
        message: `Could not inspect current data: ${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      setBusyLabel(null);
    }
  };

  const handleConfirmClear = () => {
    setClearPreview(null);
    void run(
      'Clearing current data…',
      async () => {
        const n = await clearAllData();
        onSyncStatusChange();
        return n > 0 ? `Cleared ${n} task${n === 1 ? '' : 's'}.` : 'Cleared all current data.';
      },
      'Clear failed',
    );
  };

  const handleOpenDeleteDrive = () => {
    if (busyLabel) return;
    if (!syncStatus.account) {
      setStatus({
        type: 'error',
        message: 'Sign in to Google Drive on the Account screen first to delete your Drive backup.',
      });
      return;
    }
    setStatus(null);
    setConfirmDeleteDrive(true);
  };

  const handleConfirmDeleteDrive = () => {
    setConfirmDeleteDrive(false);
    void run(
      'Deleting Google Drive backup…',
      async () => {
        const r = await deleteDriveBackupAndSignOut();
        onSyncStatusChange();
        return r.deletedFiles > 0
          ? 'Deleted Google Drive backup and signed out on this device. Local tasks were kept.'
          : 'No Google Drive backup file was found. Signed out on this device; local tasks were kept.';
      },
      'Delete Drive backup failed',
    );
  };

  const clearDialogMessage = useMemo(() => {
    if (!clearPreview) return null;
    return (
      <>
        <p>This will permanently remove the following active tasks from this device:</p>
        <ul className="list-disc pl-4 space-y-1">
          <li>
            <strong>{clearPreview.activeTasks.toLocaleString()}</strong> active task(s) (
            {clearPreview.openTasks.toLocaleString()} open, {clearPreview.completedTasks.toLocaleString()} completed)
          </li>
        </ul>
        <p>
          <strong>What happens locally:</strong> All tasks and hidden deletion records are permanently removed from
          this device without creating deletion markers. Export a JSON backup first if you are not backed up to
          Google Drive and might need this data back.
        </p>
        <p>
          <strong>Google Drive sync:</strong>{' '}
          {syncStatus.account
            ? `You are signed in as ${syncStatus.account.email}. Your Google Drive backup and other signed-in devices will not be changed, and your backed-up tasks will be downloaded back onto this device on the next automatic or manual sync. Sign out first if you want this device to stay empty.`
            : 'Google Drive sync is currently signed out, so this permanently clears all tasks on this device only. If you sign in to Google Drive later, your backed-up tasks will download without being deleted.'}
        </p>
      </>
    );
  }, [clearPreview, syncStatus.account]);

  const deleteDriveDialogMessage = useMemo(() => {
    if (!confirmDeleteDrive || !syncStatus.account) return null;
    return (
      <>
        <p>
          This will permanently delete Tempo&apos;s backup file from Google Drive (
          <strong className="text-ink">{syncStatus.account.email}</strong>) and sign out on this device.
        </p>
        <p>
          <strong>This device:</strong> Your local tasks will stay on this device, and syncing will stop here. (You
          can also run <strong>Clear all current data</strong> afterwards if you want to erase this device too.)
        </p>
        <p>
          <strong>Other signed-in devices:</strong> Sign out on all other devices first. Any device that stays
          signed in will recreate the backup and re-upload its tasks to Google Drive the next time it syncs.
        </p>
      </>
    );
  }, [confirmDeleteDrive, syncStatus.account]);

  return (
    <>
      <BusyStatusBanner busyLabel={busyLabel} />
      <SectionLabel>Software Version</SectionLabel>
      <Card>
        <div className="px-4 py-3 text-[18px] desktop:text-[15px] font-mono text-ink">Build {BUILD_ID}</div>
      </Card>
      <SectionLabel>Task Counts</SectionLabel>
      <Card>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 px-4 py-3 text-[18px] desktop:text-[15px]">
          <div className="flex items-center justify-between gap-2">
            <dt className="text-secondary">Dated</dt>
            <dd className="font-medium text-ink tabular-nums">{diag.counts.datedOneTimeTasks}</dd>
          </div>
          <div className="flex items-center justify-between gap-2">
            <dt className="text-secondary">Fixed interval</dt>
            <dd className="font-medium text-ink tabular-nums">{diag.counts.fixedRecurringTasks}</dd>
          </div>
          <div className="flex items-center justify-between gap-2">
            <dt className="text-secondary">Soon</dt>
            <dd className="font-medium text-ink tabular-nums">{diag.counts.undatedOneTimeTasks}</dd>
          </div>
          <div className="flex items-center justify-between gap-2">
            <dt className="text-secondary">Someday</dt>
            <dd className="font-medium text-ink tabular-nums">{diag.counts.somedayTasks}</dd>
          </div>
          <div className="flex items-center justify-between gap-2">
            <dt className="text-secondary">Approximate</dt>
            <dd className="font-medium text-ink tabular-nums">{diag.counts.approximateTasks}</dd>
          </div>
          <div className="flex items-center justify-between gap-2">
            <dt className="text-secondary">Completed</dt>
            <dd className="font-medium text-ink tabular-nums">{diag.counts.completedTasks}</dd>
          </div>
          <div className="flex items-center justify-between gap-2">
            <dt className="text-secondary">Time of year</dt>
            <dd className="font-medium text-ink tabular-nums">{diag.counts.annualWindowTasks}</dd>
          </div>
          <div className="flex items-center justify-between gap-2">
            <dt className="text-secondary">Tombstones</dt>
            <dd className="font-medium text-ink tabular-nums">{diag.counts.tombstonedTasks}</dd>
          </div>
        </dl>
      </Card>
      <SectionLabel>Diagnostic Report</SectionLabel>
      <Card className="p-4 space-y-3">
        <p className="text-[18px] desktop:text-[15px] leading-relaxed text-secondary">
          Copies a JSON troubleshooting summary to your clipboard with the app version, task counts, sync status,
          and recent app events. Recent events may include short task title snippets, but no OAuth tokens or Google
          account email.
        </p>
        <button
          type="button"
          onClick={() => !busyLabel && void handleCopyDiagnostics()}
          className={SETTINGS_NEUTRAL_BTN}
        >
          <Copy className="w-[18px] h-[18px] text-secondary shrink-0" strokeWidth={1.8} />
          <span>Copy Diagnostics Report</span>
        </button>
      </Card>
      <SectionLabel>Data</SectionLabel>
      <Card className="divide-y divide-line">
        <div className="p-4 space-y-3">
          <p className="text-[18px] desktop:text-[15px] leading-relaxed text-secondary">
            <strong className="font-medium text-ink">Clear all current data</strong> permanently removes all
            tasks and deleted-task records from this device without creating deletion markers. It does not change
            your Google Drive backup or other signed-in devices. If you are signed in to Google Drive, your
            backed-up tasks will be downloaded back onto this device on the next sync. Sign out first if you want
            this device to stay empty.
          </p>
          <button
            type="button"
            onClick={() => void handleOpenClear()}
            className={SETTINGS_DANGER_BTN}
          >
            <Trash2 className="w-[18px] h-[18px] shrink-0" strokeWidth={1.8} />
            <span>Clear all current data</span>
          </button>
        </div>
        <div className="p-4 space-y-3">
          <p className="text-[18px] desktop:text-[15px] leading-relaxed text-secondary">
            <strong className="font-medium text-ink">Delete Google Drive backup</strong> permanently deletes
            Tempo&apos;s backup file from your Google Drive and signs you out on this device, while keeping your
            local tasks here. Sign out on all other signed-in devices first; otherwise, another signed-in device
            will re-upload its tasks to Google Drive the next time it syncs.
          </p>
          <button
            type="button"
            onClick={() => handleOpenDeleteDrive()}
            className={syncStatus.account ? SETTINGS_DANGER_BTN : SETTINGS_MUTED_BTN}
          >
            <Trash2 className="w-[18px] h-[18px] shrink-0" strokeWidth={1.8} />
            <span>Delete Google Drive backup</span>
          </button>
        </div>
      </Card>
      <SectionLabel>Sample Tasks</SectionLabel>
      <Card>
        <div data-tempo-sample-tasks="1" className="p-4 space-y-3">
          <p className="text-[18px] desktop:text-[15px] leading-relaxed text-secondary">
            Sample tasks help you explore the app. Clearing sample tasks removes only the sample tasks, even if they were edited. Any tasks you added will remain.
          </p>
          <div className="space-y-2.5">
            <button
              type="button"
              onClick={() =>
                !busyLabel &&
                void run(
                  'Loading sample tasks…',
                  async () => {
                    const n = await loadSampleTasks();
                    if (n > 0) triggerDebouncedSync();
                    return `Loaded ${n} sample tasks.`;
                  },
                  'Load failed',
                )
              }
              className={SETTINGS_NEUTRAL_BTN}
            >
              <Sparkles className="w-5 h-5 text-accent shrink-0" />
              <span>Load sample tasks</span>
            </button>
            <button
              type="button"
              onClick={() =>
                !busyLabel &&
                void run(
                  'Clearing sample tasks…',
                  async () => {
                    const n = await clearSampleTasks();
                    if (n > 0) triggerDebouncedSync();
                    return n ? `Removed ${n} sample tasks.` : 'No sample tasks to remove.';
                  },
                  'Clear failed',
                )
              }
              className={hasSampleTasks ? SETTINGS_DANGER_BTN : SETTINGS_MUTED_BTN}
            >
              <Trash2 className="w-5 h-5 shrink-0" />
              <span>Clear sample tasks</span>
            </button>
          </div>
        </div>
      </Card>
      <ConfirmDialog
        open={clearPreview !== null}
        title="Clear all current data?"
        message={clearDialogMessage}
        confirmLabel="Clear all data"
        tone="danger"
        onCancel={() => setClearPreview(null)}
        onConfirm={handleConfirmClear}
      />
      <ConfirmDialog
        open={confirmDeleteDrive}
        title="Delete Google Drive backup?"
        message={deleteDriveDialogMessage}
        confirmLabel="Delete Drive backup"
        tone="danger"
        onCancel={() => setConfirmDeleteDrive(false)}
        onConfirm={handleConfirmDeleteDrive}
      />
    </>
  );
}
