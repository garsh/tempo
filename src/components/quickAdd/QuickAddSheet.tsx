import { useEffect, useRef, useState } from 'react';
import {
  BellOff,
  Calendar,
  Check,
  Clock,
  Moon,
  Plus,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import { formatShortSnoozeDate, parseDate } from '../../domain/dateUtils';
import type { RecurringMoveScope } from '../../domain/moveRecurring';
import { getMinimumSnoozeDate } from '../../domain/windowProgress';
import { readKeyboardInset, subscribeKeyboardInset } from '../../hooks/useKeyboardInset';
import type { Task, TaskInput } from '../../types/task';
import { DateChoiceMenu } from '../menu/DateChoiceMenu';
import { RepeatChoiceMenu } from '../menu/RepeatChoiceMenu';
import { SnoozeChoiceMenu } from '../menu/SnoozeChoiceMenu';
import { DawnIcon } from '../ui/DawnIcon';
import { RepeatPanel } from './RepeatPanel';
import { useQuickAddForm } from './useQuickAddForm';

/**
 * A description this long no longer fits comfortably in the one-line field,
 * so the create/edit dialog switches to the expanded layout.
 */
export const LONG_DESCRIPTION_MIN_LENGTH = 100;

/** True when notes contain a line break or are long enough to need the expanded dialog. */
export function descriptionExpandsDialog(notes: string): boolean {
  if (notes.includes('\n')) return true;
  return notes.trim().length >= LONG_DESCRIPTION_MIN_LENGTH;
}

function ToolButton({
  label,
  active,
  onClick,
  extraClass = '',
  customStyles,
  popup,
  children,
  ref,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
  extraClass?: string;
  customStyles?: { active?: string; inactive?: string };
  popup?: { expanded: boolean; controlsId: string };
  children: React.ReactNode;
  ref?: React.Ref<HTMLButtonElement>;
}) {
  return (
    <button
      ref={ref}
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={active}
      aria-expanded={popup ? popup.expanded : undefined}
      aria-haspopup={popup ? 'menu' : undefined}
      aria-controls={popup ? popup.controlsId : undefined}
      onClick={onClick}
      className={`h-10 min-w-10 px-2.5 flex items-center justify-center rounded-xl transition-all text-sm font-semibold cursor-pointer ${
        active
          ? customStyles?.active || 'text-accent bg-accent-soft dark:bg-accent/20 dark:text-blue-300'
          : customStyles?.inactive || 'text-secondary hover:text-ink hover:bg-hover'
      } ${extraClass}`}
    >
      {children}
    </button>
  );
}

export interface QuickAddSheetProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (
    task: TaskInput,
    options?: { recurringMoveScope?: RecurringMoveScope }
  ) => boolean | void | Promise<boolean | void>;
  initialTask?: Task | null;
  /** Pre-filled due date (YYYY-MM-DD). Calendar passes selected day; Soon passes null. */
  defaultDueAt?: string | null;
  /** Pre-select Someday when creating a new task from the Someday view. */
  defaultSomeday?: boolean;
  /** Modal sheet on mobile/split vs docked right-hand inspector drawer on desktop. */
  presentation?: 'sheet' | 'drawer';
  /** Float over the rightmost column at 1280–1679px, switching to inline on ultrawide. */
  overlayDrawer?: boolean;
  onRequestDelete?: (task: Task) => void;
  onLogCompletionDate?: (taskId: string, dateStr: string) => Promise<void> | void;
  onRemoveCompletionTimestamp?: (taskId: string, timestamp: number) => Promise<void> | void;
  onUpdateCompletionDate?: (
    taskId: string,
    fromDateStr: string,
    toDateStr: string
  ) => Promise<void> | void;
  onUnskipOccurrence?: (taskId: string, dateStr: string) => Promise<void> | void;
}

/**
 * Sleek bottom sheet / desktop inspector drawer for creating and editing routines.
 */
