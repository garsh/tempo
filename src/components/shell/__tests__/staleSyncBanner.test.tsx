// @vitest-environment happy-dom
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { StaleSyncBanner } from '../StaleSyncBanner';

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

describe('StaleSyncBanner', () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  it('displays formatted last-synced month/year and Sync now action', () => {
    const lastSyncedAt = new Date(2026, 2, 15, 12, 0).getTime();
    const onSyncNow = vi.fn();
    const view = mount(
      <StaleSyncBanner
        lastSyncedAt={lastSyncedAt}
        syncPhase="idle"
        pwaUpdateWaiting={false}
        onUpdateApp={vi.fn()}
        onSyncNow={onSyncNow}
      />
    );

    const expectedDate = new Date(lastSyncedAt).toLocaleDateString(undefined, {
      month: 'short',
      year: 'numeric',
    });
    expect(view.container.textContent).toContain(expectedDate);
    const btn = view.container.querySelector<HTMLButtonElement>('button')!;
    expect(btn.textContent).toBe('Sync now');
    expect(btn.disabled).toBe(false);

    act(() => btn.click());
    expect(onSyncNow).toHaveBeenCalledTimes(1);
    view.unmount();
  });

  it('disables the sync button while syncing and prioritizes Update app when a PWA update waits', () => {
    const syncingView = mount(
      <StaleSyncBanner
        lastSyncedAt={new Date(2026, 2, 15, 12, 0).getTime()}
        syncPhase="syncing"
        pwaUpdateWaiting={false}
        onUpdateApp={vi.fn()}
        onSyncNow={vi.fn()}
      />
    );
    const syncingBtn = syncingView.container.querySelector<HTMLButtonElement>('button')!;
    expect(syncingBtn.textContent).toBe('Syncing…');
    expect(syncingBtn.disabled).toBe(true);
    syncingView.unmount();

    const onUpdateApp = vi.fn();
    const updateView = mount(
      <StaleSyncBanner
        lastSyncedAt={new Date(2026, 2, 15, 12, 0).getTime()}
        syncPhase="idle"
        pwaUpdateWaiting={true}
        onUpdateApp={onUpdateApp}
        onSyncNow={vi.fn()}
      />
    );
    const updateBtn = updateView.container.querySelector<HTMLButtonElement>('button')!;
    expect(updateBtn.textContent).toBe('Update app');
    act(() => updateBtn.click());
    expect(onUpdateApp).toHaveBeenCalledTimes(1);
    updateView.unmount();
  });
});
