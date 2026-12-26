import { useRef, type RefObject } from 'react';
import { Calendar, CalendarCheck, CalendarOff, Check, Inbox } from 'lucide-react';
import { DawnIcon } from '../ui/DawnIcon';
import type { RecurringMoveScope } from '../../domain/moveRecurring';
import { openNativeDateInput } from '../ui/openNativeDateInput';
import { handleMenuArrowKeyDown, useAnchoredMenu } from './useAnchoredMenu';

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
  recurringMoveScope?: RecurringMoveScope;
  onRecurringMoveScopeChange?: (scope: RecurringMoveScope) => void;
}

const MENU_WIDTH = 212;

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
  recurringMoveScope,
  onRecurringMoveScopeChange,
}: DateChoiceMenuProps) {
  const cardRef = useRef<HTMLDivElement>(null);
  const dateInputRef = useRef<HTMLInputElement>(null);
  const showSoonOption = Boolean(allowNoDate && onNoDate);
  const showSomedayOption = Boolean(allowSomeday && onSomeday);
  const showHorizonDivider = mode === 'due' && (showSoonOption || showSomedayOption);
  const showRecurringScope = Boolean(
    mode === 'due' && recurringMoveScope && onRecurringMoveScopeChange
  );
  const effectiveMax = mode === 'last_done' || mode === 'completed' ? maxDate : undefined;
  const dueItemCount =
    2 + (onTomorrow ? 1 : 0) + (showSoonOption ? 1 : 0) + (showSomedayOption ? 1 : 0);
  const itemCount =
    mode === 'last_done' || mode === 'completed'
      ? 3
      : mode === 'first_open'
        ? 5
        : dueItemCount;
  const menuWidth = showRecurringScope ? 236 : MENU_WIDTH;
  const menuHeight =
    44 * itemCount + 19 + (showHorizonDivider ? 13 : 0) + (showRecurringScope ? 48 : 0);
  const pos = useAnchoredMenu({
    open,
    anchorRef,
    cardRef,
    menuHeight,
    menuWidth,
    onClose,
  });

  if (!open) return null;

  const choose = (fn?: () => void) => () => {
    fn?.();
    onClose();
  };

  const openDatePicker = () => {
    openNativeDateInput(dateInputRef.current);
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
        className="absolute rounded-[16px] bg-menu pt-[10px] pb-[9px] shadow-[0_6px_28px_var(--shadow-color),0_1px_4px_var(--shadow-color)]"
        style={{ top: pos.top, left: pos.left, width: `${menuWidth}px` }}
      >
        {showRecurringScope && (
          <div className="px-2.5 pt-0.5 pb-2 mb-1 border-b border-menu-divider">
            <div
              role="radiogroup"
              aria-label="Apply date change to"
              data-testid="date-menu-recurring-scope"
              className="grid grid-cols-2 p-0.5 rounded-xl bg-sidebar border border-line"
            >
              <button
                type="button"
                role="radio"
                aria-checked={recurringMoveScope === 'occurrence'}
                onClick={() => onRecurringMoveScopeChange?.('occurrence')}
                className={`px-2 py-1.5 rounded-[10px] text-[12px] font-semibold leading-tight transition-colors cursor-pointer ${
                  recurringMoveScope === 'occurrence'
                    ? 'bg-accent text-white shadow-xs'
                    : 'text-secondary hover:text-ink'
                }`}
              >
                This occurrence
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={recurringMoveScope === 'series'}
                onClick={() => onRecurringMoveScopeChange?.('series')}
                className={`px-2 py-1.5 rounded-[10px] text-[12px] font-semibold leading-tight transition-colors cursor-pointer ${
                  recurringMoveScope === 'series'
                    ? 'bg-accent text-white shadow-xs'
                    : 'text-secondary hover:text-ink'
                }`}
              >
                Whole series
              </button>
            </div>
          </div>
        )}
        {mode === 'first_open' ? (
          <>
            <button
              type="button"
              role="menuitemradio"
              aria-checked={active === 'today'}
              className={row}
              onClick={choose(onToday)}
            >
              <Calendar className="h-4 w-4 shrink-0 text-secondary" strokeWidth={2} aria-hidden="true" />
              <span>Today</span>
              {active === 'today' && <Check className="ml-auto h-4 w-4 shrink-0 text-accent" strokeWidth={2.5} />}
            </button>
            <button
              type="button"
              role="menuitemradio"
              aria-checked={active === 'tomorrow'}
              className={row}
              onClick={choose(onTomorrow)}
            >
              <Calendar className="h-4 w-4 shrink-0 text-secondary" strokeWidth={2} aria-hidden="true" />
              <span>Tomorrow</span>
              {active === 'tomorrow' && <Check className="ml-auto h-4 w-4 shrink-0 text-accent" strokeWidth={2.5} />}
            </button>
            <button type="button" role="menuitem" className={row} onClick={openDatePicker}>
              <Calendar className="h-4 w-4 shrink-0 text-secondary" strokeWidth={2} aria-hidden="true" />
              <span>Select</span>
            </button>
            <button
              type="button"
              role="menuitemradio"
              aria-checked={active === 'none'}
              className={row}
              onClick={choose(onNoDate)}
            >
              <CalendarOff className="h-4 w-4 shrink-0 text-secondary" strokeWidth={2} aria-hidden="true" />
              <span>No start date</span>
              {active === 'none' && <Check className="ml-auto h-4 w-4 shrink-0 text-accent" strokeWidth={2.5} />}
            </button>
            <button type="button" role="menuitem" className={row} onClick={() => onAlreadyDone?.()}>
              <CalendarCheck className="h-4 w-4 shrink-0 text-secondary" strokeWidth={2} aria-hidden="true" />
              <span>Already done</span>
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
              <CalendarOff className="h-4 w-4 shrink-0 text-secondary" strokeWidth={2} aria-hidden="true" />
              <span>Not done yet</span>
              {active === 'none' && <Check className="ml-auto h-4 w-4 shrink-0 text-accent" strokeWidth={2.5} />}
            </button>
            <button
              type="button"
              role="menuitemradio"
              aria-checked={active === 'today'}
              className={row}
              onClick={choose(onToday)}
            >
              <Calendar className="h-4 w-4 shrink-0 text-secondary" strokeWidth={2} aria-hidden="true" />
              <span>Today</span>
              {active === 'today' && <Check className="ml-auto h-4 w-4 shrink-0 text-accent" strokeWidth={2.5} />}
            </button>
            <button
              type="button"
              role="menuitem"
              className={row}
              onClick={openDatePicker}
            >
              <Calendar className="h-4 w-4 shrink-0 text-secondary" strokeWidth={2} aria-hidden="true" />
              <span>Select</span>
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
              <Calendar className="h-4 w-4 shrink-0 text-secondary" strokeWidth={2} aria-hidden="true" />
              <span>Today</span>
              {active === 'today' && <Check className="ml-auto h-4 w-4 shrink-0 text-accent" strokeWidth={2.5} />}
            </button>
            <button
              type="button"
              role="menuitemradio"
              aria-checked={active === 'yesterday'}
              className={row}
              onClick={choose(onYesterday)}
            >
              <Calendar className="h-4 w-4 shrink-0 text-secondary" strokeWidth={2} aria-hidden="true" />
              <span>Yesterday</span>
              {active === 'yesterday' && <Check className="ml-auto h-4 w-4 shrink-0 text-accent" strokeWidth={2.5} />}
            </button>
            <button
              type="button"
              role="menuitem"
              className={row}
              onClick={openDatePicker}
            >
              <Calendar className="h-4 w-4 shrink-0 text-secondary" strokeWidth={2} aria-hidden="true" />
              <span>Select</span>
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
              <Calendar className="h-4 w-4 shrink-0 text-secondary" strokeWidth={2} aria-hidden="true" />
              <span>Today</span>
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
                <Calendar className="h-4 w-4 shrink-0 text-secondary" strokeWidth={2} aria-hidden="true" />
                <span>Tomorrow</span>
                {active === 'tomorrow' && <Check className="ml-auto h-4 w-4 shrink-0 text-accent" strokeWidth={2.5} />}
              </button>
            )}
            <button
              type="button"
              role="menuitem"
              className={row}
              onClick={openDatePicker}
            >
              <Calendar className="h-4 w-4 shrink-0 text-secondary" strokeWidth={2} aria-hidden="true" />
              <span>Select</span>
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
                <Inbox className="h-4 w-4 shrink-0 text-secondary" strokeWidth={2} aria-hidden="true" />
                <span>Soon</span>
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
                <DawnIcon className="h-4 w-4 shrink-0 text-secondary" strokeWidth={2} />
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
          max={effectiveMax}
          onChange={(e) => {
            if (!e.target.value || (effectiveMax && e.target.value > effectiveMax)) return;
            onDatePicked(e.target.value);
            onClose();
          }}
          className="sr-only"
        />
      </div>
    </div>
  );
}
