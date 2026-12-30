import { Fragment, memo, useEffect, useId, useMemo, useState } from 'react';
import type { Task, TaskUrgency } from '../../types/task';
import { getDueDatePart, getTaskUrgency, parseDate } from '../../domain/dateUtils';
import {
  isCompleted,
  isFixedRecurring,
  isFixedTaskActivelySnoozed,
  isRecurring,
  isSomedayTask,
  isWindowPeriodic,
} from '../../domain/taskPredicates';
import { getWindowProgress } from '../../domain/windowProgress';
import { splitTextWithLinks } from '../../domain/linkify';
import { splitHighlightSegments } from '../../domain/searchText';
import { useTodayKey } from '../../hooks/useTodayKey';
import {
  ArrowUpRight,
  Calendar,
  Check,
  GripVertical,
  Moon,
  RefreshCw,
  SkipForward,
  Trash2,
} from 'lucide-react';
import { RadialProgressRingWithTooltip } from '../RadialProgressRing';
import { SwipeActionButton } from './SwipeActionButton';
import {
  SWIPE_DRAWER_WIDTH_WITHOUT_SKIP,
  SWIPE_DRAWER_WIDTH_WITH_SKIP,
  SWIPE_DRAWER_WIDTH_WITH_SNOOZE,
  SWIPE_EASE,
  useTaskCardSwipe,
} from './useTaskCardSwipe';

interface TaskCardProps {
  task: Task;
  selected?: boolean;
  onComplete: (id: string, dateStr?: string) => void;
  onUncomplete?: (id: string, dateStr?: string) => void;
  onSelect?: (task: Task) => void;
  onEdit?: (task: Task) => void;
  onDelete?: (id: string) => void;
  /** ⋮ › Show Details: displays full wrapped descriptions (and wraps subtitles) under the title. */
  showDetails?: boolean;
  /** Optional metadata subtitle (e.g., recurrence label in Recurring view). */
  subtitle?: string;
  /** Search match snippet overriding `showDetails` preview when provided. */
  notesSnippet?: string;
  /** Occurrence calendar date (YYYY-MM-DD) when rendered inside a specific Calendar date section. */
  occurrenceDateStr?: string;
  /** Future date (YYYY-MM-DD) when previewing a window-periodic task's upcoming cycle. */
  previewDateStr?: string;
  /** Normalized search tokens highlighted inside title and notes preview. */
  highlightTokens?: string[];
  /** Drag-to-reorder support. Uses a long press on the row, or mouse drag via the grip handle. */
  reorderEnabled?: boolean;
  isDragging?: boolean;
  isSettling?: boolean;
  isDragActive?: boolean;
  dragOffsetY?: number;
  shiftY?: number;
  attachRow?: (el: HTMLDivElement | null) => void;
  onRowPointerDown?: (e: React.PointerEvent<HTMLDivElement>) => void;
  onRowClickCapture?: (e: React.MouseEvent<HTMLDivElement>) => void;
  onRowContextMenu?: (e: React.MouseEvent<HTMLDivElement>) => void;
  /** Swipe action triggers */
  onMoveToSoon?: (task: Task) => void;
  onRequestChangeDate?: (task: Task, anchorRect?: DOMRect) => void;
  onRequestLogDate?: (task: Task, anchorRect?: DOMRect) => void;
  onRequestSnooze?: (task: Task, anchorRect?: DOMRect) => void;
  onRequestSkipOccurrence?: (task: Task) => void;
  onRequestDelete?: (task: Task) => void;
  isSwipedOpen?: boolean;
  onSwipeChange?: (taskId: string, isOpen: boolean) => void;
}

function dueTextClass(urgency: string): string {
  if (urgency === 'overdue') return 'text-overdue';
  if (urgency === 'due_today') return 'text-accent';
  return 'text-secondary';
}

function formatRowDue(dueAt: string | null | undefined, urgency: TaskUrgency): string | null {
  if (!dueAt) return null;
  if (urgency === 'due_today') return 'Today';
  const datePart = getDueDatePart(dueAt);
  if (urgency === 'overdue') {
    return datePart || 'Overdue';
  }
  return datePart;
}

function renderHighlighted(text: string, tokens?: string[]) {
  if (!tokens || tokens.length === 0) return text;
  const segments = splitHighlightSegments(text, tokens);
  if (segments.length === 1 && !segments[0].highlighted) return text;
  return segments.map((seg, idx) =>
    seg.highlighted ? (
      <mark key={idx} className="search-mark">
        {seg.text}
      </mark>
    ) : (
      seg.text
    )
  );
}

