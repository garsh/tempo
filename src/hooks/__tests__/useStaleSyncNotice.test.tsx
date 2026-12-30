// @vitest-environment happy-dom
import { act, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DriveSyncResult } from '../../sync/driveApi';
import { TOMBSTONE_TTL_MS } from '../../sync/merge';

const syncListenerRef = vi.hoisted(() => ({
  listener: null as ((result: DriveSyncResult) => void) | null,
}));

vi.mock('../../sync/autoSync', () => ({
  subscribeSyncCompleted: (fn: (result: DriveSyncResult) => void) => {
    syncListenerRef.listener = fn;
    return () => {
      if (syncListenerRef.listener === fn) syncListenerRef.listener = null;
    };
  },
}));

import { useStaleSyncNotice } from '../useStaleSyncNotice';

describe('useStaleSyncNotice', () => {
  afterEach(() => {
    syncListenerRef.listener = null;
    vi.useRealTimers();
    document.body.replaceChildren();
  });

  it('detects stale snapshots without triggering a redundant mount render', () => {
    vi.useFakeTimers();
    const now = new Date(2026, 5, 1, 12, 0).getTime();
    vi.setSystemTime(now);

    const showInfoToast = vi.fn();
    const onRender = vi.fn();
    let lastValue = false;

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root: Root = createRoot(container);

    function Harness(props: { hasAccount: boolean; lastSyncedAt: number | null; todayKey: string }) {
      const stale = useStaleSyncNotice({ ...props, showInfoToast });
      useEffect(() => {
        onRender();
        lastValue = stale;
      });
      return null;
    }

    act(() => {
      root.render(
        <Harness
          hasAccount={true}
          lastSyncedAt={now - TOMBSTONE_TTL_MS - 1_000}
          todayKey="2026-06-01"
        />
      );
      vi.advanceTimersByTime(10);
    });
    expect(lastValue).toBe(true);
    expect(onRender).toHaveBeenCalledTimes(1);

    act(() => {
      root.render(
        <Harness
          hasAccount={false}
          lastSyncedAt={now - TOMBSTONE_TTL_MS - 1_000}
          todayKey="2026-06-01"
        />
      );
    });
    expect(lastValue).toBe(false);

    act(() => {
      root.render(
        <Harness
          hasAccount={true}
          lastSyncedAt={now - 60_000}
          todayKey="2026-06-01"
        />
      );
    });
    expect(lastValue).toBe(false);

    act(() => root.unmount());
    container.remove();
  });

  it('shows accurate info toasts for staleReplaced sync results', () => {
    const showInfoToast = vi.fn();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root: Root = createRoot(container);

    function Harness() {
      useStaleSyncNotice({
        hasAccount: true,
        lastSyncedAt: 1000,
        todayKey: '2026-06-01',
        showInfoToast,
      });
      return null;
    }

    act(() => {
      root.render(<Harness />);
    });

    syncListenerRef.listener?.({
      success: true,
      tasksCount: 3,
      syncedAt: 2000,
      staleReplaced: true,
      preservedNewTasksCount: 2,
      discardedStaleEditsCount: 1,
    });
    expect(showInfoToast).toHaveBeenLastCalledWith(
      expect.stringContaining('Kept 2 new tasks; 1 edit to tasks removed on Drive was discarded.')
    );

    syncListenerRef.listener?.({
      success: true,
      tasksCount: 3,
      syncedAt: 2000,
      staleReplaced: true,
      preservedNewTasksCount: 1,
      discardedStaleEditsCount: 0,
    });
    expect(showInfoToast).toHaveBeenLastCalledWith(
      'Synced latest tasks from Google Drive. Kept 1 new task.'
    );

    syncListenerRef.listener?.({
      success: true,
      tasksCount: 3,
      syncedAt: 2000,
      staleReplaced: true,
      preservedNewTasksCount: 0,
      discardedStaleEditsCount: 2,
    });
    expect(showInfoToast).toHaveBeenLastCalledWith(
      'Synced latest tasks from Google Drive (2 edits to tasks removed on Drive were discarded).'
    );

    act(() => root.unmount());
    container.remove();
    expect(syncListenerRef.listener).toBeNull();
  });
});
