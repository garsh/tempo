import { useState } from 'react';
import type { Status } from './settingsUi';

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