function renderLinkedText(text: string, tokens?: string[]) {
  const linkSegments = splitTextWithLinks(text);
  if (linkSegments.length === 1 && linkSegments[0].type === 'text') {
    return renderHighlighted(text, tokens);
  }
  return linkSegments.map((seg, idx) =>
    seg.type === 'link' && seg.href ? (
      <a
        key={idx}
        href={seg.href}
        target="_blank"
        rel="noopener noreferrer"
        onClick={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
        onTouchStart={(e) => e.stopPropagation()}
        className="text-accent underline decoration-accent/50 hover:decoration-accent underline-offset-2 break-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded-xs"
      >
        {renderHighlighted(seg.text, tokens)}
      </a>
    ) : (
      <Fragment key={idx}>{renderHighlighted(seg.text, tokens)}</Fragment>
    )
  );
}

const TaskCardComponent: React.FC<TaskCardProps> = ({
  task,
  selected = false,
  onComplete,
  onUncomplete,
  onSelect,
  onEdit,
  onDelete,
  showDetails = false,
  subtitle,
  notesSnippet,
  occurrenceDateStr,
  previewDateStr,
  highlightTokens,
  reorderEnabled = false,
  isDragging = false,
  isSettling = false,
  isDragActive = false,
  dragOffsetY = 0,
  shiftY = 0,
  attachRow,
  onRowPointerDown,
  onRowClickCapture,
  onRowContextMenu,
  onMoveToSoon,
  onRequestChangeDate,
  onRequestLogDate,
  onRequestSnooze,
  onRequestSkipOccurrence,
  onRequestDelete,
  isSwipedOpen,
  onSwipeChange,
}) => {
  const [justCompleted, setJustCompleted] = useState(false);
  const cardInstanceId = useId();
  const todayKey = useTodayKey();
  const todayDate = useMemo(() => parseDate(todayKey), [todayKey]);
  const windowPeriodic = isWindowPeriodic(task);
  const fixedRecurring = isFixedRecurring(task);
  const recurring = isRecurring(task);
  const todayProgress = windowPeriodic ? getWindowProgress(task, todayDate) : null;
  const progress =
    windowPeriodic && previewDateStr
      ? getWindowProgress(task, parseDate(previewDateStr))
      : todayProgress;
  const fixedSnoozed = fixedRecurring && isFixedTaskActivelySnoozed(task, todayKey);
  const isSnoozed = (windowPeriodic && todayProgress?.stage === 'snoozed') || fixedSnoozed;
  const completed = windowPeriodic
    ? task.completedAt != null ||
      (!previewDateStr && occurrenceDateStr == null && todayProgress?.doneToday === true)
    : isCompleted(task);
  const someday = isSomedayTask(task) && !completed;
  const showMoveToSoonAction = someday && !!onMoveToSoon;
  const canSkip = fixedRecurring && !completed && !fixedSnoozed && !!onRequestSkipOccurrence;
  const urgency = getTaskUrgency(task.dueAt, todayDate);
  const borderColor = 'var(--checkbox-border, #c7c7cc)';
  const dueLabel = windowPeriodic ? null : formatRowDue(task.dueAt, urgency);

  if (completed && justCompleted) setJustCompleted(false);

  useEffect(() => {
    if (!justCompleted) return;
    const timer = setTimeout(() => {
      setJustCompleted(false);
    }, 1500);
    return () => clearTimeout(timer);
  }, [justCompleted]);

  const handleCheck = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (justCompleted) return;
    const dateStr = occurrenceDateStr ?? (task.dueAt ? getDueDatePart(task.dueAt) : undefined);
    if (completed) {
      onUncomplete?.(task.id, dateStr);
      return;
    }
    setJustCompleted(true);
    onComplete(task.id, dateStr);
  };

  const rowPad = 'py-3 min-h-[50px] desktop:py-2 desktop:min-h-[42px]';
  const notesPreview =
    notesSnippet !== undefined
      ? notesSnippet
      : showDetails
        ? task.notes?.trim() || undefined
        : undefined;
  const activate = () => onSelect?.(task);

  // Matches TaskGroupHeader's expanded left dead-zone widths (45px / sm:49px / desktop:47px).
  const checkboxTapZoneClass = reorderEnabled
    ? "after:absolute after:content-[''] after:-top-[15px] after:-bottom-[15px] desktop:after:-top-[9px] desktop:after:-bottom-[12px] after:-left-3 sm:after:-left-4 hover-pointer:after:-left-1.5 after:-right-3 desktop:after:-right-2.5"
    : "after:absolute after:content-[''] after:-top-[15px] after:-bottom-[15px] desktop:after:-top-[9px] desktop:after:-bottom-[12px] after:-left-3 sm:after:-left-4 after:-right-3 desktop:after:-right-2.5";

  const contentOpacityClass = completed ? 'opacity-60' : justCompleted ? 'opacity-50' : '';

  const showSkipAction = recurring;
  const showFixedSnoozeAction = fixedRecurring && task.completedAt == null && !!onRequestSnooze;
  const drawerWidth = showFixedSnoozeAction
    ? SWIPE_DRAWER_WIDTH_WITH_SNOOZE
    : showSkipAction || showMoveToSoonAction
      ? SWIPE_DRAWER_WIDTH_WITH_SKIP
      : SWIPE_DRAWER_WIDTH_WITHOUT_SKIP;

  const {
    bodyRef,
    drawerRef,
    isOpen,
    swipeOffset,
    suppressClickRef,
    closeSwipe,
    handleRowPointerDown,
  } = useTaskCardSwipe({
    cardInstanceId,
    taskId: task.id,
    drawerWidth,
    isDragging,
    isSwipedOpen,
    onSwipeChange,
    onRowPointerDown,
  });

  const hasHoverActions = Boolean(
    showMoveToSoonAction ||
      onRequestChangeDate ||
      onRequestLogDate ||
      onRequestSnooze ||
      canSkip ||
      onRequestDelete ||
      onDelete
  );
  const hasTrailingMeta = Boolean(
    (windowPeriodic && progress && task.completedAt == null) || recurring || dueLabel
  );
  const hoverActionsBar = hasHoverActions ? (
    <div
      data-testid="task-hover-actions"
      className={`hidden hover-pointer:flex items-center gap-0.5 absolute top-1/2 -translate-y-1/2 z-20 px-1 py-0.5 rounded-lg bg-elevated/95 border border-line/70 shadow-sm opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto group-focus-within:opacity-100 group-focus-within:pointer-events-auto focus-within:opacity-100 focus-within:pointer-events-auto transition-opacity ${
        hasTrailingMeta ? 'right-full mr-1.5' : 'right-2 sm:right-3'
      }`}
      onPointerDown={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
    >
      {showMoveToSoonAction && (
        <button
          type="button"
          data-hover-action="move-to-soon"
          aria-label="Move to Soon"
          title="Move to Soon"
          onClick={(e) => {
            e.stopPropagation();
            onMoveToSoon?.(task);
          }}
          className="w-7 h-7 flex items-center justify-center rounded-lg text-secondary hover:text-accent hover:bg-hover transition-colors cursor-pointer"
        >
          <ArrowUpRight className="w-3.5 h-3.5" />
        </button>
      )}
      {windowPeriodic && task.completedAt == null && onRequestLogDate ? (
        <button
          type="button"
          data-hover-action="date"
          aria-label="Log Date"
          title="Log Date"
          onClick={(e) => {
            e.stopPropagation();
            onRequestLogDate(task, e.currentTarget.getBoundingClientRect());
          }}
          className="w-7 h-7 flex items-center justify-center rounded-lg text-secondary hover:text-amber-600 dark:hover:text-amber-400 hover:bg-hover transition-colors cursor-pointer"
        >
          <Calendar className="w-3.5 h-3.5" />
        </button>
      ) : (!windowPeriodic || task.completedAt != null) && onRequestChangeDate ? (
        <button
          type="button"
          data-hover-action="date"
          aria-label={someday ? 'Set Date' : 'Change Date'}
          title={completed ? 'Change completed date' : someday ? 'Set Date' : 'Change Date'}
          onClick={(e) => {
            e.stopPropagation();
            onRequestChangeDate(task, e.currentTarget.getBoundingClientRect());
          }}
          className="w-7 h-7 flex items-center justify-center rounded-lg text-secondary hover:text-amber-600 dark:hover:text-amber-400 hover:bg-hover transition-colors cursor-pointer"
        >
          <Calendar className="w-3.5 h-3.5" />
        </button>
      ) : null}
      {recurring && task.completedAt == null && onRequestSnooze && (
        <button
          type="button"
          data-hover-action="snooze"
          aria-label={isSnoozed ? 'Change snooze' : 'Snooze'}
          title={isSnoozed ? 'Change snooze' : 'Snooze'}
          onClick={(e) => {
            e.stopPropagation();
            onRequestSnooze(task, e.currentTarget.getBoundingClientRect());
          }}
          className="w-7 h-7 flex items-center justify-center rounded-lg text-secondary hover:text-indigo-600 dark:hover:text-indigo-400 hover:bg-hover transition-colors cursor-pointer"
        >
          <Moon className="w-3.5 h-3.5" />
        </button>
      )}
      {canSkip && (
        <button
          type="button"
          data-hover-action="skip"
          aria-label="Skip Occurrence"
          title="Skip Occurrence"
          onClick={(e) => {
            e.stopPropagation();
            onRequestSkipOccurrence?.(task);
          }}
          className="w-7 h-7 flex items-center justify-center rounded-lg text-secondary hover:text-accent hover:bg-hover transition-colors cursor-pointer"
        >
          <SkipForward className="w-3.5 h-3.5" />
        </button>
      )}
      {(onRequestDelete || onDelete) && (
        <button
          type="button"
          data-hover-action="delete"
          aria-label="Delete"
          title="Delete"
          onClick={(e) => {
            e.stopPropagation();
            if (onRequestDelete) {
              onRequestDelete(task);
            } else {
              onDelete?.(task.id);
            }
          }}
          className="w-7 h-7 flex items-center justify-center rounded-lg text-secondary hover:text-overdue hover:bg-hover transition-colors cursor-pointer"
        >
          <Trash2 className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  ) : null;

  return (
    <div
      ref={attachRow}
      data-testid="task-card"
      data-task-id={task.id}
      data-dragging={isDragging ? 'true' : undefined}
      onPointerDown={handleRowPointerDown}
      onClickCapture={onRowClickCapture}
      onContextMenu={onRowContextMenu}
      onClick={(e) => {
        if (suppressClickRef.current) {
          return;
        }
        if ((e.target as HTMLElement).closest('button, input, a')) {
          return;
        }
        if (typeof window !== 'undefined' && window.getSelection?.()?.toString()) {
          return;
        }
        if (isOpen) {
          e.stopPropagation();
          closeSwipe();
          return;
        }
        activate();
      }}
      onDoubleClick={(e) => {
        if (suppressClickRef.current) return;
        if ((e.target as HTMLElement).closest('button, input, a')) return;
        if (!isOpen) onEdit?.(task);
      }}
      style={
        isDragging
          ? {
              transform: `translateY(${dragOffsetY}px)`,
              transition: isSettling
                ? 'transform 160ms cubic-bezier(0.2, 0, 0, 1), opacity 160ms ease'
                : 'none',
              touchAction: 'none',
              WebkitTouchCallout: 'none',
            }
          : isDragActive
            ? {
                transform: `translateY(${shiftY}px)`,
                transition: 'transform 180ms cubic-bezier(0.2, 0, 0, 1)',
                ...(reorderEnabled ? { WebkitTouchCallout: 'none' } : undefined),
              }
            : reorderEnabled
              ? { WebkitTouchCallout: 'none' }
              : undefined
      }
      className={`group relative overflow-hidden border-b border-line/80 cursor-pointer ${
        isDragging
          ? 'z-20 bg-elevated/45 backdrop-blur-[1px] shadow-md ring-2 ring-accent/60 rounded-xl opacity-60 select-none'
          : `transition-colors ${reorderEnabled || isDragActive ? 'select-none' : ''}`
      }`}
    >
      {/* Swipe actions slide in from the right and cover the end of the row. */}
      <div
        ref={drawerRef}
        data-testid="task-action-drawer"
        className={`absolute right-0 inset-y-0 flex items-center justify-end px-3 gap-2 border-l border-line bg-elevated z-20 ${
          !isOpen && swipeOffset === 0 ? 'invisible pointer-events-none' : ''
        }`}
        style={{
          width: `${drawerWidth}px`,
          transform: `translateX(${drawerWidth + swipeOffset}px)`,
          transition: SWIPE_EASE,
        }}
        onPointerDown={(e) => e.stopPropagation()}
        onTouchStart={(e) => e.stopPropagation()}
      >
        {showMoveToSoonAction && (
          <SwipeActionButton
            icon={<ArrowUpRight className="w-4 h-4" />}
            label="Move to Soon"
            explanation="Move to Soon: Move this task to your active Soon list"
            colorClasses="bg-accent hover:bg-accent-hover active:bg-accent-hover text-white"
            onClick={() => {
              closeSwipe();
              onMoveToSoon?.(task);
            }}
          />
        )}
        {windowPeriodic && task.completedAt == null && onRequestLogDate ? (
          <SwipeActionButton
            icon={<Calendar className="w-4 h-4" />}
            label="Log Date"
            explanation="Log Date: Record a completion date for this task"
            colorClasses="bg-amber-500 hover:bg-amber-600 active:bg-amber-700 text-white"
            onClick={(anchorEl) => {
              const rect = anchorEl?.getBoundingClientRect();
              closeSwipe();
              onRequestLogDate(task, rect);
            }}
          />
        ) : (
          <SwipeActionButton
            icon={<Calendar className="w-4 h-4" />}
            label={someday ? 'Set Date' : 'Change Date'}
            explanation={
              completed
                ? 'Change Date: Pick a new completed date for this task'
                : someday
                  ? 'Set Date: Schedule this task on a specific date'
                  : fixedRecurring
                    ? 'Change Date: Move this occurrence or the recurring schedule'
                    : 'Change Date: Pick a new date for this task'
            }
            colorClasses="bg-amber-500 hover:bg-amber-600 active:bg-amber-700 text-white"
            onClick={(anchorEl) => {
              const rect = anchorEl?.getBoundingClientRect();
              closeSwipe();
              onRequestChangeDate?.(task, rect);
            }}
          />
        )}
        {showFixedSnoozeAction && (
          <SwipeActionButton
            icon={<Moon className="w-4 h-4" />}
            label={isSnoozed ? 'Snoozed' : 'Snooze'}
            explanation={
              isSnoozed
                ? 'Snooze: Change snooze date or unsnooze this task'
                : 'Snooze: Pause this task until a later date'
            }
            colorClasses="bg-indigo-500 hover:bg-indigo-600 active:bg-indigo-700 text-white"
            onClick={(anchorEl) => {
              const rect = anchorEl?.getBoundingClientRect();
              closeSwipe();
              onRequestSnooze(task, rect);
            }}
          />
        )}
        {showSkipAction && (
          windowPeriodic && task.completedAt == null && onRequestSnooze ? (
            <SwipeActionButton
              icon={<Moon className="w-4 h-4" />}
              label={isSnoozed ? 'Snoozed' : 'Snooze'}
              explanation={
                isSnoozed
                  ? 'Snooze: Change snooze date or unsnooze this task'
                  : 'Snooze: Defer this task until a later date'
              }
              colorClasses="bg-indigo-500 hover:bg-indigo-600 active:bg-indigo-700 text-white"
              onClick={(anchorEl) => {
                const rect = anchorEl?.getBoundingClientRect();
                closeSwipe();
                onRequestSnooze(task, rect);
              }}
            />
          ) : (
            <SwipeActionButton
              icon={<SkipForward className="w-4 h-4" />}
              label="Skip Occurrence"
              explanation={
                canSkip
                  ? "Skip Occurrence: Skip today's repeat and move to next occurrence"
                  : windowPeriodic
                    ? 'Skip Occurrence: Not used for approximate window tasks'
                    : fixedSnoozed
                      ? 'Skip Occurrence: Task is snoozed'
                      : fixedRecurring && completed
                        ? 'Skip Occurrence: Already completed for this date'
                        : 'Skip Occurrence: Not available for ended series'
              }
              disabled={!canSkip}
              colorClasses="bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white"
              onClick={() => {
                closeSwipe();
                onRequestSkipOccurrence?.(task);
              }}
            />
          )
        )}
        <SwipeActionButton
          icon={<Trash2 className="w-4 h-4" />}
          label="Delete"
          explanation="Delete: Remove this task"
          colorClasses="bg-red-500 hover:bg-red-600 active:bg-red-700 text-white"
          onClick={() => {
            closeSwipe();
            if (onRequestDelete) {
              onRequestDelete(task);
            } else {
              onDelete?.(task.id);
            }
          }}
        />
      </div>

      {/* Row content stays put while the action tray covers the right side. */}
      <div
        ref={bodyRef}
        data-testid="task-card-body"
        style={{ touchAction: 'pan-y' }}
        className={`relative z-10 w-full flex items-start gap-3 desktop:gap-2.5 px-3 sm:px-4 ${
          selected
            ? 'bg-accent-soft'
            : 'bg-surface hover:[background-image:linear-gradient(var(--hover),var(--hover))]'
        } ${rowPad}`}
      >
        {reorderEnabled && (
          <span
            data-drag-handle="true"
            aria-hidden="true"
            title="Drag to reorder"
            style={{ touchAction: 'none' }}
            className="hidden hover-pointer:flex items-center justify-center -ml-2 -mr-1 w-4 h-6 shrink-0 text-muted/50 group-hover:text-muted opacity-0 group-hover:opacity-100 transition-opacity cursor-grab active:cursor-grabbing select-none"
          >
            <GripVertical className="w-3.5 h-3.5" />
          </span>
        )}
        <button
          type="button"
          role="checkbox"
          aria-checked={completed}
          aria-label={completed ? `Mark "${task.title}" incomplete` : `Complete "${task.title}"`}
          onClick={handleCheck}
          onPointerDown={(e) => e.stopPropagation()}
          onTouchStart={(e) => e.stopPropagation()}
          disabled={completed && !onUncomplete}
          title={completed ? 'Mark incomplete' : recurring ? 'Complete this occurrence' : 'Complete'}
          className={`relative flex-shrink-0 w-[21px] h-[21px] mt-[2.5px] desktop:mt-[1px] rounded-[5px] border-[1.5px] flex items-center justify-center transition-colors cursor-pointer disabled:cursor-default focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-1 focus-visible:ring-offset-surface ${checkboxTapZoneClass} ${contentOpacityClass}`}
          style={{
            borderColor: completed || justCompleted ? 'var(--success)' : borderColor,
            backgroundColor: completed || justCompleted ? 'var(--success)' : 'transparent',
            color: '#fff',
          }}
        >
          {(completed || justCompleted) && <Check className="w-3 h-3 stroke-[3]" />}
        </button>

        <div
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.target !== e.currentTarget) return;
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              if (isOpen) {
                closeSwipe();
              } else {
                activate();
              }
            }
          }}
          className={`flex-1 min-w-0 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${contentOpacityClass}`}
        >
          <div className="flex items-center gap-2 min-w-0">
            <span
              data-testid="task-title"
              className={`text-[19px] desktop:text-[15px] leading-snug min-w-0 wrap-break-word text-pretty ${
                completed ? 'text-secondary line-through' : 'text-ink'
              }`}
            >
              {renderLinkedText(task.title, highlightTokens)}
            </span>
          </div>
          {subtitle && (
            <p
              className={`mt-0.5 text-[13px] desktop:text-[12px] leading-snug text-secondary ${
                showDetails ? 'wrap-break-word text-pretty' : 'truncate'
              }`}
            >
              {subtitle}
            </p>
          )}
          {notesPreview && (
            <p
              className={`mt-0.5 text-[13px] desktop:text-[12px] leading-snug text-secondary ${
                showDetails ? 'whitespace-pre-wrap wrap-break-word' : 'truncate'
              }`}
              data-testid="task-notes-preview"
            >
              {renderLinkedText(notesPreview, highlightTokens)}
            </p>
          )}
        </div>

        {hasTrailingMeta ? (
          <div className="relative flex items-center gap-1.5 sm:gap-2 flex-shrink-0 min-h-[26px]">
            {hoverActionsBar}
            <div className={`flex items-center gap-1.5 sm:gap-2 flex-shrink-0 text-[15px] desktop:text-[13px] min-h-[26px] ${contentOpacityClass}`}>
              {windowPeriodic && progress && task.completedAt == null ? (
                <RadialProgressRingWithTooltip progress={progress} />
              ) : (
                <>
                  {recurring && (
                    <span title="Repeats"><RefreshCw className="w-3 h-3 text-muted" /></span>
                  )}

                  {dueLabel && (
                    <span className={`tabular-nums font-medium ${completed ? 'text-secondary' : dueTextClass(urgency)}`}>
                      {dueLabel}
                    </span>
                  )}
                </>
              )}
            </div>
          </div>
        ) : (
          hoverActionsBar
        )}
      </div>
    </div>
  );
};

export const TaskCard = memo(TaskCardComponent);
