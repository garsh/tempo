import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { useLatest } from '../hooks/useLatest';
import { ArrowLeft, BellOff, Moon } from 'lucide-react';
import type { Task } from '../types/task';
import { parseDate } from '../domain/dateUtils';
import {
  getNextUncompletedOccurrenceDate,
  isRecurrenceFinished,
  projectTaskForDate,
} from '../domain/fixedRecurrence';
import {
  isAnnualWindow,
  isFixedRecurring,
  isFixedTaskActivelySnoozed,
  isWindowPeriodic,
} from '../domain/taskPredicates';
import {
  formatFixedRecurringListSubtitle,
  formatFixedSnoozedSubtitle,
  formatRecurringDueSubtitle,
  formatRecurringListSubtitle,
} from '../domain/recurrenceLabels';
import { getWindowProgress, isWindowStopped } from '../domain/windowProgress';
import { sortRecurringByDueProximity, type RecurringSortEntry } from '../domain/sorting';
import { useTodayKey } from '../hooks/useTodayKey';
import { TaskCard } from './taskCard/TaskCard';
import { SnoozeChoiceMenu } from './menu/SnoozeChoiceMenu';

type RecurringFilter = 'all' | 'due' | 'fixed' | 'approx' | 'annual' | 'snoozed';

const BASE_FILTER_OPTIONS: ReadonlyArray<{ id: Exclude<RecurringFilter, 'snoozed'>; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'due', label: 'Due' },
  { id: 'fixed', label: 'Fixed' },
  { id: 'approx', label: 'Approx' },
  { id: 'annual', label: 'Yearly' },
];

interface RecurringTasksViewProps {
  tasks: Task[];
  showDetails: boolean;
  embedded?: boolean;
  compactHeader?: boolean;
  headerLeft?: ReactNode;
  headerRight?: ReactNode;
  selectedTaskId?: string | null;
  onClose?: () => void;
  onComplete: (id: string, dateStr?: string) => void;
  onUncomplete?: (id: string, dateStr?: string) => void;
  onEdit: (task: Task) => void;
  onDelete: (id: string) => void;
  onRequestChangeDate?: (task: Task, anchorRect?: DOMRect) => void;
  onRequestLogDate?: (task: Task, anchorRect?: DOMRect) => void;
  onRequestSnooze?: (task: Task, anchorRect?: DOMRect) => void;
  onRequestSkipOccurrence?: (task: Task) => void;
  onRequestDelete?: (task: Task) => void;
  onSnoozeAllRecurring?: (dateStr: string) => void;
  onUnsnoozeAll?: () => void;
}

/**
 * Full-screen management view opened from the navigation drawer or desktop sidebar.
 * Lists all active recurring tasks (Approximate min–max windows, Annual Time of Year windows,
 * and Fixed Interval schedules) in a unified flat list ordered by closeness to being due.
 */
