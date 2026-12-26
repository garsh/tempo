import { useEffect, useRef, type ReactNode } from 'react';
import { Calendar, Check, Inbox, RefreshCw, Undo2 } from 'lucide-react';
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
          ? 'border-accent bg-accent text-white'
          : 'border-muted bg-transparent'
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
  showDated?: boolean;
  showRecurring?: boolean;
  showUndated: boolean;
  toggleMode?: 'custom' | 'calendar' | 'none';
  onClose: () => void;
  onToggleDetails: () => void;
  onToggleHideCompleted: () => void;
  onToggleShowOverdue: () => void;
  onToggleShowDated?: () => void;
  onToggleShowRecurring?: () => void;
  onToggleShowUndated: () => void;
  /** Toast message for the last undo. Absent or empty greys the Undo row out. */
  undoLabel?: string | null;
  onUndo?: () => void;
}

/**
 * Three-dot "⋮" menu: rounded card anchored to the button.
 * Custom shows Calendar, Recurring, Soon, Overdue, and Completed.
 * Calendar shows Completed and Overdue. Both include Undo.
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
    'w-full h-[43px] flex items-center pl-[20px] pr-[18px] gap-[12px] text-left text-[18px] leading-none text-ink outline-none cursor-pointer hover:bg-hover focus-visible:bg-hover active:bg-hover';
  const disabledRow =
    'w-full h-[43px] flex items-center pl-[20px] pr-[18px] gap-[12px] text-left text-[18px] leading-none text-muted opacity-50 outline-none cursor-default';
  const toggleMode = props.toggleMode ?? 'calendar';
  const showDated = props.showDated ?? true;
  const showRecurring = props.showRecurring ?? true;
  const enabledSourceCount =
    Number(showDated) + Number(showRecurring) + Number(props.showUndated);
  const disableCalendarToggle = showDated && enabledSourceCount <= 1;
  const disableRecurringToggle = showRecurring && enabledSourceCount <= 1;
  const disableSoonToggle = props.showUndated && enabledSourceCount <= 1;
  const undoEnabled = Boolean(props.undoLabel && props.onUndo);
  const undoText = undoEnabled ? `Undo · ${props.undoLabel}` : 'Undo';

  const renderCheckboxItem = ({
    label,
    checked,
    icon,
    disabled = false,
    title,
    onClick,
  }: {
    label: string;
    checked: boolean;
    icon: ReactNode;
    disabled?: boolean;
    title?: string;
    onClick?: () => void;
  }) => (
    <button
      key={label}
      type="button"
      role="menuitemcheckbox"
      aria-checked={checked}
      disabled={disabled}
      aria-disabled={disabled || undefined}
      title={title}
      className={disabled ? disabledRow : row}
      onClick={disabled ? undefined : onClick}
    >
      {icon}
      <span className="flex-1 truncate min-w-0">{label}</span>
      <MenuCheckbox checked={checked} />
    </button>
  );

  return (
    <div className="fixed inset-0 z-[65]" onClick={handleDismiss} data-testid="overflow-menu-layer">
      <div
        ref={cardRef}
        role="menu"
        aria-label="More options"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => handleMenuArrowKeyDown(e, cardRef.current)}
        className="absolute w-[247px] max-h-[calc(100dvh-16px)] overflow-y-auto rounded-[16px] bg-menu pt-[10px] pb-[9px] shadow-[0_6px_28px_var(--shadow-color),0_1px_4px_var(--shadow-color)]"
        style={{
          top: pos.top,
          right: pos.right,
          maxHeight: typeof window !== 'undefined' ? `calc(100dvh - ${pos.top + 8}px)` : undefined,
        }}
      >
        {renderCheckboxItem({
          label: 'Details',
          checked: props.showDetails,
          icon: <DetailsIcon />,
          onClick: props.onToggleDetails,
        })}
        {toggleMode === 'custom' && (
          <>
            {renderCheckboxItem({
              label: 'Calendar',
              checked: showDated,
              icon: <Calendar className="w-5 h-5 shrink-0" strokeWidth={1.8} />,
              disabled: disableCalendarToggle,
              title: disableCalendarToggle ? 'At least one section must stay visible' : undefined,
              onClick: props.onToggleShowDated,
            })}
            {renderCheckboxItem({
              label: 'Recurring',
              checked: showRecurring,
              icon: <RefreshCw className="w-5 h-5 shrink-0" strokeWidth={1.8} />,
              disabled: disableRecurringToggle,
              title: disableRecurringToggle ? 'At least one section must stay visible' : undefined,
              onClick: props.onToggleShowRecurring,
            })}
            {renderCheckboxItem({
              label: 'Soon',
              checked: props.showUndated,
              icon: <Inbox className="w-5 h-5 shrink-0" strokeWidth={1.8} />,
              disabled: disableSoonToggle,
              title: disableSoonToggle ? 'At least one section must stay visible' : undefined,
              onClick: props.onToggleShowUndated,
            })}
            {renderCheckboxItem({
              label: 'Overdue',
              checked: props.showOverdue,
              icon: <OverdueIcon />,
              onClick: props.onToggleShowOverdue,
            })}
            {renderCheckboxItem({
              label: 'Completed',
              checked: !props.hideCompleted,
              icon: <CompletedIcon />,
              onClick: props.onToggleHideCompleted,
            })}
          </>
        )}
        {toggleMode === 'calendar' && (
          <>
            {renderCheckboxItem({
              label: 'Completed',
              checked: !props.hideCompleted,
              icon: <CompletedIcon />,
              onClick: props.onToggleHideCompleted,
            })}
            {renderCheckboxItem({
              label: 'Overdue',
              checked: props.showOverdue,
              icon: <OverdueIcon />,
              onClick: props.onToggleShowOverdue,
            })}
          </>
        )}
        <div className="mx-[24px] my-[10px] h-px bg-menu-divider" role="separator" />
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
