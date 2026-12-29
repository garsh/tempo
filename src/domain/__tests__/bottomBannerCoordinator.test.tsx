// @vitest-environment happy-dom
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetBottomBannerCoordinator, useBottomBannerSlot } from '../bottomBannerCoordinator';
import { UndoToast } from '../../components/ui/UndoToast';
import { SyncReconnectPrompt } from '../../components/SyncReconnectPrompt';
import { InstallPrompt } from '../../components/InstallPrompt';
import { PREFS_STORAGE_KEY, resetPrefsCache } from '../../prefs/prefs';
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function mount(ui: ReactElement) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  act(() => {
    root.render(ui);
  });
  return {
    container,
    rerender(next: ReactElement) {
      act(() => {
        root.render(next);
      });
    },
    unmount() {
      act(() => root.unmount());
      container.remove();
    },
  };
}
describe('bottomBannerCoordinator', () => {
  const mounted: Array<() => void> = [];

  beforeEach(() => {
    localStorage.clear();
    resetPrefsCache();
    resetBottomBannerCoordinator();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    while (mounted.length > 0) {
      mounted.pop()!();
    }
    resetBottomBannerCoordinator();
    localStorage.removeItem(PREFS_STORAGE_KEY);
    resetPrefsCache();
    document.head.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.remove());
    delete document.documentElement.dataset.theme;
    document.body.replaceChildren();
  });

  it('bottomBannerCoordinator yields lower-priority banners in strict order (undo > pwa-update > sync-reconnect > install)', () => {
    function MockPwaBanner({ active }: { active: boolean }) {
      const allowed = useBottomBannerSlot('pwa-update', active);
      return allowed ? <div data-testid="mock-pwa-banner">Update ready</div> : null;
    }

    function BannerStack(props: { showUndo: boolean; showPwa: boolean; showSync: boolean }) {
      return (
        <div>
          <UndoToast
            toast={props.showUndo ? { id: 1, message: 'Completed task', offerUndo: true } : null}
            onDismiss={vi.fn()}
          />
          <MockPwaBanner active={props.showPwa} />
          <SyncReconnectPrompt
            authPrompt={props.showSync ? { reason: 'auth_required', dismissed: false } : null}
            onReconnect={vi.fn()}
            onDismiss={vi.fn()}
          />
          <InstallPrompt />
        </div>
      );
    }

    const view = mount(<BannerStack showUndo={true} showPwa={true} showSync={true} />);
    mounted.push(view.unmount);

    act(() => {
      const bip = new Event('beforeinstallprompt', { cancelable: true }) as Event & {
        prompt: () => Promise<void>;
        userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
      };
      bip.prompt = vi.fn().mockResolvedValue(undefined);
      bip.userChoice = Promise.resolve({ outcome: 'dismissed' });
      window.dispatchEvent(bip);
    });

    // Only Undo wins while all four are active
    expect(view.container.querySelector('[data-testid="undo-toast"]')).not.toBeNull();
    expect(view.container.querySelector('[data-testid="mock-pwa-banner"]')).toBeNull();
    expect(view.container.querySelector('[data-testid="sync-reconnect-prompt"]')).toBeNull();
    expect(view.container.textContent).not.toContain('Install Tempo');

    // Drop Undo -> PWA wins
    view.rerender(<BannerStack showUndo={false} showPwa={true} showSync={true} />);
    expect(view.container.querySelector('[data-testid="mock-pwa-banner"]')).not.toBeNull();
    expect(view.container.querySelector('[data-testid="sync-reconnect-prompt"]')).toBeNull();
    expect(view.container.textContent).not.toContain('Install Tempo');

    // Drop PWA -> SyncReconnect wins
    view.rerender(<BannerStack showUndo={false} showPwa={false} showSync={true} />);
    expect(view.container.querySelector('[data-testid="sync-reconnect-prompt"]')).not.toBeNull();
    expect(view.container.textContent).not.toContain('Install Tempo');

    // Drop SyncReconnect -> Install wins
    view.rerender(<BannerStack showUndo={false} showPwa={false} showSync={false} />);
    expect(view.container.textContent).toContain('Install Tempo');
  });
});