export function RecurringTasksView({
  tasks,
  showDetails,
  embedded = false,
  compactHeader = false,
  headerLeft,
  headerRight,
  selectedTaskId = null,
  onClose,
  onComplete,
  onUncomplete,
  onEdit,
  onDelete,
  onRequestChangeDate,
  onRequestLogDate,
  onRequestSnooze,
  onRequestSkipOccurrence,
  onRequestDelete,
  onSnoozeAllRecurring,
  onUnsnoozeAll,
}: RecurringTasksViewProps) {
  const [filter, setFilter] = useState<RecurringFilter>('all');
  const [snoozeAllAnchor, setSnoozeAllAnchor] = useState<DOMRect | null>(null);
  const todayKey = useTodayKey();

  const { entries, snoozedIds } = useMemo(() => {
    const now = parseDate(todayKey);
    const items: RecurringSortEntry[] = [];
    const snoozedSet = new Set<string>();

    for (const t of tasks) {
      if (t.deletedAt || !t.recurrence) continue;
      if (isWindowPeriodic(t)) {
        if (isWindowStopped(t, now)) continue;
        const progress = getWindowProgress(t, now);
        if (!progress || progress.stage === 'stopped') continue;
        if (progress.stage === 'snoozed') {
          snoozedSet.add(t.id);
        }
        items.push({
          kind: 'window',
          raw: t,
          progress,
          subtitle: formatRecurringListSubtitle(
            t,
            formatRecurringDueSubtitle(t, progress, now),
            now
          ),
        });
        continue;
      }
      if (isFixedRecurring(t) && !isRecurrenceFinished(t, now)) {
        const nextDate = getNextUncompletedOccurrenceDate(t, now);
        const projected = nextDate ? projectTaskForDate(t, nextDate) : { ...t, completedAt: null };
        const fixedSnoozed = isFixedTaskActivelySnoozed(t, todayKey);
        if (fixedSnoozed) {
          snoozedSet.add(t.id);
        }
        items.push({
          kind: 'fixed',
          raw: t,
          projected,
          nextDate,
          subtitle: fixedSnoozed
            ? formatFixedSnoozedSubtitle(t, now)
            : formatFixedRecurringListSubtitle(t, nextDate, now),
        });
      }
    }

    return {
      entries: sortRecurringByDueProximity(items, now),
      snoozedIds: snoozedSet,
    };
  }, [tasks, todayKey]);

  const snoozedCount = snoozedIds.size;
  const effectiveFilter: RecurringFilter =
    filter === 'snoozed' && snoozedCount === 0 ? 'all' : filter;

  const rawByIdRef = useLatest(new Map(entries.map((entry) => [entry.raw.id, entry.raw])));

  const handleDeleteRaw = useCallback(
    (task: Task) => {
      const rawById = rawByIdRef.current;
      onRequestDelete?.(rawById.get(task.id) ?? task);
    },
    [onRequestDelete, rawByIdRef]
  );

  const filteredEntries = useMemo(() => {
    if (effectiveFilter === 'all') return entries;
    return entries.filter((entry) => {
      if (effectiveFilter === 'snoozed') return snoozedIds.has(entry.raw.id);
      if (effectiveFilter === 'due') {
        if (entry.kind === 'window') {
          return entry.progress.visibleInCustom;
        }
        return !snoozedIds.has(entry.raw.id) && entry.nextDate != null && entry.nextDate <= todayKey;
      }
      if (effectiveFilter === 'fixed') return entry.kind === 'fixed';
      if (effectiveFilter === 'annual') return entry.kind === 'window' && isAnnualWindow(entry.raw);
      return entry.kind === 'window' && !isAnnualWindow(entry.raw);
    });
  }, [entries, effectiveFilter, snoozedIds, todayKey]);

  const filterOptions: ReadonlyArray<{ id: RecurringFilter; label: string }> = useMemo(() => {
    if (snoozedCount === 0) return BASE_FILTER_OPTIONS;
    return [
      ...BASE_FILTER_OPTIONS,
      { id: 'snoozed', label: `Snoozed (${snoozedCount})` },
    ];
  }, [snoozedCount]);

  const renderFilterPills = () => (
    <div className="flex items-center gap-1.5 min-w-0">
      <div
        role="group"
        aria-label="Filter recurring tasks"
        className="flex items-center gap-1 overflow-x-auto min-w-0"
      >
        {filterOptions.map((opt) => {
          const active = effectiveFilter === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              aria-pressed={active}
              onClick={() => setFilter(opt.id)}
              className={`shrink-0 whitespace-nowrap px-2.5 py-1 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                active
                  ? 'bg-accent-soft text-accent dark:text-blue-300'
                  : 'text-secondary hover:text-ink hover:bg-hover'
              }`}
            >
              {opt.label}
            </button>
          );
        })}
      </div>
      {onSnoozeAllRecurring && entries.length > 0 && (
        <button
          type="button"
          data-testid="snooze-all-recurring-btn"
          onClick={(e) => setSnoozeAllAnchor(e.currentTarget.getBoundingClientRect())}
          className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold text-indigo-600 dark:text-indigo-300 bg-indigo-500/10 hover:bg-indigo-500/20 transition-colors cursor-pointer whitespace-nowrap"
          title="Snooze all recurring tasks"
        >
          <Moon className="w-3.5 h-3.5" strokeWidth={2.2} />
          <span>Snooze all</span>
        </button>
      )}
    </div>
  );

  return (
    <>
      <header className="shrink-0 flex items-center justify-between gap-2 h-14 sm:h-16 compact-landscape:h-12 desktop:h-14 px-2.5 sm:px-5 bg-canvas desktop:bg-surface border-b border-line text-ink z-20">
        <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
          {headerLeft ??
            (!embedded && onClose ? (
              <button
                type="button"
                onClick={onClose}
                aria-label="Back"
                title="Back"
                className="shrink-0 w-9 h-9 sm:w-10 sm:h-10 compact-landscape:w-8 compact-landscape:h-8 flex items-center justify-center rounded-lg text-secondary hover:text-ink hover:bg-sidebar transition-colors cursor-pointer"
              >
                <ArrowLeft className="w-5 h-5" strokeWidth={2} />
              </button>
            ) : null)}
          <h1 className="text-[20px] sm:text-[22px] compact-landscape:text-[18px] desktop:text-[18px] font-bold tracking-tight text-ink truncate">
            Recurring
          </h1>
        </div>

        {(headerRight || (!compactHeader && entries.length > 0)) && (
          <div className="shrink-0 flex items-center gap-1 sm:gap-2 min-w-0">
            {!compactHeader && entries.length > 0 && renderFilterPills()}
            {headerRight}
          </div>
        )}
      </header>

      {compactHeader && entries.length > 0 && (
        <div className="shrink-0 px-2.5 sm:px-5 py-1.5 bg-canvas border-b border-line">
          {renderFilterPills()}
        </div>
      )}

      <div className="flex-1 flex min-h-0 relative">
        <main className="flex-1 min-w-0 flex flex-col min-h-0 bg-canvas desktop:bg-surface">
          <div
            data-task-scroll-container="true"
            className="flex-1 overflow-y-auto overscroll-y-contain scroll-stable min-h-0 px-3 sm:px-5 pt-2 pb-20"
          >
            <div className="max-w-3xl mx-auto w-full" data-testid="recurring-tasks-view">
              {snoozedCount > 0 && onUnsnoozeAll && (
                <div
                  data-testid="recurring-snoozed-banner"
                  className="mb-2 px-3 py-2 rounded-xl bg-indigo-500/10 border border-indigo-500/20 flex items-center justify-between gap-2 text-xs sm:text-sm"
                >
                  <span className="inline-flex items-center gap-1.5 font-medium text-ink">
                    <Moon className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                    <span>
                      {snoozedCount} {snoozedCount === 1 ? 'routine' : 'routines'} snoozed
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={onUnsnoozeAll}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg font-semibold text-indigo-600 dark:text-indigo-300 hover:bg-indigo-500/15 transition-colors cursor-pointer shrink-0"
                  >
                    <BellOff className="w-3.5 h-3.5" />
                    <span>Unsnooze all</span>
                  </button>
                </div>
              )}
              {entries.length === 0 ? (
                <p className="text-sm text-muted px-4 py-12 text-center">No active recurring tasks</p>
              ) : filteredEntries.length === 0 ? (
                <p className="text-sm text-muted px-4 py-12 text-center">
                  {effectiveFilter === 'due'
                    ? 'No recurring tasks currently due'
                    : 'No matching recurring tasks'}
                </p>
              ) : (
                filteredEntries.map((entry) =>
                  entry.kind === 'window' ? (
                    <TaskCard
                      key={entry.raw.id}
                      task={entry.raw}
                      selected={selectedTaskId === entry.raw.id}
                      showDetails={showDetails}
                      subtitle={entry.subtitle}
                      onSelect={onEdit}
                      onComplete={onComplete}
                      onUncomplete={onUncomplete}
                      onEdit={onEdit}
                      onDelete={onDelete}
                      onRequestLogDate={onRequestLogDate}
                      onRequestSnooze={onRequestSnooze}
                      onRequestDelete={onRequestDelete ? handleDeleteRaw : undefined}
                    />
                  ) : (
                    <TaskCard
                      key={entry.raw.id}
                      task={entry.projected}
                      selected={selectedTaskId === entry.raw.id}
                      showDetails={showDetails}
                      subtitle={entry.subtitle}
                      occurrenceDateStr={entry.nextDate ?? undefined}
                      onSelect={onEdit}
                      onComplete={onComplete}
                      onUncomplete={onUncomplete}
                      onEdit={onEdit}
                      onDelete={onDelete}
                      onRequestChangeDate={onRequestChangeDate}
                      onRequestSnooze={onRequestSnooze}
                      onRequestSkipOccurrence={onRequestSkipOccurrence}
                      onRequestDelete={onRequestDelete ? handleDeleteRaw : undefined}
                    />
                  )
                )
              )}
            </div>
          </div>
        </main>
      </div>
      <SnoozeChoiceMenu
        open={!!snoozeAllAnchor}
        anchorRect={snoozeAllAnchor}
        todayStr={todayKey}
        headerLabel={`Snooze ${entries.length} ${entries.length === 1 ? 'routine' : 'routines'} until`}
        onClose={() => setSnoozeAllAnchor(null)}
        onSelectDate={(dateStr) => onSnoozeAllRecurring?.(dateStr)}
      />
    </>
  );
}
