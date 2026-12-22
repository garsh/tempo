import { useCallback, useId, useMemo, useRef, useState } from 'react';
import { useLatest } from '../../hooks/useLatest';
import { useTodayKey } from '../../hooks/useTodayKey';
import { ArrowRight, Calendar, CalendarClock, RefreshCw, X } from 'lucide-react';
import type { Task } from '../../types/task';
import { addDays, formatDate, parseDate, startOfDay } from '../../domain/dateUtils';
import { isFixedRecurring } from '../../domain/taskPredicates';
import {
  analyzeRecurringDateMove,
  getDefaultRecurringMoveTargetDate,
  type RecurringMoveScope,
} from '../../domain/moveRecurring';
import { ModalDialog } from '../ui/ModalDialog';

export interface MoveRecurringDialogProps {
  isOpen: boolean;
  task: Task | null;
  fromDate: string | null;
  toDate?: string | null;
  textChanged?: boolean;
  today?: Date;
  onClose: () => void;
  onMoveOccurrence: (toDate: string) => Promise<void> | void;
  onMoveSeries: (toDate: string) => Promise<void> | void;
}

function formatShortDate(dateStr: string, includeYear: boolean): string {
  return parseDate(dateStr).toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    ...(includeYear ? { year: 'numeric' } : {}),
  });
}

/**
 * Native modal `<dialog>` for choosing the target date and whether moving a recurring task
 * affects only the selected occurrence (or completion) or the recurring schedule itself.
 */
