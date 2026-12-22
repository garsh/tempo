import { useState } from 'react';
import type { Task } from '../../types/task';
import type { SyncStatusSnapshot } from '../../sync/autoSync';

export interface SettingsPageProps {
  isOpen: boolean;
  initialPage?: SettingsPageId;
  onClose: () => void;
  tasks: Task[];
  syncStatus: SyncStatusSnapshot;
  onSyncStatusChange: () => void;
  diagnosticsContext?: Record<string, unknown>;
  suppressEscape?: boolean;
}

export type SettingsPageId = 'root' | 'account' | 'general' | 'backup' | 'advanced' | 'shortcuts';

export type Status = { type: 'success' | 'error'; message: string } | null;

export const SETTINGS_ACTION_BTN =
  'w-full min-h-[48px] desktop:min-h-[42px] px-4 py-2.5 rounded-xl text-[17px] desktop:text-[15px] font-medium flex items-center justify-center gap-2 border transition-colors cursor-pointer';
export const SETTINGS_NEUTRAL_BTN = `${SETTINGS_ACTION_BTN} bg-canvas hover:bg-hover active:bg-hover dark:bg-white/[0.06] dark:hover:bg-white/[0.1] border-line text-ink`;
export const SETTINGS_DANGER_BTN = `${SETTINGS_ACTION_BTN} bg-overdue/10 hover:bg-overdue/15 active:bg-overdue/20 border-overdue/30 text-overdue`;
export const SETTINGS_MUTED_BTN = `${SETTINGS_ACTION_BTN} bg-canvas/60 dark:bg-white/[0.03] border-line/80 text-muted`;

export function useBusyAction(setStatus: (s: Status) => void) {
  const [busyLabel, setBusyLabel] = useState<string | null>(null);

  const run = async (label: string, fn: () => Promise<string>, failPrefix: string) => {
    if (busyLabel) return;
    setStatus(null);
    setBusyLabel(label);
    try {
      await new Promise((r) => setTimeout(r, 16));
      const message = await fn();
      setStatus({ type: 'success', message });
    } catch (err: unknown) {
      setStatus({
        type: 'error',
        message: `${failPrefix}: ${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      setBusyLabel(null);
    }
  };

  return { busyLabel, setBusyLabel, run };
}
