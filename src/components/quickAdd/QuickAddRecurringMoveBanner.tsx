import { parseDate } from '../../domain/dateUtils';
import type { RecurringMoveScope } from '../../domain/moveRecurring';

interface RecurringMoveBannerAnalysis {
  currentScheduleLabel: string;
  nextScheduleLabel: string;
  isDaily: boolean;
  hasCollisionOnTarget: boolean;
  endDateExtendedTo: string | null;
}

export function QuickAddRecurringMoveBanner({
  initialFromDate,
  targetDatePart,
  moveScope,
  setMoveScope,
  analysis,
  recurringTextChanged,
}: {
  initialFromDate: string;
  targetDatePart: string;
  moveScope: RecurringMoveScope;
  setMoveScope: (scope: RecurringMoveScope) => void;
  analysis: RecurringMoveBannerAnalysis;
  recurringTextChanged: boolean;
}) {
  const includeYear = initialFromDate.slice(0, 4) !== targetDatePart.slice(0, 4);
  const formatMoveDate = (dateStr: string) =>
    parseDate(dateStr).toLocaleDateString(undefined, {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      ...(includeYear ? { year: 'numeric' } : {}),
    });
  const fromLabel = formatMoveDate(initialFromDate);
  const toLabel = formatMoveDate(targetDatePart);

  return (
    <div
      data-testid="quick-add-recurring-move-banner"
      className="mx-4 mb-2 p-2.5 rounded-xl bg-sidebar border border-line space-y-2 text-xs sm:text-sm"
    >
      <div
        role="radiogroup"
        aria-label="Apply date change to"
        className="grid grid-cols-2 p-0.5 rounded-xl bg-surface border border-line"
      >
        <button
          type="button"
          role="radio"
          aria-checked={moveScope === 'occurrence'}
          onClick={() => setMoveScope('occurrence')}
          className={`px-2.5 py-1.5 rounded-[10px] text-xs font-semibold transition-colors cursor-pointer ${
            moveScope === 'occurrence'
              ? 'bg-accent text-white shadow-xs'
              : 'text-secondary hover:text-ink'
          }`}
        >
          Only this occurrence
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={moveScope === 'series'}
          onClick={() => setMoveScope('series')}
          className={`px-2.5 py-1.5 rounded-[10px] text-xs font-semibold transition-colors cursor-pointer ${
            moveScope === 'series' ? 'bg-accent text-white shadow-xs' : 'text-secondary hover:text-ink'
          }`}
        >
          Move recurring task
        </button>
      </div>
      <p className="text-xs text-secondary leading-snug">
        {moveScope === 'occurrence'
          ? `Move ${fromLabel} to ${toLabel}. Repeats stay ${analysis.currentScheduleLabel}.`
          : analysis.isDaily
            ? `Start daily schedule on ${toLabel}. Past occurrences stay in history.`
            : `Change schedule to ${analysis.nextScheduleLabel}, starting ${toLabel}. Past occurrences stay in history.`}
      </p>
      {moveScope === 'occurrence' && analysis.hasCollisionOnTarget && (
        <p className="text-xs font-medium text-amber-600 dark:text-amber-400">
          Already scheduled on {toLabel} — this will combine with that occurrence.
        </p>
      )}
      {moveScope === 'series' && analysis.endDateExtendedTo && (
        <p className="text-xs font-medium text-accent">
          End date extends to {analysis.endDateExtendedTo}.
        </p>
      )}
      {moveScope === 'occurrence' && recurringTextChanged && (
        <p className="text-xs text-muted">
          Title and notes changes will apply to the recurring task.
        </p>
      )}
    </div>
  );
}
