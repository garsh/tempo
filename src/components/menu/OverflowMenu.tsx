import { useEffect, useRef } from 'react';
import { Calendar, Check, ListChecks, Undo2 } from 'lucide-react';
import { useEscapeKey } from '../../hooks/useEscapeKey';
import { handleMenuArrowKeyDown } from './useAnchoredMenu';

const ICON = {
  width: 20,
  height: 20,
  viewBox: '0 0 20 20',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.6,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  className: 'shrink-0',
  'aria-hidden': true,
} as const;

function DetailsIcon() {
  return (
    <svg {...ICON}>
      <path d="M3 4h.01M3 10h.01M3 16h.01" strokeWidth={2.2} />
      <path d="M7 4h10M9.5 7.2h7.5M7 10h10M9.5 13.2h7.5M7 16h10" />
    </svg>
  );
}

function CompletedIcon() {
  return (
    <svg {...ICON}>
      <path d="M17 9.5V5a2.5 2.5 0 0 0-2.5-2.5h-9A2.5 2.5 0 0 0 3 5v9a2.5 2.5 0 0 0 2.5 2.5H10" />
      <path d="M6.5 9.4l2.4 2.4 4.8-5.1" />
      <path d="M12.6 14.6l1.6 1.6 1.2-1.6 1.3 1.6 1.4-1.6" strokeWidth={1.4} />
    </svg>
  );
}

function OverdueIcon() {
  return (
    <svg {...ICON}>
      <circle cx="10" cy="10" r="7.5" />
      <path d="M10 5.5v5l3 2" />
    </svg>
  );
}

function MenuCheckbox({ checked }: { checked: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`w-[18px] h-[18px] rounded-[4px] border-[1.5px] flex items-center justify-center shrink-0 transition-colors ${
        checked
          ? 'border-tt-blue bg-tt-blue text-white'
          : 'border-tt-muted bg-transparent'
      }`}
    >
      {checked && <Check className="w-3.5 h-3.5" strokeWidth={2.8} />}
    </span>
  );
}

interface OverflowMenuProps {
  open: boolean;
  /** Bounding rect of the ⋮ button the card anchors to. */
  anchor: DOMRect | null;
  showDetails: boolean;
  hideCompleted: boolean;
  showOverdue: boolean;
  showDated: boolean;
  showUndated: boolean;
  showTasksToggles?: boolean;
  onClose: () => void;
  onToggleDetails: () => void;
  onToggleHideCompleted: () => void;
  onToggleShowOverdue: () => void;
  onToggleShowDated: () => void;
  onToggleShowUndated: () => void;
  /** Toast message for the last undo. Absent or empty greys the Undo row out. */
  undoLabel?: string | null;
  onUndo?: () => void;
}

/**
 * Three-dot "⋮" menu: rounded card anchored to the button.
 * Current-view display toggles (Details · Dated · Undated · Completed · Overdue) and Undo.
 */
