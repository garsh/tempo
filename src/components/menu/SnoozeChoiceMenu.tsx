import { useRef, type RefObject } from 'react';
import { BellOff, Check } from 'lucide-react';
import { addDays, formatDate, parseDate } from '../../domain/recurrence';
import { handleMenuArrowKeyDown, useAnchoredMenu } from './useAnchoredMenu';

export interface SnoozeChoiceMenuProps {
  open: boolean;
  anchorRef?: RefObject<HTMLElement | null>;
  anchorRect?: Pick<DOMRect, 'top' | 'bottom' | 'left'> | null;
  todayStr: string;
  minDate?: string;
  currentSnoozedUntil?: string | null;
  headerLabel?: string;
  onClose: () => void;
  onSelectDate: (dateStr: string) => void;
  onUnsnooze?: () => void;
}

const MENU_WIDTH = 212;

const row =
  'w-full h-[44px] flex items-center pl-[20px] pr-[16px] gap-3 text-left text-[17px] leading-none text-ink outline-none cursor-pointer hover:bg-hover focus-visible:bg-hover active:bg-hover';

/**
 * Anchored snooze duration menu offering Tomorrow, 1 week, 2 weeks, a native date picker, and Unsnooze.
 */
export function SnoozeChoiceMenu({
  open,
  anchorRef,
  anchorRect,
  todayStr,
  minDate,
  currentSnoozedUntil,
  headerLabel,
  onClose,
  onSelectDate,
  onUnsnooze,
}: SnoozeChoiceMenuProps) {
  const cardRef = useRef<HTMLDivElement>(null);
  const dateInputRef = useRef<HTMLInputElement>(null);

  const todayDate = parseDate(todayStr);
  const tomorrowStr = formatDate(addDays(todayDate, 1));
  const oneWeekStr = formatDate(addDays(todayDate, 7));
  const twoWeeksStr = formatDate(addDays(todayDate, 14));
  const effectiveMin = minDate && minDate > tomorrowStr ? minDate : tomorrowStr;

  const presets = [
    { id: 'tomorrow', label: 'Tomorrow', dateStr: tomorrowStr },
    { id: '1w', label: '1 week', dateStr: oneWeekStr },
    { id: '2w', label: '2 weeks', dateStr: twoWeeksStr },
  ].filter((p) => p.dateStr >= effectiveMin);

  const isActivelySnoozed = Boolean(
    currentSnoozedUntil && currentSnoozedUntil > todayStr && onUnsnooze
  );
  const itemCount = presets.length + 1 + (isActivelySnoozed ? 1 : 0);
  const headerHeight = headerLabel ? 30 : 0;
  const menuHeight = 44 * itemCount + 19 + headerHeight + (isActivelySnoozed ? 13 : 0);

  const pos = useAnchoredMenu({
    open,
    anchorRef,
    anchorRect,
    cardRef,
    menuHeight,
    menuWidth: MENU_WIDTH,
    onClose,
  });

  if (!open) return null;

  const choose = (fn: () => void) => () => {
    fn();
    onClose();
  };

  const openDatePicker = () => {
    const input = dateInputRef.current;
    if (!input) return;
    if (typeof input.showPicker === 'function') {
      try {
        input.showPicker();
        return;
      } catch {
        /* Fall back to focus + click when showPicker throws */
      }
    }
    input.focus({ preventScroll: true });
    input.click();
  };

  return (
    <div className="fixed inset-0 z-[70]" onClick={onClose} data-testid="snooze-choice-menu-layer">
      <div
        ref={cardRef}
        role="menu"
        id="snooze-choice-menu"
        aria-label={headerLabel || 'Snooze until'}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => handleMenuArrowKeyDown(e, cardRef.current)}
        className="absolute w-[212px] rounded-[16px] bg-menu pt-[10px] pb-[9px] shadow-[0_6px_28px_var(--shadow-color),0_1px_4px_var(--shadow-color)]"
        style={{ top: pos.top, left: pos.left }}
      >
        {headerLabel && (
          <div className="px-[20px] pb-1.5 text-[12px] font-semibold uppercase tracking-wide text-muted truncate">
            {headerLabel}
          </div>
        )}
        {presets.map((preset) => {
          const active = currentSnoozedUntil === preset.dateStr;
          return (
            <button
              key={preset.id}
              type="button"
              role="menuitemradio"
              aria-checked={active}
              className={row}
              onClick={choose(() => onSelectDate(preset.dateStr))}
            >
              <span>{preset.label}</span>
              {active && <Check className="ml-auto h-4 w-4 shrink-0 text-accent" strokeWidth={2.5} />}
            </button>
          );
        })}
        <button
          type="button"
          role="menuitem"
          className={row}
          onClick={openDatePicker}
        >
          Select date…
        </button>
        {isActivelySnoozed && (
          <>
            <div className="mx-[16px] my-[6px] h-px bg-menu-divider" role="separator" />
            <button
              type="button"
              role="menuitem"
              className={row}
              onClick={choose(() => onUnsnooze?.())}
            >
              <BellOff className="h-4 w-4 shrink-0 text-secondary" strokeWidth={2} />
              <span>Unsnooze</span>
            </button>
          </>
        )}
        <input
          ref={dateInputRef}
          type="date"
          aria-label="Select snooze date"
          data-testid="snooze-date-native-input"
          tabIndex={-1}
          min={effectiveMin}
          value={currentSnoozedUntil && currentSnoozedUntil >= effectiveMin ? currentSnoozedUntil : ''}
          onChange={(e) => {
            if (!e.target.value || e.target.value < effectiveMin) return;
            onSelectDate(e.target.value);
            onClose();
          }}
          className="sr-only"
        />
      </div>
    </div>
  );
}
