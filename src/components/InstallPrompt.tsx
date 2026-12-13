import { useEffect, useState } from 'react';
import { Download, X } from 'lucide-react';
import { useBottomBannerSlot } from '../domain/bottomBannerCoordinator';
import { readLocalStorage, removeLocalStorage, writeLocalStorage } from '../domain/storage';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const DISMISS_KEY = 'tempo_install_prompt_dismissed';

function previewInstallRequested(): boolean {
  if (typeof window === 'undefined') return false;
  if (readLocalStorage(DISMISS_KEY) === '1') return false;
  const isStandalone =
    (typeof window.matchMedia === 'function' &&
      window.matchMedia('(display-mode: standalone)').matches) ||
    (navigator as { standalone?: boolean }).standalone === true;
  if (isStandalone) return false;
  const params = new URLSearchParams(window.location.search);
  return params.get('installPrompt') === '1' || readLocalStorage('tempo_force_install_prompt') === '1';
}

/** Chrome colors via theme CSS variables — follows prefers-color-scheme (light default). */
const S = {
  wrap: {
    position: 'fixed' as const,
    bottom: 'calc(84px + env(safe-area-inset-bottom, 0px))',
    left: 'max(16px, env(safe-area-inset-left, 0px))',
    right: 'max(16px, env(safe-area-inset-right, 0px))',
    zIndex: 60,
    maxWidth: 384,
    marginLeft: 'auto',
  },
  card: {
    display: 'flex',
    gap: 12,
    alignItems: 'flex-start',
    padding: 16,
    borderRadius: 16,
    border: '1px solid var(--line)',
    background: 'var(--elevated)',
    boxShadow: '0 12px 40px var(--shadow-color)',
    color: 'var(--ink)',
    fontFamily:
      '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
  },
  iconBox: {
    padding: 8,
    borderRadius: 12,
    background: 'var(--accent-soft)',
    color: 'var(--accent)',
    flexShrink: 0,
  },
  title: { margin: 0, fontSize: 14, fontWeight: 600, color: 'var(--ink)' },
  body: { margin: '4px 0 0', fontSize: 12, lineHeight: 1.45, color: 'var(--secondary)' },
  row: { display: 'flex', gap: 8, marginTop: 12 },
  installBtn: {
    padding: '6px 14px',
    borderRadius: 12,
    border: 'none',
    background: 'var(--accent)',
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: 600,
    cursor: 'pointer',
  },
  dismissBtn: {
    padding: '6px 14px',
    borderRadius: 12,
    border: 'none',
    background: 'var(--hover)',
    color: 'var(--secondary)',
    fontSize: 12,
    fontWeight: 500,
    cursor: 'pointer',
  },
  close: {
    padding: 4,
    border: 'none',
    background: 'transparent',
    color: 'var(--muted)',
    cursor: 'pointer',
  },
};

export function InstallPrompt() {
  const [deferred, setDeferred] = useState<BeforeInstallPromptEvent | null>(null);
  const [visible, setVisible] = useState(previewInstallRequested);
  const bannerAllowed = useBottomBannerSlot('install', visible);

  useEffect(() => {
    if (readLocalStorage(DISMISS_KEY) === '1') return;
    const isStandalone =
      (typeof window.matchMedia === 'function' &&
        window.matchMedia('(display-mode: standalone)').matches) ||
      (navigator as { standalone?: boolean }).standalone === true;
    if (isStandalone) return;

    const onBip = (e: Event) => {
      e.preventDefault();
      setDeferred(e as BeforeInstallPromptEvent);
      setVisible(true);
    };
    const onInstalled = () => {
      setDeferred(null);
      setVisible(false);
    };
    window.addEventListener('beforeinstallprompt', onBip);
    window.addEventListener('appinstalled', onInstalled);

    return () => {
      window.removeEventListener('beforeinstallprompt', onBip);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  if (!visible || !bannerAllowed) return null;
  // Allow force-preview without a real beforeinstallprompt event
  const canInstall = Boolean(deferred);

  const dismiss = () => {
    writeLocalStorage(DISMISS_KEY, '1');
    removeLocalStorage('tempo_force_install_prompt');
    setVisible(false);
  };

  const install = async () => {
    if (!deferred) {
      dismiss();
      return;
    }
    try {
      await deferred.prompt();
      await deferred.userChoice;
    } catch {
      /* ignore prompt cancellation or browser error */
    }
    setDeferred(null);
    setVisible(false);
  };

  return (
    <div style={S.wrap} data-tempo-install-prompt="themed">
      <div style={S.card}>
        <div style={S.iconBox}>
          <Download className="w-5 h-5" color="var(--accent)" />
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <p style={S.title}>Install Tempo</p>
          <p style={S.body}>
            Add to your home screen for a full-screen app, quicker capture, and offline access.
          </p>
          <div style={S.row}>
            <button type="button" onClick={install} style={S.installBtn}>
              {canInstall ? 'Install' : 'Got it'}
            </button>
            <button type="button" onClick={dismiss} style={S.dismissBtn}>
              Not now
            </button>
          </div>
        </div>
        <button type="button" onClick={dismiss} style={S.close} aria-label="Dismiss">
          <X className="w-4 h-4" color="var(--muted)" />
        </button>
      </div>
    </div>
  );
}
