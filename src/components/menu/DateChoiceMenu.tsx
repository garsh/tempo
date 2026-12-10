import { useRef, type RefObject } from 'react';
import { Check, Cloud } from 'lucide-react';
import {
  dateChoiceMenuPosition,
  handleMenuArrowKeyDown,
  useAnchoredMenu,
  type ViewportBox,
} from './useAnchoredMenu';

export { dateChoiceMenuPosition, handleMenuArrowKeyDown, type ViewportBox };

export type DatePreset = 'today' | 'yesterday' | 'tomorrow' | 'none' | 'someday' | null;

interface DateChoiceMenuProps {
  open: boolean;
  anchorRef: RefObject<HTMLElement | null>;
  active: DatePreset;
  dateValue: string;
  mode?: 'due' | 'last_done' | 'first_open' | 'completed';
  allowNoDate?: boolean;
  allowSomeday?: boolean;
  maxDate?: string;
  onClose: () => void;
  onToday: () => void;
  onYesterday?: () => void;
  onTomorrow?: () => void;
  onNoDate?: () => void;
  onSomeday?: () => void;
  /** Approximate tasks: switch this menu to the past-only last-done picker. */
  onAlreadyDone?: () => void;
  onDatePicked: (value: string) => void;
}

const MENU_WIDTH = 196;

const row =
  'w-full h-[44px] flex items-center pl-[20px] pr-[16px] gap-3 text-left text-[17px] leading-none text-ink outline-none cursor-pointer hover:bg-hover focus-visible:bg-hover active:bg-hover';