export function QuickAddSheet({
  isOpen,
  onClose,
  onSave,
  initialTask = null,
  defaultDueAt,
  defaultSomeday = false,
  presentation = 'sheet',
  overlayDrawer = false,
  onRequestDelete,
  onLogCompletionDate,
  onRemoveCompletionTimestamp,
  onUpdateCompletionDate,
  onUnskipOccurrence,
}: QuickAddSheetProps) {
  const dateButtonRef = useRef<HTMLButtonElement>(null);
  const repeatButtonRef = useRef<HTMLButtonElement>(null);
  const historySectionRef = useRef<HTMLDivElement>(null);
  const [keyboardInset, setKeyboardInset] = useState(0);

  const form = useQuickAddForm({
    isOpen,
    initialTask,
    defaultDueAt,
    defaultSomeday,
    onSave,
    onClose,
    onUpdateCompletionDate,
    onOpenRepeatSeeded: () => setKeyboardInset(0),
  });

  if (!isOpen && keyboardInset !== 0) setKeyboardInset(0);
  if (isOpen && form.panel !== 'none' && keyboardInset !== 0 && typeof window !== 'undefined') {
    if (readKeyboardInset() === 0) setKeyboardInset(0);
  }

  useEffect(() => {
    if (!isOpen || typeof window === 'undefined') return;
    const update = () => setKeyboardInset(readKeyboardInset());
    update();
    return subscribeKeyboardInset(update);
  }, [isOpen]);

  useEffect(() => {
    if (form.panel !== 'none') form.titleRef.current?.blur();
  }, [form.panel, form.titleRef]);

  useEffect(() => {
    if (!isOpen || initialTask?.recurrence) return;
    if (!initialTask) {
      form.titleRef.current?.focus({ preventScroll: true });
      window.requestAnimationFrame(() => {
        form.titleRef.current?.focus({ preventScroll: true });
      });
    }
    const t = window.setTimeout(() => form.titleRef.current?.focus({ preventScroll: true }), 60);
    return () => window.clearTimeout(t);
  }, [isOpen, initialTask, form.titleRef]);

  if (!isOpen) return null;

  const onTitleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void form.handleSubmit();
    } else if (e.key === 'Enter') {
      e.preventDefault();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    }
  };

  const onNotesKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      void form.handleSubmit();
    }
  };

  const dateMenuMode = form.isEditingCompletedDate
    ? 'completed'
    : form.choosingFirstOpen
      ? 'first_open'
      : form.isWindowMode
        ? 'last_done'
        : 'due';
  const choosingStart = form.isApprox && !form.approxHasCompletion;
  const dateChipShowsMenu = !(
    !form.isEditingCompletedDate &&
    form.isWindowMode &&
    initialTask?.id &&
    form.history.localHistory.length > 0
  );

  const dateChipControl = (
    <ToolButton
      label={
        form.isEditingCompletedDate
          ? 'Completed date'
          : choosingStart
            ? 'Starts'
            : form.isWindowMode
              ? 'Last done'
              : 'Date'
      }
      active={
        form.isEditingCompletedDate
          ? form.dateMenuOpen || !!form.completedDate
          : choosingStart
            ? form.dateMenuOpen || !!form.firstOpenDate
            : form.isWindowMode
              ? form.dateMenuOpen || !!form.initialLastDoneDate || form.history.localHistory.length > 0
              : form.dateMenuOpen || !!form.dueAt || form.isSomeday
      }
      onClick={() => {
        form.setRepeatMenuOpen(false);
        if (!dateChipShowsMenu) {
          form.setDateMenuOpen(false);
          form.setPanel('repeat');
          window.requestAnimationFrame(() => {
            historySectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          });
        } else {
          form.setAlreadyDoneMenu(!!form.initialLastDoneDate);
          form.setDateMenuOpen((open) => !open);
        }
      }}
      extraClass="shrink-0"
      popup={dateChipShowsMenu ? { expanded: form.dateMenuOpen, controlsId: 'date-choice-menu' } : undefined}
      ref={dateChipShowsMenu ? dateButtonRef : undefined}
    >
      <span className="inline-flex items-center gap-1.5 px-1 text-[14px] sm:text-[15px] font-semibold">
        {!form.isEditingCompletedDate && !choosingStart && !form.isWindowMode && form.isSomeday ? (
          <DawnIcon className="w-4 h-4 stroke-[2.2]" />
        ) : form.isEditingCompletedDate || choosingStart || !form.isWindowMode ? (
          <Calendar className="w-4 h-4 stroke-[2.2]" />
        ) : (
          <Clock className="w-4 h-4 stroke-[2.2]" />
        )}
        <span>{form.dateChipLabel}</span>
      </span>
    </ToolButton>
  );

  const repeatChipControl = (
    <ToolButton
      label="Repeat"
      active={form.panel === 'repeat' || form.isRecurring || form.repeatMenuOpen}
      onClick={() => {
        form.setDateMenuOpen(false);
        if (!form.isRecurring) {
          form.setRepeatMenuOpen((open) => !open);
        } else if (form.panel !== 'repeat') {
          form.titleRef.current?.blur();
          setKeyboardInset(0);
          form.setPanel('repeat');
        } else {
          form.setRepeatMenuOpen((open) => !open);
        }
      }}
      extraClass="shrink-0"
      customStyles={{
        active: 'bg-accent text-white border border-accent shadow-sm shadow-accent/25',
        inactive: 'bg-surface text-secondary border border-line hover:text-ink shadow-xs',
      }}
      popup={{ expanded: form.repeatMenuOpen, controlsId: 'repeat-choice-menu' }}
      ref={repeatButtonRef}
    >
      <span className="inline-flex items-center gap-1.5 px-1 text-[14px] sm:text-[15px] font-semibold">
        <RefreshCw className="w-4 h-4 stroke-[2.2]" />
        <span>
          {!form.isRecurring
            ? 'Repeat'
            : form.recurrenceType === 'after_completion'
              ? 'Approx'
              : form.recurrenceType === 'annual_window'
                ? 'Yearly'
                : 'Fixed'}
        </span>
      </span>
    </ToolButton>
  );

  const repeatPanelEl = form.panel === 'repeat' && (
    <RepeatPanel
      recurrenceType={form.recurrenceType}
      fixed={form.fixed}
      approx={form.approx}
      annual={form.annual}
      end={form.end}
      history={form.history}
      initialTaskId={initialTask?.id}
      todayStr={form.todayStr}
      historySectionRef={historySectionRef}
      onLogCompletionDate={onLogCompletionDate}
      onRemoveCompletionTimestamp={onRemoveCompletionTimestamp}
      onUnskipOccurrence={onUnskipOccurrence}
      snoozedUntil={form.snooze.snoozedUntil}
      onOpenSnoozeMenu={(rect) => form.snooze.setSnoozeAnchorRect(rect)}
      onClearSnooze={() => form.snooze.setSnoozedUntil(null)}
    />
  );

  const snoozeBannerEl =
    form.isRecurring &&
    !form.isEditingCompletedDate &&
    form.snooze.snoozedUntil &&
    form.snooze.snoozedUntil > form.todayStr ? (
      <div
        data-testid="quick-add-snooze-banner"
        className="mx-4 mb-1.5 px-3 py-1.5 rounded-xl bg-indigo-500/10 border border-indigo-500/20 flex items-center justify-between gap-2 text-xs sm:text-sm"
      >
        <span className="inline-flex items-center gap-1.5 font-medium text-ink truncate">
          <Moon className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
          <span className="truncate">
            Snoozed until {formatShortSnoozeDate(form.snooze.snoozedUntil, parseDate(form.todayStr))}
          </span>
        </span>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={(e) => form.snooze.setSnoozeAnchorRect(e.currentTarget.getBoundingClientRect())}
            className="px-2 py-0.5 rounded-md font-semibold text-indigo-600 dark:text-indigo-300 hover:bg-indigo-500/15 transition-colors cursor-pointer"
          >
            Change
          </button>
          <button
            type="button"
            onClick={() => form.snooze.setSnoozedUntil(null)}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-semibold text-secondary hover:text-ink hover:bg-hover transition-colors cursor-pointer"
          >
            <BellOff className="w-3 h-3" />
            <span>Unsnooze</span>
          </button>
        </div>
      </div>
    ) : null;

  const snoozeMinDate = getMinimumSnoozeDate(
    initialTask
      ? {
          ...initialTask,
          firstOpenDate: form.firstOpenDate,
          completionHistory: form.history.localHistory,
        }
      : null,
    parseDate(form.todayStr)
  );

  const recurringMoveBannerEl =
    form.recurringMoveAnalysis && form.initialFromDate && form.targetDatePart
      ? (() => {
          const includeYear = form.initialFromDate.slice(0, 4) !== form.targetDatePart.slice(0, 4);
          const formatMoveDate = (dateStr: string) =>
            parseDate(dateStr).toLocaleDateString(undefined, {
              weekday: 'short',
              month: 'short',
              day: 'numeric',
              ...(includeYear ? { year: 'numeric' } : {}),
            });
          const fromLabel = formatMoveDate(form.initialFromDate);
          const toLabel = formatMoveDate(form.targetDatePart);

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
                  aria-checked={form.moveScope === 'occurrence'}
                  onClick={() => form.setMoveScope('occurrence')}
                  className={`px-2.5 py-1.5 rounded-[10px] text-xs font-semibold transition-colors cursor-pointer ${
                    form.moveScope === 'occurrence'
                      ? 'bg-accent text-white shadow-xs'
                      : 'text-secondary hover:text-ink'
                  }`}
                >
                  Only this occurrence
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={form.moveScope === 'series'}
                  onClick={() => form.setMoveScope('series')}
                  className={`px-2.5 py-1.5 rounded-[10px] text-xs font-semibold transition-colors cursor-pointer ${
                    form.moveScope === 'series'
                      ? 'bg-accent text-white shadow-xs'
                      : 'text-secondary hover:text-ink'
                  }`}
                >
                  Move recurring task
                </button>
              </div>
              <p className="text-xs text-secondary leading-snug">
                {form.moveScope === 'occurrence'
                  ? `Move ${fromLabel} to ${toLabel}. Repeats stay ${form.recurringMoveAnalysis.currentScheduleLabel}.`
                  : form.recurringMoveAnalysis.isDaily
                    ? `Start daily schedule on ${toLabel}. Past occurrences stay in history.`
                    : `Change schedule to ${form.recurringMoveAnalysis.nextScheduleLabel}, starting ${toLabel}. Past occurrences stay in history.`}
              </p>
              {form.moveScope === 'occurrence' && form.recurringMoveAnalysis.hasCollisionOnTarget && (
                <p className="text-xs font-medium text-amber-600 dark:text-amber-400">
                  Already scheduled on {toLabel} — this will combine with that occurrence.
                </p>
              )}
              {form.moveScope === 'series' && form.recurringMoveAnalysis.endDateExtendedTo && (
                <p className="text-xs font-medium text-accent">
                  End date extends to {form.recurringMoveAnalysis.endDateExtendedTo}.
                </p>
              )}
              {form.moveScope === 'occurrence' && form.recurringTextChanged && (
                <p className="text-xs text-muted">
                  Title and notes changes will apply to the recurring task.
                </p>
              )}
            </div>
          );
        })()
      : null;

  const choiceMenusEl = (
    <>
      <DateChoiceMenu
        open={form.dateMenuOpen}
        anchorRef={dateButtonRef}
        active={form.datePreset}
        mode={dateMenuMode}
        allowNoDate={!form.isRecurring && !form.isEditingCompletedDate}
        allowSomeday={!form.isRecurring && !form.isEditingCompletedDate}
        maxDate={
          dateMenuMode === 'last_done' || dateMenuMode === 'completed' ? form.todayStr : undefined
        }
        recurringMoveScope={form.canChooseRecurringMoveScope ? form.moveScope : undefined}
        onRecurringMoveScopeChange={form.canChooseRecurringMoveScope ? form.setMoveScope : undefined}
        dateValue={
          dateMenuMode === 'completed'
            ? (form.completedDate ?? '')
            : dateMenuMode === 'first_open'
              ? (form.firstOpenDate ?? '')
              : form.isWindowMode
                ? (form.initialLastDoneDate ?? '')
                : form.datePart
        }
        onClose={() => {
          form.setDateMenuOpen(false);
          form.setAlreadyDoneMenu(false);
        }}
        onToday={() => {
          if (dateMenuMode === 'completed') {
            form.setCompletedDate(form.todayStr);
          } else if (dateMenuMode === 'first_open') {
            form.setFirstOpenDate(form.todayStr);
            form.setInitialLastDoneDate(null);
          } else if (form.isWindowMode) form.setInitialLastDoneDate(form.todayStr);
          else {
            form.setIsSomeday(false);
            form.setDueAt(form.todayStr);
          }
        }}
        onYesterday={
          dateMenuMode === 'completed' ? () => form.setCompletedDate(form.yesterdayStr) : undefined
        }
        onTomorrow={
          dateMenuMode === 'completed'
            ? undefined
            : dateMenuMode === 'first_open'
              ? () => {
                  form.setFirstOpenDate(form.tomorrowStr);
                  form.setInitialLastDoneDate(null);
                }
              : form.isWindowMode
                ? undefined
                : () => {
                    form.setIsSomeday(false);
                    form.setDueAt(form.tomorrowStr);
                  }
        }
        onNoDate={() => {
          if (dateMenuMode === 'completed') return;
          if (dateMenuMode === 'first_open') {
            form.setFirstOpenDate(null);
            form.setInitialLastDoneDate(null);
          } else if (form.isWindowMode) form.setInitialLastDoneDate(null);
          else {
            form.setIsSomeday(false);
            form.setDueAt(null);
          }
        }}
        onSomeday={() => {
          form.setDueAt(null);
          form.setIsSomeday(true);
        }}
        onAlreadyDone={() => form.setAlreadyDoneMenu(true)}
        onDatePicked={(val) => {
          if (dateMenuMode === 'completed') {
            form.setCompletedDate(val);
          } else if (dateMenuMode === 'first_open') {
            form.setFirstOpenDate(val);
            form.setInitialLastDoneDate(null);
          } else if (form.isWindowMode) form.setInitialLastDoneDate(val);
          else {
            form.setIsSomeday(false);
            form.setDueAt(val);
          }
        }}
      />
      <RepeatChoiceMenu
        open={form.repeatMenuOpen}
        anchorRef={repeatButtonRef}
        active={form.isRecurring ? form.recurrenceType : null}
        onClose={() => form.setRepeatMenuOpen(false)}
        onSelectFixed={form.handleSelectFixed}
        onSelectApproximate={form.handleSelectApproximate}
        onSelectAnnualWindow={form.handleSelectAnnualWindow}
        onClearRepeat={form.handleClearRepeat}
      />
      <SnoozeChoiceMenu
        open={!!form.snooze.snoozeAnchorRect}
        anchorRect={form.snooze.snoozeAnchorRect}
        todayStr={form.todayStr}
        minDate={snoozeMinDate}
        currentSnoozedUntil={form.snooze.snoozedUntil}
        onClose={() => form.snooze.setSnoozeAnchorRect(null)}
        onSelectDate={(dateStr) => form.snooze.setSnoozedUntil(dateStr)}
        onUnsnooze={() => form.snooze.setSnoozedUntil(null)}
      />
    </>
  );

  const renderTitleAndDescriptionFields = ({
    titleTextClass,
    notesWrapperClass,
    notesMinLines,
    notesRows,
  }: {
    titleTextClass: string;
    notesWrapperClass: string;
    notesMinLines: string;
    notesRows: number;
  }) => {
    const titlePlaceholder = form.isEditMode ? 'Routine title' : 'What would you like to do?';
    return (
      <>
        <div
          className={`autogrow-field w-full py-1.5 ${titleTextClass} font-semibold leading-snug text-ink`}
          data-replicated-value={form.title || titlePlaceholder}
          style={{ '--autogrow-min': '1lh', '--autogrow-max': '8lh' } as React.CSSProperties}
        >
          <textarea
            ref={form.titleRef}
            name="routine_title"
            id="routine_title"
            rows={1}
            value={form.title}
            onChange={(e) => form.setTitle(e.target.value.replace(/[\r\n]+/g, ' '))}
            onKeyDown={onTitleKeyDown}
            enterKeyHint="done"
            autoComplete="off"
            placeholder={titlePlaceholder}
            aria-label="Routine title"
            className="w-full bg-transparent text-ink placeholder:text-muted outline-none resize-none wrap-break-word"
          />
        </div>
        <div
          className={`autogrow-field w-full ${notesWrapperClass} leading-relaxed text-ink`}
          data-replicated-value={form.notes || 'Description (optional)'}
          style={{ '--autogrow-min': notesMinLines } as React.CSSProperties}
        >
          <textarea
            value={form.notes}
            onChange={(e) => form.setNotes(e.target.value)}
            onKeyDown={onNotesKeyDown}
            autoComplete="off"
            placeholder="Description (optional)"
            aria-label="Description"
            rows={notesRows}
            className="w-full bg-transparent text-ink placeholder:text-muted/70 outline-none resize-none wrap-break-word"
          />
        </div>
      </>
    );
  };

  const renderSubmitButton = (variant: 'drawer' | 'sheet') => (
    <button
      type="button"
      aria-label={form.isEditMode ? 'Save routine' : 'Create routine'}
      disabled={!form.canSubmit || form.isSubmitting}
      onClick={() => void form.handleSubmit()}
      className={`${variant === 'sheet' ? 'shrink-0 ' : ''}inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl ${
        variant === 'sheet' ? 'text-[14px] sm:text-[15px]' : 'text-[14px]'
      } font-bold tracking-wide transition-all ${
        form.canSubmit && !form.isSubmitting
          ? `bg-accent hover:bg-accent-hover active:scale-95 text-white ${
              variant === 'sheet' ? 'shadow-md' : 'shadow-sm'
            } shadow-accent/25 cursor-pointer`
          : 'bg-zinc-200 dark:bg-zinc-700 text-zinc-400 dark:text-zinc-500 cursor-not-allowed'
      }`}
    >
      {form.isEditMode ? (
        <Check className="w-4 h-4 stroke-[3]" />
      ) : (
        <Plus className="w-4 h-4 stroke-[3]" />
      )}
      <span>{form.isEditMode ? 'Save' : 'Create'}</span>
    </button>
  );

  const renderSheetDeleteButton = (sizeClass: string) =>
    form.isEditMode && initialTask && onRequestDelete ? (
      <button
        type="button"
        onClick={() => onRequestDelete(initialTask)}
        aria-label="Delete routine"
        className={`${sizeClass} flex items-center justify-center rounded-lg text-overdue hover:bg-red-500/10 transition-colors cursor-pointer`}
      >
        <Trash2 className="w-4 h-4" />
      </button>
    ) : null;

  if (presentation === 'drawer') {
    return (
      <>
        <aside
          data-testid="quick-add-sheet"
          data-presentation="drawer"
          role="dialog"
          aria-label={form.isEditMode ? 'Edit routine' : 'Add routine'}
          className={`${
            overlayDrawer
              ? 'absolute inset-y-0 right-0 z-40 shadow-[-8px_0_28px_var(--shadow-color)] min-[1680px]:static min-[1680px]:shadow-none'
              : 'relative z-20 shrink-0'
          } w-[380px] xl:w-[420px] max-w-[calc(100%-24px)] h-full bg-elevated border-l border-line flex flex-col overflow-hidden`}
        >
          <div className="shrink-0 h-14 px-5 border-b border-line flex items-center justify-between gap-2">
            <span className="text-[14px] font-bold uppercase tracking-wider text-secondary">
              {form.isEditMode ? 'Edit Routine' : 'New Routine'}
            </span>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              title="Close (Esc)"
              className="w-8 h-8 flex items-center justify-center rounded-lg text-secondary hover:text-ink hover:bg-hover transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto scroll-stable">
            <div className="px-5 pt-4">
              {renderTitleAndDescriptionFields({
                titleTextClass: 'text-[20px]',
                notesWrapperClass: 'py-1.5 text-[15px]',
                notesMinLines: '4lh',
                notesRows: 4,
              })}
            </div>

            {snoozeBannerEl}
            {recurringMoveBannerEl}

            <div className="flex items-center gap-2 px-4 pt-2 pb-3 flex-wrap">
              {dateChipControl}
              {repeatChipControl}
            </div>

            {repeatPanelEl}
          </div>

          <div className="shrink-0 px-5 py-3 border-t border-line bg-elevated flex items-center justify-between gap-2">
            {form.isEditMode && initialTask && onRequestDelete ? (
              <button
                type="button"
                onClick={() => onRequestDelete(initialTask)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[13px] font-semibold text-overdue hover:bg-red-500/10 transition-colors cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Delete</span>
              </button>
            ) : (
              <span className="text-[12px] text-muted">Ctrl+Enter to save</span>
            )}
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-2 rounded-xl text-[14px] font-semibold text-secondary hover:text-ink hover:bg-hover transition-colors cursor-pointer"
              >
                Cancel
              </button>
              {renderSubmitButton('drawer')}
            </div>
          </div>
        </aside>
        {choiceMenusEl}
      </>
    );
  }

  const expanded = descriptionExpandsDialog(form.notes);

  const shellClass = expanded
    ? 'fixed inset-0 z-[60] flex flex-col bg-elevated overflow-y-auto pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]'
    : 'relative w-full max-w-xl sm:max-w-2xl flex flex-col bg-elevated rounded-2xl sm:rounded-3xl border border-line/80 shadow-2xl overflow-y-auto';

  const dialogStyle: React.CSSProperties | undefined = expanded
    ? keyboardInset > 0
      ? { bottom: `${keyboardInset}px`, paddingBottom: '0px' }
      : undefined
    : {
        maxHeight:
          keyboardInset > 0
            ? `calc(100dvh - ${keyboardInset}px - max(24px, env(safe-area-inset-top)))`
            : 'calc(100dvh - max(16px, env(safe-area-inset-top)) - max(16px, env(safe-area-inset-bottom)))',
      };

  return (
    <div
      className={
        expanded
          ? 'fixed inset-0 z-[60]'
          : `fixed inset-0 z-[60] flex items-start justify-center p-2.5 sm:p-5 compact-landscape:p-2 ${
              form.panel !== 'none'
                ? 'pt-[max(8px,env(safe-area-inset-top))] sm:pt-6 compact-landscape:pt-2'
                : 'pt-[max(12px,env(safe-area-inset-top))] sm:pt-14 compact-landscape:pt-2'
            }`
      }
      data-testid="quick-add-sheet"
    >
      <button
        type="button"
        className="fixed inset-0 bg-scrim hover-pointer:backdrop-blur-[2px]"
        aria-label="Dismiss"
        onClick={onClose}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={form.isEditMode ? 'Edit routine' : 'Add routine'}
        className={shellClass}
        style={dialogStyle}
        onClick={(e) => e.stopPropagation()}
      >
        {expanded ? (
          <div className="flex items-center h-14 px-3 border-b border-line">
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="w-10 h-10 flex items-center justify-center text-secondary hover:text-ink cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
            <span className="flex-1 text-[17px] font-bold text-ink">
              {form.isEditMode ? 'Edit Routine' : 'New Routine'}
            </span>
            {renderSheetDeleteButton('w-10 h-10')}
          </div>
        ) : (
          <div className="flex items-center justify-between px-4 sm:px-5 pt-1.5 pb-0.5">
            <span className="text-xs font-bold uppercase tracking-wider text-secondary">
              {form.isEditMode ? 'Edit Routine' : 'New Routine'}
            </span>
            <div className="flex items-center gap-0.5">
              {renderSheetDeleteButton('w-9 h-9')}
              <button
                type="button"
                onClick={onClose}
                aria-label="Close"
                className="w-9 h-9 -mr-1.5 flex items-center justify-center text-secondary hover:text-ink hover:bg-hover rounded-lg transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        <div className={`px-4 sm:px-5 ${expanded ? 'pt-4 flex-1' : 'pt-2'}`}>
          {renderTitleAndDescriptionFields({
            titleTextClass: 'text-[20px] sm:text-[22px]',
            notesWrapperClass: 'py-1 text-[15px] sm:text-[16px]',
            notesMinLines: expanded ? '6lh' : '1lh',
            notesRows: expanded ? 6 : 1,
          })}
        </div>

        {snoozeBannerEl}
        {recurringMoveBannerEl}

        {/* Toolbar */}
        <div className="flex items-center gap-1.5 px-3 pt-1 pb-2 flex-nowrap min-w-0">
          {dateChipControl}
          {repeatChipControl}

          <div className="flex-1 min-w-1" />
          {renderSubmitButton('sheet')}
        </div>

        {/* Repeat Panel */}
        {repeatPanelEl}
      </div>
      {choiceMenusEl}
    </div>
  );
}
