import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BellOff,
  Calendar,
  Clock,
  ExternalLink,
  Inbox,
  Moon,
  RefreshCw,
} from 'lucide-react';
import { formatShortSnoozeDate, parseDate } from '../../domain/dateUtils';
import { extractLinks, formatLinkLabel } from '../../domain/linkify';
import type { RecurringMoveScope } from '../../domain/moveRecurring';
import { getMinimumSnoozeDate } from '../../domain/windowProgress';
import { readKeyboardInset, useKeyboardInset } from '../../hooks/useKeyboardInset';
import type { Task, TaskInput } from '../../types/task';
import { DateChoiceMenu } from '../menu/DateChoiceMenu';
import { RepeatChoiceMenu } from '../menu/RepeatChoiceMenu';
import { SnoozeChoiceMenu } from '../menu/SnoozeChoiceMenu';
import { DawnIcon } from '../ui/DawnIcon';
import { descriptionExpandsDialog } from './quickAddDescription';
import { QuickAddFrame } from './QuickAddFrame';
import { QuickAddRecurringMoveBanner } from './QuickAddRecurringMoveBanner';
import { RepeatPanel } from './RepeatPanel';
import { useQuickAddForm } from './useQuickAddForm';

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

interface QuickAddSheetProps {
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
 * Sleek bottom sheet / desktop inspector drawer for creating and editing tasks.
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
  const rawKeyboardInset = useKeyboardInset(isOpen);
  const [keyboardDismissedForPanel, setKeyboardDismissedForPanel] = useState(false);

  const form = useQuickAddForm({
    isOpen,
    initialTask,
    defaultDueAt,
    defaultSomeday,
    onSave,
    onClose,
    onUpdateCompletionDate,
    onOpenRepeatSeeded: () => setKeyboardDismissedForPanel(true),
  });

  if (!isOpen && keyboardDismissedForPanel) setKeyboardDismissedForPanel(false);
  if (rawKeyboardInset > 0 && keyboardDismissedForPanel) setKeyboardDismissedForPanel(false);
  const keyboardInset =
    !isOpen || keyboardDismissedForPanel
      ? 0
      : form.panel !== 'none' && typeof window !== 'undefined' && readKeyboardInset() === 0
        ? 0
        : rawKeyboardInset;

  useEffect(() => {
    if (form.panel !== 'none') form.titleRef.current?.blur();
  }, [form.panel, form.titleRef]);

  useEffect(() => {
    if (!isOpen || initialTask?.recurrence) return;
    let rafId: number | null = null;
    if (!initialTask) {
      form.titleRef.current?.focus({ preventScroll: true });
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        form.titleRef.current?.focus({ preventScroll: true });
      });
    }
    const t = window.setTimeout(() => form.titleRef.current?.focus({ preventScroll: true }), 60);
    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      window.clearTimeout(t);
    };
  }, [isOpen, initialTask, form.titleRef]);

  const detectedLinks = useMemo(
    () => extractLinks(`${form.title}\n${form.notes}`),
    [form.title, form.notes]
  );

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
        {!form.isEditingCompletedDate && !choosingStart && !form.isWindowMode && !form.dueAt ? (
          form.isSomeday ? (
            <DawnIcon className="w-4 h-4 stroke-[2.2]" data-testid="date-chip-icon-someday" />
          ) : (
            <Inbox className="w-4 h-4 stroke-[2.2]" aria-hidden="true" data-testid="date-chip-icon-soon" />
          )
        ) : form.isEditingCompletedDate || choosingStart || !form.isWindowMode ? (
          <Calendar className="w-4 h-4 stroke-[2.2]" aria-hidden="true" data-testid="date-chip-icon-calendar" />
        ) : (
          <Clock className="w-4 h-4 stroke-[2.2]" aria-hidden="true" data-testid="date-chip-icon-clock" />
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
          setKeyboardDismissedForPanel(true);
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
    form.recurringMoveAnalysis && form.initialFromDate && form.targetDatePart ? (
      <QuickAddRecurringMoveBanner
        initialFromDate={form.initialFromDate}
        targetDatePart={form.targetDatePart}
        moveScope={form.moveScope}
        setMoveScope={form.setMoveScope}
        analysis={form.recurringMoveAnalysis}
        recurringTextChanged={form.recurringTextChanged}
      />
    ) : null;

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
    const titlePlaceholder = 'Name';
    return (
      <>
        <div
          className={`autogrow-field w-full py-1.5 ${titleTextClass} font-semibold leading-snug text-ink`}
          data-replicated-value={form.title || titlePlaceholder}
          style={{ '--autogrow-min': '1lh', '--autogrow-max': '8lh' } as React.CSSProperties}
        >
          <textarea
            ref={form.titleRef}
            name="task_title"
            id="task_title"
            rows={1}
            value={form.title}
            onChange={(e) => form.setTitle(e.target.value.replace(/[\r\n]+/g, ' '))}
            onKeyDown={onTitleKeyDown}
            enterKeyHint="done"
            autoComplete="off"
            placeholder={titlePlaceholder}
            aria-label="Task name"
            className="w-full bg-transparent text-ink placeholder:text-muted/70 focus:placeholder:text-transparent focus:placeholder:opacity-0 outline-none resize-none wrap-break-word"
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
            className="w-full bg-transparent text-ink placeholder:text-muted/70 focus:placeholder:text-transparent focus:placeholder:opacity-0 outline-none resize-none wrap-break-word"
          />
        </div>
        {detectedLinks.length > 0 && (
          <div data-testid="quick-add-links" className="flex flex-wrap gap-1.5 pt-1">
            {detectedLinks.map((href) => (
              <a
                key={href}
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                title={href}
                className="inline-flex items-center gap-1 max-w-full px-2 py-0.5 rounded-md text-xs font-medium text-accent bg-accent-soft hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <ExternalLink className="w-3 h-3 shrink-0" aria-hidden="true" />
                <span className="truncate">{formatLinkLabel(href)}</span>
              </a>
            ))}
          </div>
        )}
      </>
    );
  };

  return (
    <QuickAddFrame
      presentation={presentation}
      overlayDrawer={overlayDrawer}
      isEditMode={form.isEditMode}
      panel={form.panel}
      expanded={descriptionExpandsDialog(form.notes)}
      keyboardInset={keyboardInset}
      canSubmit={form.canSubmit}
      isSubmitting={form.isSubmitting}
      showDelete={Boolean(form.isEditMode && initialTask && onRequestDelete)}
      onClose={onClose}
      onDelete={() => {
        if (initialTask && onRequestDelete) onRequestDelete(initialTask);
      }}
      onSubmit={() => void form.handleSubmit()}
      renderTitleFields={renderTitleAndDescriptionFields}
      snoozeBanner={snoozeBannerEl}
      recurringMoveBanner={recurringMoveBannerEl}
      dateChip={dateChipControl}
      repeatChip={repeatChipControl}
      repeatPanel={repeatPanelEl}
      choiceMenus={choiceMenusEl}
    />
  );
}