export function DateChoiceMenu({
  open,
  anchorRef,
  active,
  dateValue,
  mode = 'due',
  allowNoDate = true,
  allowSomeday = false,
  maxDate,
  onClose,
  onToday,
  onYesterday,
  onTomorrow,
  onNoDate,
  onSomeday,
  onAlreadyDone,
  onDatePicked,
}: DateChoiceMenuProps) {
  const cardRef = useRef<HTMLDivElement>(null);
  const dateInputRef = useRef<HTMLInputElement>(null);
  const showSoonOption = Boolean(allowNoDate && onNoDate);
  const showSomedayOption = Boolean(allowSomeday && onSomeday);
  const showHorizonDivider = mode === 'due' && (showSoonOption || showSomedayOption);
  const dueItemCount =
    2 + (onTomorrow ? 1 : 0) + (showSoonOption ? 1 : 0) + (showSomedayOption ? 1 : 0);
  const itemCount =
    mode === 'last_done' || mode === 'completed'
      ? 3
      : mode === 'first_open'
        ? 5
        : dueItemCount;
  const menuHeight = 44 * itemCount + 19 + (showHorizonDivider ? 13 : 0);
  const pos = useAnchoredMenu({
    open,
    anchorRef,
    cardRef,
    menuHeight,
    menuWidth: MENU_WIDTH,
    onClose,
  });

  if (!open) return null;

  const choose = (fn?: () => void) => () => {
    fn?.();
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
    <div className="fixed inset-0 z-[70]" onClick={onClose} data-testid="date-choice-menu-layer">
      <div
        ref={cardRef}
        role="menu"
        id="date-choice-menu"
        aria-label={
          mode === 'last_done'
            ? 'Choose last done date'
            : mode === 'first_open'
              ? 'Choose when it starts'
              : mode === 'completed'
                ? 'Choose completed date'
                : 'Choose a date'
        }
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => handleMenuArrowKeyDown(e, cardRef.current)}
        className="absolute w-[196px] rounded-[16px] bg-menu pt-[10px] pb-[9px] shadow-[0_6px_28px_var(--shadow-color),0_1px_4px_var(--shadow-color)]"
        style={{ top: pos.top, left: pos.left }}
      >
        {mode === 'first_open' ? (
          <>
            <button
              type="button"
              role="menuitemradio"
              aria-checked={active === 'today'}
              className={row}
              onClick={choose(onToday)}
            >
              Today
              {active === 'today' && <Check className="ml-auto h-4 w-4 shrink-0 text-accent" strokeWidth={2.5} />}
            </button>
            <button
              type="button"
              role="menuitemradio"
              aria-checked={active === 'tomorrow'}
              className={row}
              onClick={choose(onTomorrow)}
            >
              Tomorrow
              {active === 'tomorrow' && <Check className="ml-auto h-4 w-4 shrink-0 text-accent" strokeWidth={2.5} />}
            </button>
            <button type="button" role="menuitem" className={row} onClick={openDatePicker}>
              Select
            </button>
            <button
              type="button"
              role="menuitemradio"
              aria-checked={active === 'none'}
              className={row}
              onClick={choose(onNoDate)}
            >
              No start date
              {active === 'none' && <Check className="ml-auto h-4 w-4 shrink-0 text-accent" strokeWidth={2.5} />}
            </button>
            <button type="button" role="menuitem" className={row} onClick={() => onAlreadyDone?.()}>
              Already done
            </button>
          </>
        ) : mode === 'last_done' ? (
          <>
            <button
              type="button"
              role="menuitemradio"
              aria-checked={active === 'none'}
              className={row}
              onClick={choose(onNoDate)}
            >
              Not done yet
              {active === 'none' && <Check className="ml-auto h-4 w-4 shrink-0 text-accent" strokeWidth={2.5} />}
            </button>
            <button
              type="button"
              role="menuitemradio"
              aria-checked={active === 'today'}
              className={row}
              onClick={choose(onToday)}
            >
              Today
              {active === 'today' && <Check className="ml-auto h-4 w-4 shrink-0 text-accent" strokeWidth={2.5} />}
            </button>
            <button
              type="button"
              role="menuitem"
              className={row}
              onClick={openDatePicker}
            >
              Select
            </button>
          </>
        ) : mode === 'completed' ? (
          <>
            <button
              type="button"
              role="menuitemradio"
              aria-checked={active === 'today'}
              className={row}
              onClick={choose(onToday)}
            >
              Today
              {active === 'today' && <Check className="ml-auto h-4 w-4 shrink-0 text-accent" strokeWidth={2.5} />}
            </button>
            <button
              type="button"
              role="menuitemradio"
              aria-checked={active === 'yesterday'}
              className={row}
              onClick={choose(onYesterday)}
            >
              Yesterday
              {active === 'yesterday' && <Check className="ml-auto h-4 w-4 shrink-0 text-accent" strokeWidth={2.5} />}
            </button>
            <button
              type="button"
              role="menuitem"
              className={row}
              onClick={openDatePicker}
            >
              Select
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              role="menuitemradio"
              aria-checked={active === 'today'}
              className={row}
              onClick={choose(onToday)}
            >
              Today
              {active === 'today' && <Check className="ml-auto h-4 w-4 shrink-0 text-accent" strokeWidth={2.5} />}
            </button>
            {onTomorrow && (
              <button
                type="button"
                role="menuitemradio"
                aria-checked={active === 'tomorrow'}
                className={row}
                onClick={choose(onTomorrow)}
              >
                Tomorrow
                {active === 'tomorrow' && <Check className="ml-auto h-4 w-4 shrink-0 text-accent" strokeWidth={2.5} />}
              </button>
            )}
            <button
              type="button"
              role="menuitem"
              className={row}
              onClick={openDatePicker}
            >
              Select
            </button>
            {showHorizonDivider && (
              <div className="mx-[16px] my-[6px] h-px bg-menu-divider" role="separator" />
            )}
            {showSoonOption && (
              <button
                type="button"
                role="menuitemradio"
                aria-checked={active === 'none'}
                className={row}
                onClick={choose(onNoDate)}
              >
                Soon
                {active === 'none' && <Check className="ml-auto h-4 w-4 shrink-0 text-accent" strokeWidth={2.5} />}
              </button>
            )}
            {showSomedayOption && (
              <button
                type="button"
                role="menuitemradio"
                aria-checked={active === 'someday'}
                className={row}
                onClick={choose(onSomeday)}
              >
                <Cloud className="h-4 w-4 shrink-0 text-secondary" strokeWidth={2} />
                <span>Someday</span>
                {active === 'someday' && <Check className="ml-auto h-4 w-4 shrink-0 text-accent" strokeWidth={2.5} />}
              </button>
            )}
          </>
        )}
        <input
          ref={dateInputRef}
          type="date"
          aria-label="Select"
          tabIndex={-1}
          value={dateValue}
          max={mode === 'last_done' || mode === 'completed' ? maxDate : undefined}
          onChange={(e) => {
            if (!e.target.value) return;
            onDatePicked(e.target.value);
            onClose();
          }}
          className="sr-only"
        />
      </div>
    </div>
  );
}
