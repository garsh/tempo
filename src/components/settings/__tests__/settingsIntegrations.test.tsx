// @vitest-environment happy-dom
import { mockDbState as dbMocks } from '../../__tests__/mockAppDb';
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Task } from '../../../types/task';


const dataTransferMocks = vi.hoisted(() => ({
  exportJsonBackup: vi.fn(async () => 'Exported 8 tasks.'),
  importJsonBackup: vi.fn(async () => 'Imported 2 tasks!'),
  previewJsonBackup: vi.fn(async () => ({
    exportedAt: 1_700_000_000_000,
    incomingActiveTasks: 2,
    incomingOpenTasks: 1,
    incomingCompletedTasks: 1,
    incomingRecurringTasks: 1,
    incomingTombstonedTasks: 3,
    skippedPrunedTombstones: 1,
    newTasksToAdd: 1,
    existingTasksToUpdate: 1,
    existingLocalTasksKept: 4,
  })),
  readFileText: vi.fn(async () => '{"version":4,"tasks":[]}'),
}));

vi.mock('../dataTransfer', () => dataTransferMocks);

const autoSyncMocks = vi.hoisted(() => ({
  deleteDriveBackupAndSignOut: vi.fn(async () => ({ deletedFiles: 1 })),
  runDriveSync: vi.fn(async (): Promise<DriveSyncResult | null> => null),
  triggerDebouncedSync: vi.fn(),
}));

vi.mock('../../../sync/autoSync', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../sync/autoSync')>();
  return {
    ...actual,
    deleteDriveBackupAndSignOut: autoSyncMocks.deleteDriveBackupAndSignOut,
    runDriveSync: autoSyncMocks.runDriveSync,
    triggerDebouncedSync: autoSyncMocks.triggerDebouncedSync,
  };
});

import * as googleAuth from '../../../sync/googleAuth';
import { DriveBackupMissingError, type DriveSyncResult } from '../../../sync/driveApi';
import { SettingsPage } from '../SettingsPage';

function mount(ui: ReactElement) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  act(() => {
    root.render(ui);
  });
  return {
    container,
    unmount() {
      act(() => root.unmount());
      container.remove();
    },
  };
}

async function flushUi() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 30));
  });
}

function renderDataPage(accountEmail?: string, initialPage: 'backup' | 'advanced' = 'backup') {
  return mount(
    <SettingsPage
      isOpen={true}
      initialPage={initialPage}
      onClose={vi.fn()}
      tasks={[] as Task[]}
      syncStatus={{
        phase: 'idle',
        lastSyncedAt: accountEmail ? 1_700_000_000_000 : null,
        lastError: null,
        account: accountEmail ? { email: accountEmail } : null,
      }}
      onSyncStatusChange={vi.fn()}
    />
  );
}

