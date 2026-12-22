import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  type ReactNode,
  type Ref,
  type RefObject,
} from 'react';
import { useLatest } from '../../hooks/useLatest';

interface ModalDialogProps {
  open: boolean;
  onClose: () => void;
  onOpen?: () => void;
  keepMounted?: boolean;
  ref?: Ref<HTMLDialogElement>;
  ariaLabelledBy?: string;
  ariaLabel?: string;
  role?: 'alertdialog';
  className?: string;
  initialFocusRef?: RefObject<HTMLElement | null>;
  testId?: string;
  children: ReactNode;
}

function isOutsideDialog(e: PointerEvent, dialog: HTMLDialogElement): boolean {
  const r = dialog.getBoundingClientRect();
  return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
}

/**
 * Shared native modal `<dialog>` shell providing top-layer rendering, inert background,
 * focus restoration, light-dismiss fallback, and synthetic Escape handling for tests.
 */
export function ModalDialog({
  open,
  onClose,
  onOpen,
  keepMounted = false,
  ref,
  ariaLabelledBy,
  ariaLabel,
  role,
  className = '',
  initialFocusRef,
  testId,
  children,
}: ModalDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const externalRef = useLatest(ref);
  const openRef = useLatest(open);
  const onCloseRef = useLatest(onClose);
  const onOpenRef = useLatest(onOpen);
  const closingFromEffectRef = useRef(false);
  // Effect cleanup calls dialog.close() so a removed modal does not leave the page
  // inert. Chrome may dispatch that close event after a StrictMode remount has
  // already cleared closingFromEffectRef and reopened the dialog. Count those
  // programmatic closes so the late event does not call onClose.
  const suppressCloseCountRef = useRef(0);

  const setDialogElement = useCallback((node: HTMLDialogElement | null) => {
    dialogRef.current = node;
    const target = externalRef.current;
    if (typeof target === 'function') {
      target(node);
    } else if (target && 'current' in target) {
      target.current = node;
    }
  }, [externalRef]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || (!open && !keepMounted)) return;

    const handleNativeClose = () => {
      dialog.returnValue = '';
      if (suppressCloseCountRef.current > 0) {
        suppressCloseCountRef.current -= 1;
        return;
      }
      if (!closingFromEffectRef.current && openRef.current) {
        onCloseRef.current();
      }
    };
    dialog.addEventListener('close', handleNativeClose);

    // Light-dismiss fallback where <dialog closedby> is unsupported (e.g. Safari, happy-dom).
    let cleanupDismissFallback: (() => void) | undefined;
    if (!('closedBy' in HTMLDialogElement.prototype)) {
      let pressedOutside = false;
      const onPointerDown = (e: PointerEvent) => {
        pressedOutside = dialog.open && isOutsideDialog(e, dialog);
      };
      const onPointerUp = (e: PointerEvent) => {
        const shouldClose = pressedOutside && dialog.open && isOutsideDialog(e, dialog);
        pressedOutside = false;
        if (shouldClose) {
          dialog.close();
        }
      };
      const onPointerCancel = () => {
        pressedOutside = false;
      };
      dialog.addEventListener('pointerdown', onPointerDown);
      dialog.addEventListener('pointerup', onPointerUp);
      dialog.addEventListener('pointercancel', onPointerCancel);
      cleanupDismissFallback = () => {
        dialog.removeEventListener('pointerdown', onPointerDown);
        dialog.removeEventListener('pointerup', onPointerUp);
        dialog.removeEventListener('pointercancel', onPointerCancel);
      };
    }

    // Synthetic Escape fallback for non-browser DOM environments (e.g. happy-dom).
    // Register on `window` (capture) so events dispatched on either `window` or `document`
    // reach the topmost native modal before page-level Escape handlers.
    // Real user Esc presses (`e.isTrusted === true`) are handled natively by `<dialog>`.
    const handleSyntheticEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.isTrusted && openRef.current && dialog.open) {
        e.preventDefault();
        e.stopImmediatePropagation();
        dialog.close();
      }
    };
    window.addEventListener('keydown', handleSyntheticEscape, true);

    return () => {
      dialog.removeEventListener('close', handleNativeClose);
      cleanupDismissFallback?.();
      window.removeEventListener('keydown', handleSyntheticEscape, true);
    };
  }, [open, keepMounted, openRef, onCloseRef]);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || !open) return;

    closingFromEffectRef.current = false;
    if (!dialog.open) {
      dialog.showModal();
    }
    onOpenRef.current?.();
    initialFocusRef?.current?.focus({ preventScroll: true });

    return () => {
      closingFromEffectRef.current = true;
      if (dialog.open) {
        suppressCloseCountRef.current += 1;
        dialog.close();
      }
    };
  }, [open, initialFocusRef, onOpenRef]);

  if (!open && !keepMounted) return null;

  return (
    <dialog
      ref={setDialogElement}
      role={role}
      aria-labelledby={ariaLabelledBy}
      aria-label={ariaLabel}
      data-testid={testId}
      {...({ closedby: 'any' } as Record<string, string>)}
      className={className}
    >
      {children}
    </dialog>
  );
}