export function OverflowMenu(props: OverflowMenuProps) {
  const { open, anchor, onClose } = props;
  const cardRef = useRef<HTMLDivElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  // Card overlaps the ⋮ button (top ≈ button top + 4, right edge ≥ 12px in).
  const pos = anchor
    ? { top: Math.max(8, anchor.top + 4), right: Math.max(12, window.innerWidth - anchor.right) }
    : { top: 14, right: 12 };

  const handleDismiss = () => {
    onClose();
    const target = returnFocusRef.current;
    returnFocusRef.current = null;
    if (target?.isConnected) {
      target.focus({ preventScroll: true });
    }
  };

  useEscapeKey(open, handleDismiss, { capture: true, stopPropagation: true });

  useEffect(() => {
    if (open) {
      if (typeof document !== 'undefined') {
        const active = document.activeElement;
        if (active instanceof HTMLElement && !cardRef.current?.contains(active)) {
          returnFocusRef.current = active;
        }
      }
      cardRef.current
        ?.querySelector<HTMLElement>('[role="menuitem"]:not([disabled]), [role="menuitemcheckbox"]:not([disabled])')
        ?.focus({ preventScroll: true });
    }
  }, [open]);

  if (!open) return null;

  const act = (fn?: () => void) => () => {
    returnFocusRef.current = null;
    fn?.();
    onClose();
  };
  const row =
    'w-full h-[43px] flex items-center pl-[20px] pr-[18px] gap-[12px] text-left text-[18px] leading-none text-tt-text outline-none cursor-pointer hover:bg-tt-hover focus-visible:bg-tt-hover active:bg-tt-hover';
  const disabledRow =
    'w-full h-[43px] flex items-center pl-[20px] pr-[18px] gap-[12px] text-left text-[18px] leading-none text-tt-muted opacity-50 outline-none cursor-default';
  const undoEnabled = Boolean(props.undoLabel && props.onUndo);
  const undoText = undoEnabled ? `Undo · ${props.undoLabel}` : 'Undo';
  const datedDisabled = !props.showUndated;
  const undatedDisabled = !props.showDated;
  const lastToggleHint = 'At least one of Dated or Undated must stay visible';

  return (
    <div className="fixed inset-0 z-[65]" onClick={handleDismiss} data-testid="overflow-menu-layer">
      <div
        ref={cardRef}
        role="menu"
        aria-label="More options"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => handleMenuArrowKeyDown(e, cardRef.current)}
        className="absolute w-[247px] max-h-[calc(100dvh-16px)] overflow-y-auto rounded-[16px] bg-tt-menu pt-[10px] pb-[9px] shadow-[0_6px_28px_var(--tt-shadow),0_1px_4px_var(--tt-shadow)]"
        style={{
          top: pos.top,
          right: pos.right,
          maxHeight: typeof window !== 'undefined' ? `calc(100dvh - ${pos.top + 8}px)` : undefined,
        }}
      >
        <button
          type="button"
          role="menuitemcheckbox"
          aria-checked={props.showDetails}
          className={row}
          onClick={props.onToggleDetails}
        >
          <DetailsIcon />
          <span className="flex-1 truncate min-w-0">Details</span>
          <MenuCheckbox checked={props.showDetails} />
        </button>
        {props.showTasksToggles !== false && (
          <>
            <button
              type="button"
              role="menuitemcheckbox"
              aria-checked={props.showDated}
              disabled={datedDisabled}
              aria-disabled={datedDisabled ? true : undefined}
              title={datedDisabled ? lastToggleHint : undefined}
              className={datedDisabled ? disabledRow : row}
              onClick={datedDisabled ? undefined : props.onToggleShowDated}
            >
              <Calendar className="w-5 h-5 shrink-0" strokeWidth={1.8} />
              <span className="flex-1 truncate min-w-0">Dated</span>
              <MenuCheckbox checked={props.showDated} />
            </button>
            <button
              type="button"
              role="menuitemcheckbox"
              aria-checked={props.showUndated}
              disabled={undatedDisabled}
              aria-disabled={undatedDisabled ? true : undefined}
              title={undatedDisabled ? lastToggleHint : undefined}
              className={undatedDisabled ? disabledRow : row}
              onClick={undatedDisabled ? undefined : props.onToggleShowUndated}
            >
              <ListChecks className="w-5 h-5 shrink-0" strokeWidth={1.8} />
              <span className="flex-1 truncate min-w-0">Undated</span>
              <MenuCheckbox checked={props.showUndated} />
            </button>
            {props.showDated && (
              <>
                <button
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={!props.hideCompleted}
                  className={row}
                  onClick={props.onToggleHideCompleted}
                >
                  <CompletedIcon />
                  <span className="flex-1 truncate min-w-0">Completed</span>
                  <MenuCheckbox checked={!props.hideCompleted} />
                </button>
                <button
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={props.showOverdue}
                  className={row}
                  onClick={props.onToggleShowOverdue}
                >
                  <OverdueIcon />
                  <span className="flex-1 truncate min-w-0">Overdue</span>
                  <MenuCheckbox checked={props.showOverdue} />
                </button>
              </>
            )}
          </>
        )}
        <div className="mx-[24px] my-[10px] h-px bg-tt-menu-divider" role="separator" />
        <button
          type="button"
          role="menuitem"
          data-testid="overflow-undo"
          className={undoEnabled ? row : disabledRow}
          disabled={!undoEnabled}
          aria-disabled={undoEnabled ? undefined : true}
          title={undoEnabled ? undoText : 'Nothing to undo'}
          onClick={undoEnabled ? act(props.onUndo) : undefined}
        >
          <Undo2 className="w-5 h-5 shrink-0" strokeWidth={1.8} />
          <span className="truncate min-w-0">{undoText}</span>
        </button>
      </div>
    </div>
  );
}