export function MoveRecurringDialog({
  isOpen,
  task,
  fromDate,
  toDate,
  textChanged = false,
  today,
  onClose,
  onMoveOccurrence,
  onMoveSeries,
}: MoveRecurringDialogProps) {
  const headingId = useId();
  const scopeRadioName = useId();
  const dateInputId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const cancelBtnRef = useRef<HTMLButtonElement>(null);
  const isOpenRef = useLatest(isOpen);
  const todayKey = useTodayKey();

  const effectiveTodayStr = today ? formatDate(startOfDay(today)) : todayKey;
  const effectiveTodayDate = useMemo(() => parseDate(effectiveTodayStr), [effectiveTodayStr]);

  const appliedTaskKey = isOpen && task && fromDate ? `${task.id}|${fromDate}` : null;
  const appliedPropToDate = isOpen ? (toDate ?? null) : null;

  const [prevTaskKey, setPrevTaskKey] = useState<string | null>(null);
  const [prevPropToDate, setPrevPropToDate] = useState<string | null>(null);
  const [selectedDate, setSelectedDate] = useState<string>('');
  const [scope, setScope] = useState<RecurringMoveScope>('occurrence');
  const [isApplying, setIsApplying] = useState(false);

  if (appliedTaskKey !== prevTaskKey) {
    setPrevTaskKey(appliedTaskKey);
    setPrevPropToDate(appliedPropToDate);
    if (appliedTaskKey && fromDate) {
      setScope('occurrence');
      setSelectedDate(toDate ?? getDefaultRecurringMoveTargetDate(fromDate, effectiveTodayStr));
    }
  } else if (isOpen && appliedPropToDate !== prevPropToDate) {
    setPrevPropToDate(appliedPropToDate);
    if (fromDate) {
      setSelectedDate(toDate ?? getDefaultRecurringMoveTargetDate(fromDate, effectiveTodayStr));
    }
  }

  const handleOpen = useCallback(() => {
    setIsApplying(false);
  }, []);

  const handleClose = useCallback(() => {
    setIsApplying(false);
    onClose();
  }, [onClose]);

  const effectiveTargetDate =
    selectedDate || (fromDate ? getDefaultRecurringMoveTargetDate(fromDate, effectiveTodayStr) : '');

  const analysis = useMemo(() => {
    if (!task || !fromDate || !effectiveTargetDate || !isFixedRecurring(task) || !task.recurrence) {
      return null;
    }
    return analyzeRecurringDateMove(task, fromDate, effectiveTargetDate, effectiveTodayDate);
  }, [task, fromDate, effectiveTargetDate, effectiveTodayDate]);

  const datePresets = useMemo(() => {
    if (!fromDate) return [];
    const fromParsed = parseDate(fromDate);
    const tomorrowStr = formatDate(addDays(effectiveTodayDate, 1));
    const nextDayStr = formatDate(addDays(fromParsed, 1));
    const oneWeekStr = formatDate(addDays(fromParsed, 7));

    const candidates: Array<{ id: string; label: string; dateStr: string }> = [];
    if (fromDate !== effectiveTodayStr) {
      candidates.push({ id: 'today', label: 'Today', dateStr: effectiveTodayStr });
    }
    if (nextDayStr === tomorrowStr || fromDate < effectiveTodayStr) {
      candidates.push({ id: 'tomorrow', label: 'Tomorrow', dateStr: tomorrowStr });
    } else if (fromDate > effectiveTodayStr && nextDayStr !== tomorrowStr) {
      candidates.push({ id: 'next_day', label: 'Next day', dateStr: nextDayStr });
    }
    candidates.push({ id: '1w', label: '+1 week', dateStr: oneWeekStr });

    const seen = new Set<string>();
    return candidates.filter((preset) => {
      if (preset.dateStr === fromDate) return false;
      if (analysis?.isCompletedOccurrence && preset.dateStr > effectiveTodayStr) return false;
      if (seen.has(preset.dateStr)) return false;
      seen.add(preset.dateStr);
      return true;
    });
  }, [fromDate, effectiveTodayDate, effectiveTodayStr, analysis?.isCompletedOccurrence]);

  const includeYear = Boolean(
    fromDate && effectiveTargetDate && fromDate.slice(0, 4) !== effectiveTargetDate.slice(0, 4)
  );
  const fromLabel = fromDate ? formatShortDate(fromDate, includeYear) : '';
  const toLabel = effectiveTargetDate ? formatShortDate(effectiveTargetDate, includeYear) : '';
  const isSameDate = Boolean(fromDate && effectiveTargetDate === fromDate);
  const occurrenceDisabled = Boolean(
    analysis?.isCompletedOccurrence && !analysis.canMoveCompletedOccurrence
  );
  const canConfirm = Boolean(
    effectiveTargetDate &&
      fromDate &&
      !isSameDate &&
      !(scope === 'occurrence' && occurrenceDisabled)
  );

  const handleCancel = () => {
    if (isApplying) return;
    dialogRef.current?.close();
  };

  const handleChoose = async (action: () => Promise<void> | void) => {
    if (isApplying) return;
    setIsApplying(true);
    try {
      await action();
      if (isOpenRef.current && dialogRef.current?.open) {
        dialogRef.current.close();
      }
    } finally {
      setIsApplying(false);
    }
  };

  const confirmAction = () => {
    if (!canConfirm || isApplying || !effectiveTargetDate) return;
    void handleChoose(() =>
      scope === 'occurrence'
        ? onMoveOccurrence(effectiveTargetDate)
        : onMoveSeries(effectiveTargetDate)
    );
  };

  return (
    <ModalDialog
      ref={dialogRef}
      open={isOpen}
      keepMounted
      onOpen={handleOpen}
      onClose={handleClose}
      ariaLabelledBy={headingId}
      initialFocusRef={cancelBtnRef}
      className="m-auto p-0 w-[min(calc(100dvw-2rem),32rem)] compact-landscape:w-[min(calc(100dvw-2rem),40rem)] max-w-none max-h-[calc(100dvh-1.5rem)] bg-elevated border border-line rounded-3xl shadow-2xl text-ink overflow-y-auto"
    >
      {task && analysis && fromDate && effectiveTargetDate && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            confirmAction();
          }}
          className="p-6 sm:p-7 compact-landscape:p-4 space-y-5 compact-landscape:space-y-3"
        >
          {/* Header */}
          <div className="flex items-center justify-between pb-4 compact-landscape:pb-2.5 border-b border-line">
            <div className="flex items-center gap-3.5 min-w-0">
              <div className="p-3 rounded-2xl bg-accent/15 text-accent shrink-0">
                <RefreshCw className="w-6 h-6" />
              </div>
              <div className="min-w-0">
                <h2 id={headingId} className="text-xl sm:text-2xl font-bold text-ink truncate">
                  Move Recurring Task
                </h2>
                <p
                  className="text-sm sm:text-base text-secondary font-medium truncate"
                  title={task.title}
                >
                  {task.title}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={handleCancel}
              disabled={isApplying}
              aria-label="Close dialog"
              className="p-2 rounded-xl text-secondary hover:text-ink hover:bg-hover transition-colors cursor-pointer disabled:opacity-50"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Interactive Date Section */}
          <div className="p-4 compact-landscape:p-3 rounded-2xl bg-sidebar border border-line space-y-3 compact-landscape:space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="text-center flex-1 min-w-0">
                <span className="block text-[11px] uppercase font-bold text-muted tracking-wider mb-0.5">
                  From
                </span>
                <span className="text-base sm:text-lg font-bold text-ink block truncate">
                  {fromLabel}
                </span>
              </div>
              <ArrowRight className="w-5 h-5 text-muted mx-2 shrink-0" />
              <div className="text-center flex-1 min-w-0">
                <span className="block text-[11px] uppercase font-bold text-muted tracking-wider mb-0.5">
                  To
                </span>
                <span
                  className={`text-base sm:text-lg font-bold block truncate ${
                    isSameDate ? 'text-muted' : 'text-accent'
                  }`}
                >
                  {isSameDate ? 'Same date' : toLabel}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {datePresets.map((preset) => {
                const active = effectiveTargetDate === preset.dateStr;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    aria-pressed={active}
                    disabled={isApplying}
                    onClick={() => setSelectedDate(preset.dateStr)}
                    className={`px-3 py-1.5 rounded-xl text-sm font-semibold border transition-colors cursor-pointer disabled:opacity-50 ${
                      active
                        ? 'bg-accent text-white border-accent shadow-xs'
                        : 'bg-surface text-secondary border-line hover:text-ink hover:bg-hover'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
              <div className="flex items-center gap-2 ml-auto">
                <label htmlFor={dateInputId} className="sr-only">
                  New date
                </label>
                <input
                  id={dateInputId}
                  type="date"
                  aria-label="New date"
                  data-testid="move-recurring-date-input"
                  value={effectiveTargetDate}
                  max={analysis.isCompletedOccurrence ? effectiveTodayStr : undefined}
                  disabled={isApplying}
                  onChange={(e) => {
                    if (e.target.value) setSelectedDate(e.target.value);
                  }}
                  className="px-3 py-1.5 rounded-xl text-sm font-semibold bg-surface text-ink border border-line focus:outline-none focus:ring-2 focus:ring-accent/40 disabled:opacity-50"
                />
              </div>
            </div>
          </div>

          {/* Scope Choices */}
          <fieldset className="space-y-3 compact-landscape:space-y-0 compact-landscape:grid compact-landscape:grid-cols-2 compact-landscape:gap-2.5">
            <legend className="sr-only">Apply change to</legend>

            <label
              data-testid="move-occurrence-only-btn"
              className={`w-full text-left flex items-start gap-3.5 p-4 rounded-2xl border transition-colors ${
                occurrenceDisabled || isApplying
                  ? 'opacity-50 cursor-not-allowed bg-surface border-line'
                  : scope === 'occurrence'
                    ? 'border-accent bg-accent/5 ring-1 ring-accent/40 cursor-pointer'
                    : 'border-line bg-surface hover:bg-hover hover:border-accent/50 cursor-pointer'
              }`}
            >
              <input
                type="radio"
                name={scopeRadioName}
                value="occurrence"
                checked={scope === 'occurrence'}
                disabled={isApplying || occurrenceDisabled}
                onChange={() => setScope('occurrence')}
                className="sr-only"
              />
              <div className="p-2.5 rounded-xl bg-amber-500/15 text-amber-500 shrink-0 mt-0.5">
                <Calendar className="w-5 h-5" />
              </div>
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-base sm:text-lg font-bold text-ink">
                    {analysis.isCompletedOccurrence ? 'Move this completion' : 'Only this occurrence'}
                  </span>
                  <span
                    aria-hidden="true"
                    className={`w-4 h-4 rounded-full border-2 flex items-center justify-center shrink-0 ${
                      scope === 'occurrence' ? 'border-accent' : 'border-muted'
                    }`}
                  >
                    {scope === 'occurrence' && (
                      <span className="w-2 h-2 rounded-full bg-accent" />
                    )}
                  </span>
                </div>
                <p className="text-sm text-secondary leading-snug">
                  {isSameDate
                    ? 'Pick a different date to move this occurrence.'
                    : analysis.isCompletedOccurrence
                      ? analysis.canMoveCompletedOccurrence
                        ? `Move completion from ${fromLabel} to ${toLabel}. Repeats stay ${analysis.currentScheduleLabel}.`
                        : 'Completions cannot be moved to a future date.'
                      : `Move ${fromLabel} to ${toLabel}. Repeats stay ${analysis.currentScheduleLabel}.`}
                </p>
                {!isSameDate && analysis.hasCollisionOnTarget && (
                  <p className="text-xs font-medium text-amber-600 dark:text-amber-400">
                    Already scheduled on {toLabel} — this will combine with that occurrence.
                  </p>
                )}
                {textChanged && (
                  <p className="text-xs text-muted">
                    Title and notes changes will apply to the recurring task.
                  </p>
                )}
              </div>
            </label>

            <label
              data-testid="move-recurring-series-btn"
              className={`w-full text-left flex items-start gap-3.5 p-4 rounded-2xl border transition-colors ${
                isApplying
                  ? 'opacity-50 cursor-not-allowed bg-surface border-line'
                  : scope === 'series'
                    ? 'border-accent bg-accent/5 ring-1 ring-accent/40 cursor-pointer'
                    : 'border-line bg-surface hover:bg-hover hover:border-accent/50 cursor-pointer'
              }`}
            >
              <input
                type="radio"
                name={scopeRadioName}
                value="series"
                checked={scope === 'series'}
                disabled={isApplying}
                onChange={() => setScope('series')}
                className="sr-only"
              />
              <div className="p-2.5 rounded-xl bg-accent/15 text-accent shrink-0 mt-0.5">
                <CalendarClock className="w-5 h-5" />
              </div>
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-base sm:text-lg font-bold text-ink">
                    Move recurring task
                  </span>
                  <span
                    aria-hidden="true"
                    className={`w-4 h-4 rounded-full border-2 flex items-center justify-center shrink-0 ${
                      scope === 'series' ? 'border-accent' : 'border-muted'
                    }`}
                  >
                    {scope === 'series' && (
                      <span className="w-2 h-2 rounded-full bg-accent" />
                    )}
                  </span>
                </div>
                <p className="text-sm text-secondary leading-snug">
                  {isSameDate
                    ? 'Pick a different date to shift the recurring schedule.'
                    : analysis.isDaily
                      ? `Start daily schedule on ${toLabel}. Past occurrences stay in history.`
                      : `Change schedule to ${analysis.nextScheduleLabel}, starting ${toLabel}. Past occurrences stay in history.`}
                </p>
                {!isSameDate && analysis.endDateExtendedTo && (
                  <p className="text-xs font-medium text-accent">
                    End date extends to {analysis.endDateExtendedTo}.
                  </p>
                )}
              </div>
            </label>
          </fieldset>

          {/* Footer */}
          <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-line">
            <button
              ref={cancelBtnRef}
              type="button"
              autoFocus
              disabled={isApplying}
              onClick={handleCancel}
              className="px-5 py-2.5 text-base font-semibold text-secondary hover:text-ink hover:bg-hover rounded-2xl transition-colors cursor-pointer disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              data-testid="move-recurring-confirm-btn"
              disabled={!canConfirm || isApplying}
              onClick={confirmAction}
              className="px-5 py-2.5 text-base font-bold rounded-2xl bg-accent hover:bg-accent-hover text-white shadow-sm transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {scope === 'occurrence'
                ? analysis.isCompletedOccurrence
                  ? 'Move completion'
                  : 'Move occurrence'
                : 'Move recurring task'}
            </button>
          </div>
        </form>
      )}
    </ModalDialog>
  );
}

export default MoveRecurringDialog;
