import { useLayoutEffect, useRef } from 'react';
import { X } from 'lucide-react';
import type { UndoToastState } from '../../hooks/useUndoToast';
import { useBottomBannerSlot } from '../../domain/bottomBannerCoordinator';

interface UndoToastProps {
  toast: UndoToastState | null;
  onDismiss: () => void;
  onUndo?: () => void;
}

/**
 * Floating bottom-aligned status toast with Undo action (promoted to top-layer popover when supported).
 */
export function UndoToast({ toast, onDismiss, onUndo }: UndoToastProps) {
  const popoverRef = useRef<HTMLDivElement>(null);
  const bannerAllowed = useBottomBannerSlot('undo', Boolean(toast));

  useLayoutEffect(() => {
    const el = popoverRef.current;
    if (!el || !toast || !bannerAllowed) return;
    if (typeof el.showPopover === 'function') {
      try {
        if (!el.matches(':popover-open')) {
          el.showPopover();
        }
      } catch {
        // Ignore environments without popover support
      }
    }
  }, [toast, bannerAllowed]);

  if (!toast || !bannerAllowed) return null;

  return (
    <div
      ref={popoverRef}
      key={toast.id}
      role="status"
      aria-live="polite"
      data-testid="undo-toast"
      {...(typeof HTMLElement !== 'undefined' && 'popover' in HTMLElement.prototype
        ? { popover: 'manual' as const }
        : {})}
      className="fixed top-auto left-4 right-20 sm:left-1/2 sm:right-auto sm:-translate-x-1/2 max-w-[calc(100dvw-2rem)] sm:max-w-[min(460px,calc(100dvw-11rem))] desktop:max-w-[min(520px,calc(100dvw-2rem))] m-0 p-0 border-0 bg-transparent z-50"
      style={{ bottom: 'calc(20px + env(safe-area-inset-bottom))' }}
    >
      <div className="flex items-center justify-between gap-3 px-4 py-3 rounded-2xl bg-tt-rail text-white shadow-xl border border-white/10">
        <span className="text-[17px] desktop:text-[16px] leading-snug font-medium truncate min-w-0">{toast.message}</span>
        <div className="flex items-center gap-1.5 shrink-0">
          {toast.offerUndo && onUndo && (
            <button
              type="button"
              onClick={() => {
                void onUndo();
              }}
              className="px-3 py-1.5 text-[17px] desktop:text-[16px] font-bold text-blue-300 hover:text-blue-200 rounded-lg hover:bg-white/10 transition-colors cursor-pointer"
            >
              Undo
            </button>
          )}
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Dismiss notification"
            className="p-1.5 text-white/70 hover:text-white rounded-lg hover:bg-white/10 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
}
