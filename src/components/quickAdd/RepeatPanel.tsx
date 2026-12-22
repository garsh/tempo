import type { RefObject } from 'react';
import { BellOff, Moon } from 'lucide-react';
import { formatShortSnoozeDate, parseDate } from '../../domain/dateUtils';
import type { RecurrenceType } from '../../types/task';
import { AnnualWindowFields, type AnnualWindowState } from './AnnualWindowFields';
import {
  ApproxRepeatFields,
  WindowEndAndHistoryFields,
  type ApproxRepeatState,
  type RepeatHistoryState,
} from './ApproxRepeatFields';
import {
  FixedRepeatFields,
  type EndRepeatState,
  type FixedRepeatState,
} from './FixedRepeatFields';

export interface RepeatPanelProps {
  recurrenceType: RecurrenceType;
  fixed: FixedRepeatState;
  approx: ApproxRepeatState;
  annual: AnnualWindowState;
  end: EndRepeatState;
  history: RepeatHistoryState;
  initialTaskId?: string;
  todayStr: string;
  historySectionRef: RefObject<HTMLDivElement | null>;
  onLogCompletionDate?: (taskId: string, dateStr: string) => Promise<void> | void;
  onRemoveCompletionTimestamp?: (taskId: string, timestamp: number) => Promise<void> | void;
  onUnskipOccurrence?: (taskId: string, dateStr: string) => Promise<void> | void;
  snoozedUntil?: string | null;
  onOpenSnoozeMenu?: (anchorRect: DOMRect) => void;
  onClearSnooze?: () => void;
}

/**
 * Recurrence editor panel rendered inside QuickAddSheet, dispatching to fixed-interval,
 * annual-window, or approximate min–max periodic field groups plus the snooze control.
 */
export function RepeatPanel({
  recurrenceType,
  fixed,
  approx,
  annual,
  end,
  history,
  initialTaskId,
  todayStr,
  historySectionRef,
  onLogCompletionDate,
  onRemoveCompletionTimestamp,
  onUnskipOccurrence,
  snoozedUntil,
  onOpenSnoozeMenu,
  onClearSnooze,
}: RepeatPanelProps) {
  return (
    <div className="px-4 pb-4 space-y-3.5 border-t border-line/80 pt-3">
      <div className="space-y-3.5 p-3.5 sm:p-4 rounded-2xl bg-sidebar/60 border border-line">
        {recurrenceType === 'fixed_interval' ? (
          <FixedRepeatFields
            fixed={fixed}
            end={end}
            initialTaskId={initialTaskId}
            onUnskipOccurrence={onUnskipOccurrence}
          />
        ) : (
          <>
            {recurrenceType === 'annual_window' ? (
              <AnnualWindowFields annual={annual} />
            ) : (
              <ApproxRepeatFields approx={approx} />
            )}
            <WindowEndAndHistoryFields
              recurrenceType={recurrenceType}
              end={end}
              history={history}
              initialTaskId={initialTaskId}
              todayStr={todayStr}
              historySectionRef={historySectionRef}
              onLogCompletionDate={onLogCompletionDate}
              onRemoveCompletionTimestamp={onRemoveCompletionTimestamp}
            />
          </>
        )}

        {initialTaskId && onOpenSnoozeMenu && (
          <div className="pt-2 border-t border-line/80 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Moon className="w-4 h-4 text-indigo-500 shrink-0" />
              <span className="text-sm font-semibold text-ink truncate">
                {snoozedUntil && snoozedUntil > todayStr
                  ? `Snoozed until ${formatShortSnoozeDate(snoozedUntil, parseDate(todayStr))}`
                  : 'Snooze'}
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                data-testid="repeat-panel-snooze-btn"
                onClick={(e) => onOpenSnoozeMenu(e.currentTarget.getBoundingClientRect())}
                className="px-2.5 py-1 rounded-lg text-xs sm:text-sm font-semibold text-indigo-600 dark:text-indigo-300 bg-indigo-500/10 hover:bg-indigo-500/20 transition-colors cursor-pointer"
              >
                {snoozedUntil && snoozedUntil > todayStr ? 'Change' : 'Snooze until…'}
              </button>
              {snoozedUntil && snoozedUntil > todayStr && onClearSnooze && (
                <button
                  type="button"
                  onClick={onClearSnooze}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs sm:text-sm font-semibold text-secondary hover:text-ink hover:bg-hover transition-colors cursor-pointer"
                >
                  <BellOff className="w-3.5 h-3.5" />
                  <span>Unsnooze</span>
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
