import { AlertCircle, Check, RefreshCw, X } from 'lucide-react';
import { usePwaUpdateController } from './usePwaUpdateController';

interface PwaUpdatePromptProps {
  onReload?: () => void;
  isDev?: boolean;
}

/**
 * Registers the PWA service worker in prompt mode and renders the update toast UI.
 */
export function PwaUpdatePrompt({
  onReload,
  isDev = import.meta.env.DEV,
}: PwaUpdatePromptProps = {}) {
  const {
    status,
    showPrompt,
    bannerAllowed,
    handleRefresh,
    handleDismissPrompt,
    handleDismissStatus,
  } = usePwaUpdateController({ onReload, isDev });

  if (bannerAllowed && status) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="fixed bottom-20 desktop:bottom-5 left-1/2 -translate-x-1/2 z-50 flex items-center gap-3 px-4 py-3 rounded-xl bg-[var(--elevated)] text-[var(--ink)] border border-[var(--line)] shadow-[0_8px_24px_var(--shadow-color)] w-max max-w-[calc(100dvw-2rem)]"
        style={{ marginBottom: 'env(safe-area-inset-bottom, 0px)' }}
      >
        {status.type === 'checking' ||
        status.type === 'downloading' ||
        status.type === 'applying' ? (
          <RefreshCw
            className="w-5 h-5 shrink-0 text-[var(--accent)] animate-spin"
            aria-hidden="true"
          />
        ) : status.type === 'up-to-date' ? (
          <Check className="w-5 h-5 shrink-0 text-emerald-500" aria-hidden="true" />
        ) : (
          <AlertCircle className="w-5 h-5 shrink-0 text-amber-500" aria-hidden="true" />
        )}
        <span className="text-[17px] desktop:text-[16px] leading-snug font-medium min-w-0">
          {status.message}
        </span>
        {status.type !== 'applying' && (
          <button
            type="button"
            onClick={handleDismissStatus}
            aria-label="Dismiss notification"
            className="p-1.5 rounded-lg text-[var(--secondary)] hover:bg-[var(--hover)] transition-colors cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        )}
      </div>
    );
  }

  if (!bannerAllowed || !showPrompt) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-20 desktop:bottom-5 left-1/2 -translate-x-1/2 z-50 flex items-center gap-2.5 sm:gap-3 px-3.5 sm:px-4 py-3 rounded-xl bg-[var(--elevated)] text-[var(--ink)] border border-[var(--line)] shadow-[0_8px_24px_var(--shadow-color)] w-max max-w-[calc(100dvw-2rem)]"
      style={{ marginBottom: 'env(safe-area-inset-bottom, 0px)' }}
    >
      <RefreshCw className="w-5 h-5 shrink-0 text-[var(--accent)]" aria-hidden="true" />
      <span className="text-[17px] desktop:text-[16px] leading-snug font-medium min-w-0">
        Update available
      </span>
      <button
        type="button"
        onClick={() => void handleRefresh()}
        className="px-3.5 py-1.5 rounded-lg text-[16px] desktop:text-[15px] font-semibold bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white transition-colors cursor-pointer shrink-0 whitespace-nowrap"
      >
        Refresh
      </button>
      <button
        type="button"
        onClick={handleDismissPrompt}
        aria-label="Dismiss update notification"
        className="p-1.5 rounded-lg text-[var(--secondary)] hover:bg-[var(--hover)] transition-colors cursor-pointer shrink-0"
      >
        <X className="w-5 h-5" aria-hidden="true" />
      </button>
    </div>
  );
}