describe('SettingsPage Backup & Diagnostics', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    dbMocks.clearAllData.mockResolvedValue(4);
    dbMocks.loadSampleTasks.mockResolvedValue(5);
    dbMocks.clearSampleTasks.mockResolvedValue(5);
    dbMocks.getClearAllDataPreview.mockResolvedValue({
      openTasks: 3,
      completedTasks: 5,
      activeTasks: 8,
    });
  });

  afterEach(() => {
    localStorage.clear();
    document.body.replaceChildren();
  });

  it('keeps JSON Backup on its own page, and places Clear and Sample tasks on Diagnostics', async () => {
    const backupView = renderDataPage();
    const backupText = backupView.container.textContent ?? '';

    expect(backupText).not.toMatch(/\bCSV\b/);
    expect(backupText).not.toContain('Copy Diagnostics Report');
    expect(backupText).not.toContain('Clear all current data');
    expect(backupText).not.toContain('Load sample tasks');

    expect(backupText).not.toContain('JSON Backup');

    const exportBtn = Array.from(backupView.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Export JSON backup')
    )!;
    const jsonCard = exportBtn.parentElement!.parentElement!;

    expect(jsonCard.firstElementChild?.tagName).toBe('P');
    const jsonNoteText =
      'Exports your active tasks and preferences. Restoring a JSON backup merges with your current tasks and preferences after confirmation.';
    expect(jsonCard.firstElementChild?.textContent).toContain(jsonNoteText);
    expect(jsonCard.firstElementChild?.textContent).not.toMatch(/lists|folders|tombstone/i);
    const jsonCardText = jsonCard.textContent ?? '';
    expect(jsonCardText.indexOf(jsonNoteText)).toBeLessThan(jsonCardText.indexOf('Export JSON backup'));
    expect(jsonCard.textContent).toContain('Export JSON backup');
    expect(jsonCard.textContent).toContain('Restore JSON backup');
    expect(jsonCard.textContent).not.toContain('Clear all current data');
    expect(jsonCard.textContent).not.toContain('Load sample tasks');
    expect(jsonCard.nextElementSibling).toBeNull();
    backupView.unmount();

    const view = renderDataPage(undefined, 'advanced');
    const diagText = view.container.textContent ?? '';
    expect(diagText).not.toContain('Export JSON backup');
    expect(diagText).not.toContain('Restore JSON backup');
    expect(diagText).not.toContain('Background sync');
    expect(diagText).not.toContain('Clean Up Storage');
    expect(diagText).not.toContain('Repair & Deduplicate Tasks');
    expect(diagText).not.toContain('duplicate open');

    const versionHeading = Array.from(view.container.querySelectorAll('div')).find(
      (el) => el.textContent?.trim() === 'Software Version'
    );
    expect(versionHeading).toBeTruthy();
    expect(versionHeading!.className).toContain('px-4');
    expect(versionHeading!.className).toContain('text-[17px] desktop:text-[15px]');
    expect(versionHeading!.className).not.toContain('px-8');
    const versionCard = versionHeading!.nextElementSibling!;
    expect(versionCard.textContent).toContain('Build ');
    expect(versionCard.textContent).not.toContain('open');

    const countsHeading = versionCard.nextElementSibling!;
    expect(countsHeading.textContent?.trim()).toBe('Task Counts');
    const countsCard = countsHeading.nextElementSibling!;
    expect(countsCard.textContent).toContain('Dated');
    expect(countsCard.textContent).toContain('Soon');
    expect(countsCard.textContent).toContain('Someday');
    expect(countsCard.textContent).toContain('Completed');
    expect(countsCard.textContent).toContain('Tombstones');
    expect(countsCard.textContent).toContain('Fixed interval');
    expect(countsCard.textContent).toContain('Approximate');
    expect(countsCard.textContent).toContain('Time of year');
    expect(countsCard.textContent).not.toContain('One-time & other');
    expect(countsCard.textContent).not.toContain('Recurring');
    expect(countsCard.textContent).not.toContain('Build ');
    expect(countsCard.textContent).not.toContain('duplicate open');
    expect(countsCard.querySelector('dl')?.className).toContain('text-[18px] desktop:text-[15px]');

    const reportHeading = countsCard.nextElementSibling!;
    expect(reportHeading.textContent?.trim()).toBe('Diagnostic Report');
    const reportCard = reportHeading.nextElementSibling!;
    expect(reportCard.firstElementChild?.tagName).toBe('P');
    expect(reportCard.firstElementChild?.className).toContain('text-[18px] desktop:text-[15px]');
    expect(reportCard.firstElementChild?.textContent).toContain('JSON troubleshooting summary');
    expect(reportCard.lastElementChild?.tagName).toBe('BUTTON');
    expect(reportCard.lastElementChild?.textContent).toContain('Copy Diagnostics Report');

    const dataHeading = reportCard.nextElementSibling!;
    expect(dataHeading.textContent?.trim()).toBe('Data');
    const dataCard = dataHeading.nextElementSibling!;
    expect(dataCard.textContent).not.toContain('Clean Up Storage');
    const dataGroups = Array.from(dataCard.children);
    expect(dataGroups).toHaveLength(2);

    const [clearGroup, driveGroup] = dataGroups;
    expect(clearGroup.firstElementChild?.tagName).toBe('P');
    expect(clearGroup.lastElementChild?.tagName).toBe('BUTTON');
    expect(clearGroup.firstElementChild?.textContent).toContain('Clear all current data');
    expect(clearGroup.firstElementChild?.textContent).toContain('downloaded back onto this device on the next sync');
    expect(clearGroup.lastElementChild?.textContent).toContain('Clear all current data');

    expect(driveGroup.firstElementChild?.tagName).toBe('P');
    expect(driveGroup.lastElementChild?.tagName).toBe('BUTTON');
    expect(driveGroup.firstElementChild?.textContent).toContain('Delete Google Drive backup');
    expect(driveGroup.firstElementChild?.textContent).toContain('Sign out on all other signed-in devices first');
    expect(driveGroup.lastElementChild?.textContent).toContain('Delete Google Drive backup');

    const deleteDriveBtnSignedOut = Array.from(dataCard.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Delete Google Drive backup')
    )!;
    await act(async () => {
      deleteDriveBtnSignedOut.click();
    });
    expect(view.container.querySelector('[role="alertdialog"]')).toBeNull();
    expect(view.container.querySelector('[role="status"]')?.textContent).toContain(
      'Sign in to Google Drive on the Account screen first'
    );

    const sampleHeading = dataCard.nextElementSibling!;
    expect(sampleHeading.textContent?.trim()).toBe('Sample Tasks');
    const sampleCard = sampleHeading.nextElementSibling!;
    expect(sampleCard.textContent).toContain('Load sample tasks');
    expect(sampleCard.textContent).toContain('Clear sample tasks');
    const sampleNoteText =
      'Sample tasks help you explore the app. Clearing sample tasks removes only the sample tasks, even if they were edited. Any tasks you added will remain.';
    expect(sampleCard.querySelector('p')?.textContent).toContain(sampleNoteText);
    const sampleCardText = sampleCard.textContent ?? '';
    expect(sampleCardText.indexOf(sampleNoteText)).toBeGreaterThanOrEqual(0);
    expect(sampleCardText.indexOf(sampleNoteText)).toBeLessThan(sampleCardText.indexOf('Load sample tasks'));
    expect(sampleCard.nextElementSibling).toBeNull();

    const loadSampleBtn = Array.from(sampleCard.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Load sample tasks')
    )!;
    await act(async () => {
      loadSampleBtn.click();
    });
    await flushUi();
    expect(dbMocks.loadSampleTasks).toHaveBeenCalledTimes(1);
    expect(autoSyncMocks.triggerDebouncedSync).toHaveBeenCalledTimes(1);

    const clearSampleBtn = Array.from(sampleCard.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Clear sample tasks')
    )!;
    await act(async () => {
      clearSampleBtn.click();
    });
    await flushUi();
    expect(dbMocks.clearSampleTasks).toHaveBeenCalledTimes(1);
    expect(autoSyncMocks.triggerDebouncedSync).toHaveBeenCalledTimes(2);

    view.unmount();
  });

  it('does not schedule Drive sync when clearing sample tasks removes zero tasks', async () => {
    dbMocks.clearSampleTasks.mockResolvedValueOnce(0);
    const view = renderDataPage('donna@example.com', 'advanced');
    const clearSampleBtn = Array.from(view.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Clear sample tasks')
    )!;
    await act(async () => {
      clearSampleBtn.click();
    });
    await flushUi();

    expect(dbMocks.clearSampleTasks).toHaveBeenCalledTimes(1);
    expect(autoSyncMocks.triggerDebouncedSync).not.toHaveBeenCalled();

    view.unmount();
  });

  it('shows a detailed confirmation popup before restoring a JSON backup and respects Cancel vs Confirm', async () => {
    const view = renderDataPage('donna@example.com');
    const fileInput = view.container.querySelector<HTMLInputElement>('input[aria-label="Restore JSON backup"]')!;
    expect(fileInput).toBeTruthy();

    const selectFile = async () => {
      const file = new File(['{"version":4,"tasks":[]}'], 'tempo-backup.json', { type: 'application/json' });
      Object.defineProperty(fileInput, 'files', { configurable: true, value: [file] });
      await act(async () => {
        fileInput.dispatchEvent(new Event('change', { bubbles: true }));
      });
      await flushUi();
    };

    await selectFile();

    const dialog = view.container.querySelector('[role="alertdialog"]');
    expect(dialog).toBeTruthy();
    expect(dialog!.getAttribute('aria-label')).toBe('Restore JSON backup?');
    expect(dialog!.textContent).toContain('tempo-backup.json');
    expect(dialog!.textContent).toContain('2 active task(s)');
    expect(dialog!.textContent).toContain('1 open, 1 completed, 1 recurring');
    expect(dialog!.textContent).not.toMatch(/list\(s\)|folder\(s\)/);
    expect(dialog!.textContent).toContain('1 new task(s) added, 1 existing task(s) updated, and 4 local task(s)');
    expect(dialog!.textContent).toContain('3 deleted task tombstone(s)');
    expect(dialog!.textContent).toContain('donna@example.com');
    expect(dataTransferMocks.importJsonBackup).not.toHaveBeenCalled();

    const cancelBtn = Array.from(dialog!.querySelectorAll('button')).find((b) => b.textContent === 'Cancel')!;
    await act(async () => {
      cancelBtn.click();
    });
    expect(view.container.querySelector('[role="alertdialog"]')).toBeNull();
    expect(dataTransferMocks.importJsonBackup).not.toHaveBeenCalled();

    // Re-select and confirm
    await selectFile();
    const dialog2 = view.container.querySelector('[role="alertdialog"]')!;
    const confirmBtn = Array.from(dialog2.querySelectorAll('button')).find(
      (b) => b.textContent === 'Restore Backup'
    )!;
    await act(async () => {
      confirmBtn.click();
    });
    await flushUi();

    expect(dataTransferMocks.importJsonBackup).toHaveBeenCalledTimes(1);
    expect(autoSyncMocks.triggerDebouncedSync).toHaveBeenCalledTimes(1);
    expect(view.container.querySelector('[role="status"]')?.textContent).toContain('Imported 2 tasks');

    view.unmount();
  });

  it('shows a detailed confirmation popup for Clear all current data', async () => {
    const view = renderDataPage('donna@example.com', 'advanced');

    // Clear all current data popup
    const clearBtn = Array.from(view.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Clear all current data')
    )!;
    await act(async () => {
      clearBtn.click();
    });
    await flushUi();

    const clearDialog = view.container.querySelector('[role="alertdialog"]');
    expect(clearDialog?.getAttribute('aria-label')).toBe('Clear all current data?');
    expect(clearDialog?.textContent).toContain('8 active task(s) (3 open, 5 completed)');
    expect(clearDialog?.textContent).not.toContain('list(s)');
    expect(clearDialog?.textContent).not.toContain('folder(s)');
    expect(clearDialog?.textContent).not.toContain('Inbox');
    expect(clearDialog?.textContent).toContain('donna@example.com');
    expect(clearDialog?.textContent).toContain('without creating deletion markers');
    expect(clearDialog?.textContent).toContain('will not be changed');
    expect(clearDialog?.textContent).toContain('downloaded back onto this device on the next automatic or manual sync');
    expect(dbMocks.clearAllData).not.toHaveBeenCalled();

    const confirmClearBtn = Array.from(clearDialog!.querySelectorAll('button')).find(
      (b) => b.textContent === 'Clear all data'
    )!;
    await act(async () => {
      confirmClearBtn.click();
    });
    await flushUi();
    expect(dbMocks.clearAllData).toHaveBeenCalledTimes(1);

    // Delete Google Drive backup popup when signed in
    const deleteDriveBtn = Array.from(view.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Delete Google Drive backup')
    )!;
    await act(async () => {
      deleteDriveBtn.click();
    });
    await flushUi();

    const deleteDriveDialog = view.container.querySelector('[role="alertdialog"]');
    expect(deleteDriveDialog?.getAttribute('aria-label')).toBe('Delete Google Drive backup?');
    expect(deleteDriveDialog?.textContent).toContain('donna@example.com');
    expect(deleteDriveDialog?.textContent).toContain('local tasks will stay on this device');
    expect(deleteDriveDialog?.textContent).toContain('Sign out on all other devices first');
    expect(autoSyncMocks.deleteDriveBackupAndSignOut).not.toHaveBeenCalled();

    const confirmDeleteDriveBtn = Array.from(deleteDriveDialog!.querySelectorAll('button')).find(
      (b) => b.textContent === 'Delete Drive backup'
    )!;
    await act(async () => {
      confirmDeleteDriveBtn.click();
    });
    await flushUi();
    expect(autoSyncMocks.deleteDriveBackupAndSignOut).toHaveBeenCalledTimes(1);
    expect(view.container.querySelector('[role="status"]')?.textContent).toContain(
      'Deleted Google Drive backup and signed out on this device. Local tasks were kept.'
    );

    view.unmount();
  });

  it('closes only an open ConfirmDialog on Escape without closing SettingsPage (Item M)', async () => {
    const onClose = vi.fn();
    const view = mount(
      <SettingsPage
        isOpen={true}
        initialPage="advanced"
        onClose={onClose}
        tasks={[]}
        syncStatus={{
          phase: 'idle',
          lastSyncedAt: null,
          lastError: null,
          account: null,
        }}
        onSyncStatusChange={vi.fn()}
      />
    );

    const clearBtn = Array.from(view.container.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
      b.textContent?.includes('Clear all current data')
    )!;
    expect(clearBtn).toBeTruthy();

    await act(async () => {
      clearBtn.click();
    });
    expect(view.container.textContent).toContain('Clear all current data?');

    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    expect(view.container.textContent).not.toContain('Clear all current data?');
    expect(onClose).not.toHaveBeenCalled();

    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    expect(onClose).toHaveBeenCalledTimes(1);

    view.unmount();
  });

  it('prompts for confirmation when Sync Now finds the remembered Drive backup missing and retries with allowCreateIfMissing on confirm', async () => {
    vi.spyOn(googleAuth, 'getStoredClientId').mockReturnValue('client-123');
    autoSyncMocks.runDriveSync.mockRejectedValueOnce(new DriveBackupMissingError()).mockResolvedValueOnce({ success: true, tasksCount: 3, syncedAt: 1_700_000_000_000 });

    const view = mount(
      <SettingsPage
        isOpen={true}
        initialPage="account"
        onClose={vi.fn()}
        tasks={[]}
        syncStatus={{
          phase: 'idle',
          lastSyncedAt: 1_690_000_000_000,
          lastError: null,
          account: { email: 'donna@example.com' },
        }}
        onSyncStatusChange={vi.fn()}
      />
    );

    const syncNowBtn = Array.from(view.container.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
      b.textContent?.includes('Sync Now')
    )!;
    expect(syncNowBtn).toBeTruthy();

    await act(async () => {
      syncNowBtn.click();
    });
    await flushUi();

    const alertDialog = view.container.querySelector('[role="alertdialog"]');
    expect(alertDialog?.getAttribute('aria-label')).toBe('Google Drive backup not found');

    const createNewBackupBtn = Array.from(alertDialog?.querySelectorAll<HTMLButtonElement>('button') ?? []).find((b) =>
      b.textContent === 'Create new backup'
    )!;
    expect(createNewBackupBtn).toBeTruthy();

    await act(async () => {
      createNewBackupBtn.click();
    });
    await flushUi();

    expect(autoSyncMocks.runDriveSync).toHaveBeenCalledWith({ allowInteractive: true, force: true });
    expect(autoSyncMocks.runDriveSync).toHaveBeenCalledWith({ allowInteractive: true, force: true, allowCreateIfMissing: true });

    expect(view.container.textContent).toContain('Synced 3 tasks!');

    view.unmount();
  });
});
