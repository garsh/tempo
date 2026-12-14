import { useCallback, useEffect, useRef, useState } from 'react';
import {
  BellOff,
  Calendar,
  Check,
  Clock,
  Cloud,
  Moon,
  Plus,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import type {
  IntervalUnit,
  RecurrenceRule,
  RecurrenceType,
  Task,
  TaskInput,
  Weekday,
} from '../types/task';
import {
  addDays,
  addInterval,
  completionTimestampForDate,
  daysInAnnualMonth,
  formatDate,
  formatShortSnoozeDate,
  getDueDatePart,
  getLatestCompletionMs,
  getMinimumSnoozeDate,
  getWindowBounds,
  isAnnualWindow,
  isFixedRecurring,
  isSomedayTask,
  isWindowPeriodic,
  parseDate,
  sanitizeAnnualWindow,
} from '../domain/recurrence';
import {
  analyzeRecurringDateMove,
  recurrenceRulesEqual,
  type RecurringMoveScope,
} from '../domain/moveRecurring';
import { dueAtForSelectedDay } from '../domain/calendarUi';
import { useTodayKey } from '../hooks/useTodayKey';
import { DateChoiceMenu, type DatePreset } from './menu/DateChoiceMenu';
import { RepeatChoiceMenu } from './menu/RepeatChoiceMenu';
import { SnoozeChoiceMenu } from './menu/SnoozeChoiceMenu';
import { descriptionExpandsDialog } from './quickAdd/descriptionLayout';
import { RepeatPanel, type EndMode } from './quickAdd/RepeatPanel';
import { useLatest } from '../hooks/useLatest';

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
          ? (customStyles?.active || 'text-accent bg-accent-soft dark:bg-accent/20 dark:text-blue-300')
          : (customStyles?.inactive || 'text-secondary hover:text-ink hover:bg-hover')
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
  onUpdateCompletionDate?: (taskId: string, fromDateStr: string, toDateStr: string) => Promise<void> | void;
  onUnskipOccurrence?: (taskId: string, dateStr: string) => Promise<void> | void;
}

/**
 * Sleek bottom sheet for creating and editing routines.
 * Supports quick title/notes, a date choice menu, and repeat/recurrence rules.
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
  const isEditMode = Boolean(initialTask?.id);
  const titleRef = useRef<HTMLTextAreaElement>(null);
  const dateButtonRef = useRef<HTMLButtonElement>(null);
  const repeatButtonRef = useRef<HTMLButtonElement>(null);
  const historySectionRef = useRef<HTMLDivElement>(null);
  const [title, setTitle] = useState('');
  const [notes, setNotes] = useState('');
  const [dueAt, setDueAt] = useState<string | null>(null);
  const [isSomeday, setIsSomeday] = useState(false);
  const [completedDate, setCompletedDate] = useState<string | null>(null);
  const [panel, setPanel] = useState<'none' | 'repeat'>('none');
  const [dateMenuOpen, setDateMenuOpen] = useState(false);
  const [repeatMenuOpen, setRepeatMenuOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [keyboardInset, setKeyboardInset] = useState(0);

  // Recurrence states
  const [isRecurring, setIsRecurring] = useState(false);
  const [recurrenceType, setRecurrenceType] = useState<RecurrenceType>('fixed_interval');
  const [intervalValue, setIntervalValue] = useState(1);
  const [maxIntervalValue, setMaxIntervalValue] = useState(2);
  const [minInput, setMinInput] = useState('1');
  const [maxInput, setMaxInput] = useState('');
  const [intervalUnit, setIntervalUnit] = useState<IntervalUnit>('days');
  const [weekdays, setWeekdays] = useState<Weekday[]>([]);
  const [useMonthDay, setUseMonthDay] = useState(false);
  const [monthDay, setMonthDay] = useState(1);
  const defaultAnnualMonth = new Date().getMonth() + 1;
  const [annualStartMonth, setAnnualStartMonth] = useState(defaultAnnualMonth);
  const [annualStartDay, setAnnualStartDay] = useState(1);
  const [annualEndMonth, setAnnualEndMonth] = useState(defaultAnnualMonth);
  const [annualEndDay, setAnnualEndDay] = useState(() => daysInAnnualMonth(defaultAnnualMonth));
  const [endMode, setEndMode] = useState<EndMode>('never');
  const [endOnDate, setEndOnDate] = useState('');
  const [endAfterCount, setEndAfterCount] = useState('');
  const [initialLastDoneDate, setInitialLastDoneDate] = useState<string | null>(null);
  const [firstOpenDate, setFirstOpenDate] = useState<string | null>(null);
  const [alreadyDoneMenu, setAlreadyDoneMenu] = useState(false);
  const [localHistory, setLocalHistory] = useState<number[]>([]);
  const [localSkippedDates, setLocalSkippedDates] = useState<string[]>([]);
  const [snoozedUntil, setSnoozedUntil] = useState<string | null>(null);
  const [snoozeAnchorRect, setSnoozeAnchorRect] = useState<DOMRect | null>(null);
  const [moveScope, setMoveScope] = useState<RecurringMoveScope>('occurrence');
  const [appliedOpenFormKey, setAppliedOpenFormKey] = useState<Task | 'create' | null>(null);

  const todayStr = useTodayKey();
  const yesterdayStr = formatDate(addDays(parseDate(todayStr), -1));
  const tomorrowStr = formatDate(addDays(parseDate(todayStr), 1));

  if (!isOpen && keyboardInset !== 0) setKeyboardInset(0);
  if (isOpen && panel !== 'none' && keyboardInset !== 0 && typeof window !== 'undefined') {
    const vv = window.visualViewport;
    const activeInset = vv
      ? Math.max(0, Math.round(window.innerHeight - (vv.height + vv.offsetTop)))
      : 0;
    if (activeInset <= 100) setKeyboardInset(0);
  }

  // Visual viewport tracking for virtual keyboard
  useEffect(() => {
    if (!isOpen) return;
    if (typeof window === 'undefined') return;
    const vv = window.visualViewport;
    if (!vv) return;

    const update = () => {
      const activeInset = Math.max(0, Math.round(window.innerHeight - (vv.height + vv.offsetTop)));
      setKeyboardInset(activeInset > 100 ? activeInset : 0);
    };

    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    update();

    return () => {
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
    };
  }, [isOpen]);

  // When opening the Repeat panel, dismiss any text-field keyboard focus so the window can expand fully
  useEffect(() => {
    if (panel !== 'none') titleRef.current?.blur();
  }, [panel]);

  const defaultDueAtRef = useLatest(defaultDueAt);
  const defaultSomedayRef = useLatest(defaultSomeday);

  const applyCreateDefaults = useCallback((
    currentDefaultDueAt: string | null | undefined,
    startSomeday: boolean,
    currentTodayStr: string,
  ) => {
    setTitle('');
    setNotes('');
    setIsSomeday(startSomeday);
    setDueAt(
      startSomeday || currentDefaultDueAt === null
        ? null
        : dueAtForSelectedDay(currentDefaultDueAt, currentTodayStr)
    );
    setCompletedDate(null);
    setIsRecurring(false);
    setRecurrenceType('fixed_interval');
    setIntervalValue(1);
    setMaxIntervalValue(2);
    setMinInput('1');
    setMaxInput('');
    setIntervalUnit('days');
    setWeekdays([]);
    setUseMonthDay(false);
    setMonthDay(1);
    const curMonth = new Date().getMonth() + 1;
    setAnnualStartMonth(curMonth);
    setAnnualStartDay(1);
    setAnnualEndMonth(curMonth);
    setAnnualEndDay(daysInAnnualMonth(curMonth));
    setEndMode('never');
    setEndOnDate('');
    setEndAfterCount('');
    setInitialLastDoneDate(null);
    setFirstOpenDate(null);
    setAlreadyDoneMenu(false);
    setLocalHistory([]);
    setLocalSkippedDates([]);
    setSnoozedUntil(null);
    setSnoozeAnchorRect(null);
    setMoveScope('occurrence');
    setPanel('none');
    setDateMenuOpen(false);
    setRepeatMenuOpen(false);
  }, [
    setTitle,
    setNotes,
    setIsSomeday,
    setDueAt,
    setCompletedDate,
    setIntervalValue,
    setMaxIntervalValue,
    setMinInput,
    setMaxInput,
    setIntervalUnit,
    setWeekdays,
    setUseMonthDay,
    setMonthDay,
    setAnnualStartMonth,
    setAnnualStartDay,
    setAnnualEndMonth,
    setAnnualEndDay,
    setEndMode,
    setEndOnDate,
    setEndAfterCount,
    setInitialLastDoneDate,
    setFirstOpenDate,
    setAlreadyDoneMenu,
    setLocalHistory,
    setLocalSkippedDates,
    setSnoozedUntil,
    setSnoozeAnchorRect,
    setDateMenuOpen,
    setRepeatMenuOpen,
  ]);

  const resetForm = useCallback((options?: {
    focus?: boolean;
    dueAt?: string | null;
    someday?: boolean;
  }) => {
    const currentDefaultDueAt = options && 'dueAt' in options ? options.dueAt : defaultDueAtRef.current;
    const startSomeday = options && 'someday' in options ? Boolean(options.someday) : defaultSomedayRef.current;
    applyCreateDefaults(currentDefaultDueAt, startSomeday, formatDate(new Date()));
    if (options?.focus !== false) {
      titleRef.current?.focus({ preventScroll: true });
      window.requestAnimationFrame(() => {
        titleRef.current?.focus({ preventScroll: true });
      });
    }
  }, [applyCreateDefaults, defaultDueAtRef, defaultSomedayRef]);

  // Re-seed the draft when the sheet opens or the source task changes, before paint.
  const openFormKey = !isOpen ? null : (initialTask ?? 'create');
  if (openFormKey !== appliedOpenFormKey) {
    setAppliedOpenFormKey(openFormKey);
    if (openFormKey === 'create') {
      applyCreateDefaults(defaultDueAt, Boolean(defaultSomeday), formatDate(new Date()));
    } else if (initialTask) {
      setTitle(initialTask.title);
      setNotes(initialTask.notes || '');
      setCompletedDate(
        initialTask.completedAt != null ? formatDate(new Date(initialTask.completedAt)) : null
      );
      const hasRecurrence = !!initialTask.recurrence;
      const isAnnual = isAnnualWindow(initialTask);
      const isApprox = !isAnnual && isWindowPeriodic(initialTask);
      setIsRecurring(hasRecurrence);
      setLocalHistory([...(initialTask.completionHistory || [])]);
      setLocalSkippedDates([...(initialTask.skippedDates || [])]);
      setSnoozedUntil(initialTask.snoozedUntil ?? null);
      setSnoozeAnchorRect(null);
      setMoveScope('occurrence');
      setInitialLastDoneDate(null);
      setFirstOpenDate(initialTask.firstOpenDate ?? null);
      setAlreadyDoneMenu(false);

      if (initialTask.recurrence) {
        setIsSomeday(false);
        const r = initialTask.recurrence;
        if (isAnnual) {
          const firstWin = sanitizeAnnualWindow(r.annualWindows![0]);
          setRecurrenceType('annual_window');
          setDueAt(null);
          setAnnualStartMonth(firstWin.startMonth);
          setAnnualStartDay(firstWin.startDay);
          setAnnualEndMonth(firstWin.endMonth);
          setAnnualEndDay(firstWin.endDay);
          setIntervalValue(1);
          setMaxIntervalValue(2);
          setMinInput('1');
          setMaxInput('');
          setIntervalUnit('years');
          setWeekdays([]);
          setUseMonthDay(false);
          setMonthDay(1);
          if (r.endOnDate) {
            setEndMode('on_date');
            setEndOnDate(r.endOnDate);
          } else {
            setEndMode('never');
            setEndOnDate('');
          }
          setEndAfterCount('');
        } else if (isApprox) {
          const { min, max, unit } = getWindowBounds(r);
          setRecurrenceType('after_completion');
          setDueAt(null);
          setIntervalValue(min);
          setMaxIntervalValue(max);
          setMinInput(String(min));
          setMaxInput(String(max));
          setIntervalUnit(unit);
          setWeekdays([]);
          setUseMonthDay(false);
          setMonthDay(1);
          if (r.endOnDate) {
            setEndMode('on_date');
            setEndOnDate(r.endOnDate);
          } else {
            setEndMode('never');
            setEndOnDate('');
          }
          setEndAfterCount('');
        } else {
          setRecurrenceType('fixed_interval');
          setDueAt(initialTask.dueAt ? getDueDatePart(initialTask.dueAt) : null);
          setIntervalValue(r.intervalValue);
          setMaxIntervalValue(Math.max(r.intervalValue, r.intervalValue + 1));
          setMinInput(String(r.intervalValue));
          setMaxInput(String(Math.max(r.intervalValue, r.intervalValue + 1)));
          setIntervalUnit(r.intervalUnit);
          setWeekdays(r.weekdays ? [...r.weekdays] : []);
          setUseMonthDay(r.monthDay != null);
          setMonthDay(r.monthDay ?? 1);
          if (r.endOnDate) {
            setEndMode('on_date');
            setEndOnDate(r.endOnDate);
            setEndAfterCount('');
          } else if (r.endAfterCount != null && r.endAfterCount > 0) {
            setEndMode('after_count');
            setEndAfterCount(String(r.endAfterCount));
            setEndOnDate('');
          } else {
            setEndMode('never');
            setEndOnDate('');
            setEndAfterCount('');
          }
        }
      } else {
        const initialSomeday =
          isSomedayTask(initialTask) || (!initialTask.id && initialTask.someday === true);
        setIsSomeday(initialSomeday);
        setDueAt(
          initialSomeday
            ? null
            : initialTask.dueAt
              ? getDueDatePart(initialTask.dueAt)
              : !initialTask.id && initialTask.dueAt === undefined
                ? defaultSomeday || defaultDueAt === null
                  ? null
                  : dueAtForSelectedDay(defaultDueAt, formatDate(new Date()))
                : null
        );
        setRecurrenceType('fixed_interval');
        setIntervalValue(1);
        setMaxIntervalValue(2);
        setMinInput('1');
        setMaxInput('');
        setIntervalUnit('days');
        setWeekdays([]);
        setUseMonthDay(false);
        setMonthDay(1);
        const curMonth = new Date().getMonth() + 1;
        setAnnualStartMonth(curMonth);
        setAnnualStartDay(1);
        setAnnualEndMonth(curMonth);
        setAnnualEndDay(daysInAnnualMonth(curMonth));
        setEndMode('never');
        setEndOnDate('');
        setEndAfterCount('');
      }
      const openRepeatByDefault = !!initialTask.recurrence;
      setPanel(openRepeatByDefault ? 'repeat' : 'none');
      setDateMenuOpen(false);
      setRepeatMenuOpen(false);
      if (openRepeatByDefault) setKeyboardInset(0);
    }
  }

  useEffect(() => {
    if (!isOpen || initialTask?.recurrence) return;
    if (!initialTask) {
      titleRef.current?.focus({ preventScroll: true });
      window.requestAnimationFrame(() => {
        titleRef.current?.focus({ preventScroll: true });
      });
    }
    const t = window.setTimeout(() => titleRef.current?.focus({ preventScroll: true }), 60);
    return () => window.clearTimeout(t);
  }, [isOpen, initialTask]);

  if (!isOpen) return null;

  const canSubmit = title.trim().length > 0;
  const isApprox = isRecurring && recurrenceType === 'after_completion';
  const isWindowMode = isApprox || (isRecurring && recurrenceType === 'annual_window');
  const latestHistoryMs = getLatestCompletionMs({ completionHistory: localHistory });
  const latestHistoryDateStr = latestHistoryMs != null ? formatDate(new Date(latestHistoryMs)) : null;
  const approxHasCompletion = isApprox && (localHistory.length > 0 || !!initialLastDoneDate);

  const formatShortDate = (dStr: string) => {
    const [y, m, d] = dStr.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  };

  const formatStartChip = (dStr: string) => {
    if (dStr === todayStr) return 'Today';
    if (dStr === tomorrowStr) return 'Tomorrow';
    const [y, m, d] = dStr.split('-').map(Number);
    const opts: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric' };
    if (y !== Number(todayStr.slice(0, 4))) opts.year = 'numeric';
    return new Date(y, m - 1, d).toLocaleDateString(undefined, opts);
  };

  const datePart = dueAt ? dueAt.slice(0, 10) : '';
  const initialCompletedDate =
    initialTask?.id && initialTask.completedAt != null
      ? formatDate(new Date(initialTask.completedAt))
      : null;
  const isEditingCompletedDate = Boolean(
    initialCompletedDate && (!isRecurring || !!initialTask?.recurrence)
  );
  const choosingFirstOpen = isApprox && localHistory.length === 0 && !initialLastDoneDate && !alreadyDoneMenu;
  const datePreset: DatePreset = isEditingCompletedDate
    ? completedDate === todayStr
      ? 'today'
      : completedDate === yesterdayStr
        ? 'yesterday'
        : null
    : choosingFirstOpen
      ? !firstOpenDate
        ? 'none'
        : firstOpenDate === todayStr
          ? 'today'
          : firstOpenDate === tomorrowStr
            ? 'tomorrow'
            : null
      : isWindowMode
        ? initialLastDoneDate === todayStr
          ? 'today'
          : initialLastDoneDate
            ? null
            : 'none'
        : !dueAt
          ? isSomeday
            ? 'someday'
            : 'none'
          : datePart === todayStr
            ? 'today'
            : datePart === tomorrowStr
              ? 'tomorrow'
              : null;

  const dateChipLabel = isEditingCompletedDate
    ? !completedDate
      ? 'Completed'
      : completedDate === todayStr
        ? 'Done: Today'
        : completedDate === yesterdayStr
          ? 'Done: Yesterday'
          : `Done: ${formatShortDate(completedDate)}`
    : isWindowMode
      ? initialTask?.id && latestHistoryDateStr
        ? `Last done: ${latestHistoryDateStr === todayStr ? 'Today' : formatShortDate(latestHistoryDateStr)}`
        : initialLastDoneDate
          ? `Last done: ${initialLastDoneDate === todayStr ? 'Today' : formatShortDate(initialLastDoneDate)}`
          : isApprox && firstOpenDate
            ? `Starts ${formatStartChip(firstOpenDate)}`
            : 'Not done yet'
      : !dueAt
        ? isSomeday
          ? 'Someday'
          : 'Soon'
        : datePreset === 'today'
          ? 'Today'
          : datePreset === 'tomorrow'
            ? 'Tomorrow'
            : formatShortDate(datePart);

  const toggleWeekday = (d: Weekday) => {
    if (intervalUnit === 'days') {
      setIntervalUnit('weeks');
    }
    setWeekdays((prev) =>
      prev.includes(d) ? prev.filter((x) => x !== d) : [...prev, d]
    );
  };

  const handleSelectFixed = () => {
    const wasApprox = isRecurring && recurrenceType === 'after_completion';
    const wasWindow = wasApprox || (isRecurring && recurrenceType === 'annual_window');
    setIsSomeday(false);
    setIsRecurring(true);
    setRecurrenceType('fixed_interval');
    setPanel('repeat');
    if (minInput.trim() === '') {
      setMinInput(String(intervalValue));
    }
    if (wasWindow || !dueAt) {
      const anchorStr = latestHistoryDateStr ?? initialLastDoneDate;
      if (anchorStr) {
        const nextStr = formatDate(addInterval(parseDate(anchorStr), intervalValue, intervalUnit));
        setDueAt(nextStr < todayStr ? todayStr : nextStr);
      } else if (wasApprox && firstOpenDate) {
        setDueAt(firstOpenDate);
      } else {
        setDueAt(dueAtForSelectedDay(defaultDueAt, todayStr));
      }
    }
  };

  const handleSelectApproximate = () => {
    const wasOff = !isRecurring;
    const entering = wasOff || recurrenceType !== 'after_completion';
    const isNewApprox = !initialTask?.recurrence || initialTask.recurrence.type === 'annual_window';
    const carriedDate = dueAt ? getDueDatePart(dueAt) || null : null;
    setIsSomeday(false);
    setIsRecurring(true);
    setRecurrenceType('after_completion');
    setPanel('repeat');
    setDueAt(null);
    if (endMode === 'after_count') {
      setEndMode('never');
      setEndAfterCount('');
    }
    if (entering && localHistory.length === 0 && !initialLastDoneDate) {
      setFirstOpenDate((current) => carriedDate ?? current ?? todayStr);
    }
    if (entering) {
      if (wasOff && dueAt == null && intervalValue === 1 && intervalUnit === 'days') {
        setIntervalUnit('weeks');
      }
      if (isNewApprox && (wasOff || maxInput === '')) {
        setIntervalValue(1);
        setMaxIntervalValue(2);
        setMinInput('');
        setMaxInput('');
      } else {
        const clampedMax = Math.max(intervalValue, maxIntervalValue);
        setMaxIntervalValue(clampedMax);
        if (!isNewApprox || maxInput.trim() !== '') {
          setMaxInput(String(clampedMax));
        }
      }
    }
  };

  const handleSelectAnnualWindow = () => {
    setIsSomeday(false);
    setIsRecurring(true);
    setRecurrenceType('annual_window');
    setPanel('repeat');
    setDueAt(null);
    if (endMode === 'after_count') {
      setEndMode('never');
      setEndAfterCount('');
    }
  };

  const handleClearRepeat = () => {
    setIsRecurring(false);
    setSnoozedUntil(null);
    setPanel('none');
  };

  const safeMin = Math.min(999, Math.max(1, intervalValue));
  const parsedEndOnDate = endMode === 'on_date' && endOnDate.trim() ? endOnDate.trim() : null;
  let parsedEndAfterCount: number | null = null;
  if (endMode === 'after_count' && endAfterCount.trim()) {
    const countNum = parseInt(endAfterCount, 10);
    if (!Number.isNaN(countNum) && countNum > 0) {
      parsedEndAfterCount = countNum;
    }
  }
  const draftFixedRecurrence: RecurrenceRule = {
    type: 'fixed_interval',
    intervalValue: safeMin,
    intervalUnit,
    weekdays: intervalUnit === 'weeks' && weekdays.length > 0 ? weekdays : undefined,
    monthDay: intervalUnit === 'months' && useMonthDay ? monthDay : undefined,
    endOnDate: parsedEndOnDate,
    endAfterCount: parsedEndAfterCount,
  };

  const initialFromDate = initialTask?.dueAt ? getDueDatePart(initialTask.dueAt) : null;
  const canChooseRecurringMoveScope = Boolean(
    isEditMode &&
      initialTask &&
      isFixedRecurring(initialTask) &&
      initialTask.completedAt == null &&
      isRecurring &&
      recurrenceType === 'fixed_interval' &&
      initialFromDate &&
      recurrenceRulesEqual(initialTask.recurrence, draftFixedRecurrence)
  );
  const targetDatePart = dueAt ? getDueDatePart(dueAt) : null;
  const recurringDateChanged = Boolean(
    canChooseRecurringMoveScope &&
      initialFromDate &&
      targetDatePart &&
      targetDatePart !== initialFromDate
  );
  const recurringMoveAnalysis =
    recurringDateChanged && initialTask && initialFromDate && targetDatePart
      ? analyzeRecurringDateMove(initialTask, initialFromDate, targetDatePart, parseDate(todayStr))
      : null;
  const recurringTextChanged = Boolean(
    initialTask &&
      (initialTask.title !== title.trim() ||
        (initialTask.notes || undefined) !== (notes.trim() || undefined))
  );

  const handleSubmit = async () => {
    if (!canSubmit || isSubmitting) return;

    setIsSubmitting(true);
    try {
      let recurrence: RecurrenceRule | null = null;

      if (isRecurring) {
        if (recurrenceType === 'annual_window') {
          recurrence = {
            type: 'annual_window',
            intervalValue: 1,
            intervalUnit: 'years',
            annualWindows: [
              sanitizeAnnualWindow({
                startMonth: annualStartMonth,
                startDay: annualStartDay,
                endMonth: annualEndMonth,
                endDay: annualEndDay,
              }),
            ],
            endOnDate: parsedEndOnDate,
          };
        } else if (recurrenceType === 'after_completion') {
          const parsedMin = parseInt(minInput.trim(), 10);
          const hasMin = !Number.isNaN(parsedMin) && parsedMin >= 1;
          const parsedMax = parseInt(maxInput.trim(), 10);
          const hasMax = !Number.isNaN(parsedMax) && parsedMax >= 1;
          const approxMin = hasMin ? Math.min(999, parsedMin) : 1;
          const approxMax = hasMax
            ? Math.min(999, Math.max(approxMin, parsedMax))
            : hasMin
              ? approxMin
              : 2;
          recurrence = {
            type: 'after_completion',
            intervalValue: approxMin,
            maxIntervalValue: approxMax,
            intervalUnit,
            endOnDate: parsedEndOnDate,
          };
        } else {
          recurrence = draftFixedRecurrence;
        }
      }

      const seededHistory =
        (recurrence?.type === 'after_completion' || recurrence?.type === 'annual_window') &&
        localHistory.length === 0 &&
        initialLastDoneDate
          ? [completionTimestampForDate(initialLastDoneDate)]
          : undefined;

      const submittedDueAt =
        recurrence?.type === 'after_completion' || recurrence?.type === 'annual_window'
          ? null
          : dueAt || null;
      const submittedSomeday = !recurrence && !submittedDueAt && isSomeday;

      const activeSnoozedUntil =
        recurrence && snoozedUntil && snoozedUntil > todayStr ? snoozedUntil : null;
      const snoozeUntilPatch = recurrence
        ? activeSnoozedUntil
          ? { snoozedUntil: activeSnoozedUntil }
          : initialTask?.snoozedUntil != null
            ? { snoozedUntil: null }
            : {}
        : initialTask?.snoozedUntil != null
          ? { snoozedUntil: null }
          : {};
      const isFixedTarget = recurrence?.type === 'fixed_interval' && !(recurrence.maxIntervalValue != null && recurrence.maxIntervalValue >= recurrence.intervalValue);
      const keepEarlierSnoozeFrom =
        initialTask?.snoozedFrom &&
        initialTask?.snoozedUntil &&
        todayStr <= initialTask.snoozedUntil &&
        initialTask.snoozedFrom < todayStr;
      const snoozeFromPatch = isFixedTarget
        ? activeSnoozedUntil
          ? { snoozedFrom: keepEarlierSnoozeFrom ? initialTask!.snoozedFrom : todayStr }
          : initialTask?.snoozedFrom != null
            ? { snoozedFrom: null }
            : {}
        : initialTask?.snoozedFrom != null
          ? { snoozedFrom: null }
          : {};

      const payload: TaskInput = {
        id: initialTask?.id,
        title: title.trim(),
        notes: notes.trim() || undefined,
        dueAt: submittedDueAt,
        someday: submittedSomeday,
        recurrence,
        ...(recurrence?.type === 'after_completion'
          ? { firstOpenDate }
          : initialTask?.firstOpenDate != null
            ? { firstOpenDate: null }
            : {}),
        ...snoozeUntilPatch,
        ...snoozeFromPatch,
        ...(seededHistory ? { completionHistory: seededHistory } : {}),
      };
      const saved = recurringDateChanged
        ? await onSave(payload, { recurringMoveScope: moveScope })
        : await onSave(payload);

      if (saved === false) {
        return;
      }

      if (
        isEditingCompletedDate &&
        initialTask?.id &&
        initialCompletedDate &&
        completedDate &&
        completedDate !== initialCompletedDate
      ) {
        await onUpdateCompletionDate?.(initialTask.id, initialCompletedDate, completedDate);
      }

      if (initialTask) {
        onClose();
      } else {
        resetForm();
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const onTitleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void handleSubmit();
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
      void handleSubmit();
    }
  };

  const dateMenuMode = isEditingCompletedDate
    ? 'completed'
    : choosingFirstOpen
      ? 'first_open'
      : isWindowMode
        ? 'last_done'
        : 'due';
  const choosingStart = isApprox && !approxHasCompletion;
  const dateChipShowsMenu = !(
    !isEditingCompletedDate && isWindowMode && initialTask?.id && localHistory.length > 0
  );
  const dateChipControl = (
    <ToolButton
      label={
        isEditingCompletedDate
          ? 'Completed date'
          : choosingStart
            ? 'Starts'
            : isWindowMode
              ? 'Last done'
              : 'Date'
      }
      active={
        isEditingCompletedDate
          ? dateMenuOpen || !!completedDate
          : choosingStart
            ? dateMenuOpen || !!firstOpenDate
            : isWindowMode
              ? dateMenuOpen || !!initialLastDoneDate || localHistory.length > 0
              : dateMenuOpen || !!dueAt || isSomeday
      }
      onClick={() => {
        setRepeatMenuOpen(false);
        if (!dateChipShowsMenu) {
          setDateMenuOpen(false);
          setPanel('repeat');
          window.requestAnimationFrame(() => {
            historySectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          });
        } else {
          setAlreadyDoneMenu(!!initialLastDoneDate);
          setDateMenuOpen((open) => !open);
        }
      }}
      extraClass="shrink-0"
      popup={dateChipShowsMenu ? { expanded: dateMenuOpen, controlsId: 'date-choice-menu' } : undefined}
      ref={dateChipShowsMenu ? dateButtonRef : undefined}
    >
      <span className="inline-flex items-center gap-1.5 px-1 text-[14px] sm:text-[15px] font-semibold">
        {!isEditingCompletedDate && !choosingStart && !isWindowMode && isSomeday ? (
          <Cloud className="w-4 h-4 stroke-[2.2]" />
        ) : isEditingCompletedDate || choosingStart || !isWindowMode ? (
          <Calendar className="w-4 h-4 stroke-[2.2]" />
        ) : (
          <Clock className="w-4 h-4 stroke-[2.2]" />
        )}
        <span>{dateChipLabel}</span>
      </span>
    </ToolButton>
  );

  const repeatChipControl = (
    <ToolButton
      label="Repeat"
      active={panel === 'repeat' || isRecurring || repeatMenuOpen}
      onClick={() => {
        setDateMenuOpen(false);
        if (!isRecurring) {
          setRepeatMenuOpen((open) => !open);
        } else if (panel !== 'repeat') {
          titleRef.current?.blur();
          setKeyboardInset(0);
          setPanel('repeat');
        } else {
          setRepeatMenuOpen((open) => !open);
        }
      }}
      extraClass="shrink-0"
      customStyles={{
        active: 'bg-accent text-white border border-accent shadow-sm shadow-accent/25',
        inactive: 'bg-surface text-secondary border border-line hover:text-ink shadow-xs',
      }}
      popup={{ expanded: repeatMenuOpen, controlsId: 'repeat-choice-menu' }}
      ref={repeatButtonRef}
    >
      <span className="inline-flex items-center gap-1.5 px-1 text-[14px] sm:text-[15px] font-semibold">
        <RefreshCw className="w-4 h-4 stroke-[2.2]" />
        <span>
          {!isRecurring
            ? 'Repeat'
            : recurrenceType === 'after_completion'
              ? 'Approx'
              : recurrenceType === 'annual_window'
                ? 'Yearly'
                : 'Fixed'}
        </span>
      </span>
    </ToolButton>
  );

  const repeatPanelEl = panel === 'repeat' && (
    <RepeatPanel
      recurrenceType={recurrenceType}
      intervalValue={intervalValue}
      setIntervalValue={setIntervalValue}
      maxIntervalValue={maxIntervalValue}
      setMaxIntervalValue={setMaxIntervalValue}
      minInput={minInput}
      setMinInput={setMinInput}
      maxInput={maxInput}
      setMaxInput={setMaxInput}
      intervalUnit={intervalUnit}
      setIntervalUnit={setIntervalUnit}
      weekdays={weekdays}
      toggleWeekday={toggleWeekday}
      useMonthDay={useMonthDay}
      setUseMonthDay={setUseMonthDay}
      monthDay={monthDay}
      setMonthDay={setMonthDay}
      setWeekdays={setWeekdays}
      annualStartMonth={annualStartMonth}
      setAnnualStartMonth={setAnnualStartMonth}
      annualStartDay={annualStartDay}
      setAnnualStartDay={setAnnualStartDay}
      annualEndMonth={annualEndMonth}
      setAnnualEndMonth={setAnnualEndMonth}
      annualEndDay={annualEndDay}
      setAnnualEndDay={setAnnualEndDay}
      endMode={endMode}
      setEndMode={setEndMode}
      endOnDate={endOnDate}
      setEndOnDate={setEndOnDate}
      endAfterCount={endAfterCount}
      setEndAfterCount={setEndAfterCount}
      initialTaskId={initialTask?.id}
      todayStr={todayStr}
      localHistory={localHistory}
      setLocalHistory={setLocalHistory}
      historySectionRef={historySectionRef}
      onLogCompletionDate={onLogCompletionDate}
      onRemoveCompletionTimestamp={onRemoveCompletionTimestamp}
      localSkippedDates={localSkippedDates}
      setLocalSkippedDates={setLocalSkippedDates}
      onUnskipOccurrence={onUnskipOccurrence}
      snoozedUntil={snoozedUntil}
      onOpenSnoozeMenu={(rect) => setSnoozeAnchorRect(rect)}
      onClearSnooze={() => setSnoozedUntil(null)}
    />
  );

  const snoozeBannerEl =
    isRecurring && !isEditingCompletedDate && snoozedUntil && snoozedUntil > todayStr ? (
      <div
        data-testid="quick-add-snooze-banner"
        className="mx-4 mb-1.5 px-3 py-1.5 rounded-xl bg-indigo-500/10 border border-indigo-500/20 flex items-center justify-between gap-2 text-xs sm:text-sm"
      >
        <span className="inline-flex items-center gap-1.5 font-medium text-ink truncate">
          <Moon className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
          <span className="truncate">
            Snoozed until {formatShortSnoozeDate(snoozedUntil, parseDate(todayStr))}
          </span>
        </span>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={(e) => setSnoozeAnchorRect(e.currentTarget.getBoundingClientRect())}
            className="px-2 py-0.5 rounded-md font-semibold text-indigo-600 dark:text-indigo-300 hover:bg-indigo-500/15 transition-colors cursor-pointer"
          >
            Change
          </button>
          <button
            type="button"
            onClick={() => setSnoozedUntil(null)}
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
          firstOpenDate,
          completionHistory: localHistory,
        }
      : null,
    parseDate(todayStr)
  );

  const recurringMoveBannerEl =
    recurringMoveAnalysis && initialFromDate && targetDatePart ? (() => {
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
                moveScope === 'series'
                  ? 'bg-accent text-white shadow-xs'
                  : 'text-secondary hover:text-ink'
              }`}
            >
              Move recurring task
            </button>
          </div>
          <p className="text-xs text-secondary leading-snug">
            {moveScope === 'occurrence'
              ? `Move ${fromLabel} to ${toLabel}. Repeats stay ${recurringMoveAnalysis.currentScheduleLabel}.`
              : recurringMoveAnalysis.isDaily
                ? `Start daily schedule on ${toLabel}. Past occurrences stay in history.`
                : `Change schedule to ${recurringMoveAnalysis.nextScheduleLabel}, starting ${toLabel}. Past occurrences stay in history.`}
          </p>
          {moveScope === 'occurrence' && recurringMoveAnalysis.hasCollisionOnTarget && (
            <p className="text-xs font-medium text-amber-600 dark:text-amber-400">
              Already scheduled on {toLabel} — this will combine with that occurrence.
            </p>
          )}
          {moveScope === 'series' && recurringMoveAnalysis.endDateExtendedTo && (
            <p className="text-xs font-medium text-accent">
              End date extends to {recurringMoveAnalysis.endDateExtendedTo}.
            </p>
          )}
          {moveScope === 'occurrence' && recurringTextChanged && (
            <p className="text-xs text-muted">
              Title and notes changes will apply to the recurring task.
            </p>
          )}
        </div>
      );
    })() : null;

  const choiceMenusEl = (
    <>
      <DateChoiceMenu
        open={dateMenuOpen}
        anchorRef={dateButtonRef}
        active={datePreset}
        mode={dateMenuMode}
        allowNoDate={!isRecurring && !isEditingCompletedDate}
        allowSomeday={!isRecurring && !isEditingCompletedDate}
        maxDate={dateMenuMode === 'last_done' || dateMenuMode === 'completed' ? todayStr : undefined}
        recurringMoveScope={canChooseRecurringMoveScope ? moveScope : undefined}
        onRecurringMoveScopeChange={canChooseRecurringMoveScope ? setMoveScope : undefined}
        dateValue={
          dateMenuMode === 'completed'
            ? (completedDate ?? '')
            : dateMenuMode === 'first_open'
              ? (firstOpenDate ?? '')
              : isWindowMode
                ? (initialLastDoneDate ?? '')
                : datePart
        }
        onClose={() => {
          setDateMenuOpen(false);
          setAlreadyDoneMenu(false);
        }}
        onToday={() => {
          if (dateMenuMode === 'completed') {
            setCompletedDate(todayStr);
          } else if (dateMenuMode === 'first_open') {
            setFirstOpenDate(todayStr);
            setInitialLastDoneDate(null);
          } else if (isWindowMode) setInitialLastDoneDate(todayStr);
          else {
            setIsSomeday(false);
            setDueAt(todayStr);
          }
        }}
        onYesterday={
          dateMenuMode === 'completed' ? () => setCompletedDate(yesterdayStr) : undefined
        }
        onTomorrow={
          dateMenuMode === 'completed'
            ? undefined
            : dateMenuMode === 'first_open'
              ? () => {
                  setFirstOpenDate(tomorrowStr);
                  setInitialLastDoneDate(null);
                }
              : isWindowMode
                ? undefined
                : () => {
                    setIsSomeday(false);
                    setDueAt(tomorrowStr);
                  }
        }
        onNoDate={() => {
          if (dateMenuMode === 'completed') return;
          if (dateMenuMode === 'first_open') {
            setFirstOpenDate(null);
            setInitialLastDoneDate(null);
          } else if (isWindowMode) setInitialLastDoneDate(null);
          else {
            setIsSomeday(false);
            setDueAt(null);
          }
        }}
        onSomeday={() => {
          setDueAt(null);
          setIsSomeday(true);
        }}
        onAlreadyDone={() => setAlreadyDoneMenu(true)}
        onDatePicked={(val) => {
          if (dateMenuMode === 'completed') {
            setCompletedDate(val);
          } else if (dateMenuMode === 'first_open') {
            setFirstOpenDate(val);
            setInitialLastDoneDate(null);
          } else if (isWindowMode) setInitialLastDoneDate(val);
          else {
            setIsSomeday(false);
            setDueAt(val);
          }
        }}
      />
      <RepeatChoiceMenu
        open={repeatMenuOpen}
        anchorRef={repeatButtonRef}
        active={isRecurring ? recurrenceType : null}
        onClose={() => setRepeatMenuOpen(false)}
        onSelectFixed={handleSelectFixed}
        onSelectApproximate={handleSelectApproximate}
        onSelectAnnualWindow={handleSelectAnnualWindow}
        onClearRepeat={handleClearRepeat}
      />
      <SnoozeChoiceMenu
        open={!!snoozeAnchorRect}
        anchorRect={snoozeAnchorRect}
        todayStr={todayStr}
        minDate={snoozeMinDate}
        currentSnoozedUntil={snoozedUntil}
        onClose={() => setSnoozeAnchorRect(null)}
        onSelectDate={(dateStr) => setSnoozedUntil(dateStr)}
        onUnsnooze={() => setSnoozedUntil(null)}
      />
    </>
  );

  if (presentation === 'drawer') {
    return (
      <>
        <aside
          data-testid="quick-add-sheet"
          data-presentation="drawer"
          role="dialog"
          aria-label={isEditMode ? 'Edit routine' : 'Add routine'}
          className={`${
            overlayDrawer
              ? 'absolute inset-y-0 right-0 z-40 shadow-[-8px_0_28px_var(--shadow-color)] min-[1680px]:static min-[1680px]:shadow-none'
              : 'relative z-20 shrink-0'
          } w-[380px] xl:w-[420px] max-w-[calc(100%-24px)] h-full bg-elevated border-l border-line flex flex-col overflow-hidden`}
        >
          <div className="shrink-0 h-14 px-5 border-b border-line flex items-center justify-between gap-2">
            <span className="text-[14px] font-bold uppercase tracking-wider text-secondary">
              {isEditMode ? 'Edit Routine' : 'New Routine'}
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
              <div
                className="autogrow-field w-full py-1.5 text-[20px] font-semibold leading-snug text-ink"
                data-replicated-value={title || (isEditMode ? 'Routine title' : 'What would you like to do?')}
                style={{ '--autogrow-min': '1lh', '--autogrow-max': '8lh' } as React.CSSProperties}
              >
                <textarea
                  ref={titleRef}
                  name="routine_title"
                  id="routine_title"
                  rows={1}
                  value={title}
                  onChange={(e) => setTitle(e.target.value.replace(/[\r\n]+/g, ' '))}
                  onKeyDown={onTitleKeyDown}
                  enterKeyHint="done"
                  autoComplete="off"
                  placeholder={isEditMode ? 'Routine title' : 'What would you like to do?'}
                  aria-label="Routine title"
                  className="w-full bg-transparent text-ink placeholder:text-muted outline-none resize-none wrap-break-word"
                />
              </div>
              <div
                className="autogrow-field w-full py-1.5 text-[15px] leading-relaxed text-ink"
                data-replicated-value={notes || 'Description (optional)'}
                style={{ '--autogrow-min': '4lh' } as React.CSSProperties}
              >
                <textarea
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  onKeyDown={onNotesKeyDown}
                  autoComplete="off"
                  placeholder="Description (optional)"
                  aria-label="Description"
                  rows={4}
                  className="w-full bg-transparent text-ink placeholder:text-muted/70 outline-none resize-none wrap-break-word"
                />
              </div>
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
            {isEditMode && initialTask && onRequestDelete ? (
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
              <button
                type="button"
                aria-label={isEditMode ? 'Save routine' : 'Create routine'}
                disabled={!canSubmit || isSubmitting}
                onClick={() => void handleSubmit()}
                className={`inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl text-[14px] font-bold tracking-wide transition-all ${
                  canSubmit && !isSubmitting
                    ? 'bg-accent hover:bg-accent-hover active:scale-95 text-white shadow-sm shadow-accent/25 cursor-pointer'
                    : 'bg-zinc-200 dark:bg-zinc-700 text-zinc-400 dark:text-zinc-500 cursor-not-allowed'
                }`}
              >
                {isEditMode ? (
                  <Check className="w-4 h-4 stroke-[3]" />
                ) : (
                  <Plus className="w-4 h-4 stroke-[3]" />
                )}
                <span>{isEditMode ? 'Save' : 'Create'}</span>
              </button>
            </div>
          </div>
        </aside>
        {choiceMenusEl}
      </>
    );
  }

  const expanded = descriptionExpandsDialog(notes);

  const shellClass = expanded
    ? 'fixed inset-0 z-[60] flex flex-col bg-elevated overflow-y-auto pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]'
    : 'relative w-full max-w-xl sm:max-w-2xl flex flex-col bg-elevated rounded-2xl sm:rounded-3xl border border-line/80 shadow-2xl overflow-y-auto';

  const dialogStyle: React.CSSProperties | undefined = expanded
    ? undefined
    : {
        maxHeight: keyboardInset > 0
          ? `calc(100dvh - ${keyboardInset}px - max(24px, env(safe-area-inset-top)))`
          : 'calc(100dvh - max(16px, env(safe-area-inset-top)) - max(16px, env(safe-area-inset-bottom)))',
      };

  return (
    <div
      className={
        expanded
          ? 'fixed inset-0 z-[60]'
          : `fixed inset-0 z-[60] flex items-start justify-center p-2.5 sm:p-5 compact-landscape:p-2 ${
              panel !== 'none'
                ? 'pt-[max(8px,env(safe-area-inset-top))] sm:pt-6 compact-landscape:pt-2'
                : 'pt-[max(12px,env(safe-area-inset-top))] sm:pt-14 compact-landscape:pt-2'
            }`
      }
      data-testid="quick-add-sheet"
    >
      <button
        type="button"
        className="fixed inset-0 bg-black/40 backdrop-blur-[2px]"
        aria-label="Dismiss"
        onClick={onClose}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={isEditMode ? 'Edit routine' : 'Add routine'}
        className={shellClass}
        style={dialogStyle}
        onClick={(e) => e.stopPropagation()}
      >

        {expanded && (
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
              {isEditMode ? 'Edit Routine' : 'New Routine'}
            </span>
            {isEditMode && initialTask && onRequestDelete && (
              <button
                type="button"
                onClick={() => onRequestDelete(initialTask)}
                aria-label="Delete routine"
                className="w-10 h-10 flex items-center justify-center rounded-lg text-overdue hover:bg-red-500/10 transition-colors cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            )}
          </div>
        )}

        {!expanded && (
          <div className="flex items-center justify-between px-4 sm:px-5 pt-1.5 pb-0.5">
            <span className="text-xs font-bold uppercase tracking-wider text-secondary">
              {isEditMode ? 'Edit Routine' : 'New Routine'}
            </span>
            <div className="flex items-center gap-0.5">
              {isEditMode && initialTask && onRequestDelete && (
                <button
                  type="button"
                  onClick={() => onRequestDelete(initialTask)}
                  aria-label="Delete routine"
                  className="w-9 h-9 flex items-center justify-center text-overdue hover:bg-red-500/10 rounded-lg transition-colors cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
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
          <div
            className="autogrow-field w-full py-1.5 text-[20px] sm:text-[22px] font-semibold leading-snug text-ink"
            data-replicated-value={title || (isEditMode ? 'Routine title' : 'What would you like to do?')}
            style={{ '--autogrow-min': '1lh', '--autogrow-max': '8lh' } as React.CSSProperties}
          >
            <textarea
              ref={titleRef}
              name="routine_title"
              id="routine_title"
              rows={1}
              value={title}
              onChange={(e) => setTitle(e.target.value.replace(/[\r\n]+/g, ' '))}
              onKeyDown={onTitleKeyDown}
              enterKeyHint="done"
              autoComplete="off"
              placeholder={isEditMode ? 'Routine title' : 'What would you like to do?'}
              aria-label="Routine title"
              className="w-full bg-transparent text-ink placeholder:text-muted outline-none resize-none wrap-break-word"
            />
          </div>
          <div
            className="autogrow-field w-full py-1 text-[15px] sm:text-[16px] leading-relaxed text-ink"
            data-replicated-value={notes || 'Description (optional)'}
            style={{ '--autogrow-min': expanded ? '6lh' : '1lh' } as React.CSSProperties}
          >
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              onKeyDown={onNotesKeyDown}
              autoComplete="off"
              placeholder="Description (optional)"
              aria-label="Description"
              rows={expanded ? 6 : 1}
              className="w-full bg-transparent text-ink placeholder:text-muted/70 outline-none resize-none wrap-break-word"
            />
          </div>
        </div>

        {snoozeBannerEl}
        {recurringMoveBannerEl}

        {/* Toolbar */}
        <div className="flex items-center gap-1.5 px-3 pt-1 pb-2 flex-nowrap min-w-0">
          {dateChipControl}
          {repeatChipControl}

          <div className="flex-1 min-w-1" />
          <button
            type="button"
            aria-label={isEditMode ? 'Save routine' : 'Create routine'}
            disabled={!canSubmit || isSubmitting}
            onClick={() => void handleSubmit()}
            className={`shrink-0 inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl text-[14px] sm:text-[15px] font-bold tracking-wide transition-all ${
              canSubmit && !isSubmitting
                ? 'bg-accent hover:bg-accent-hover active:scale-95 text-white shadow-md shadow-accent/25 cursor-pointer'
                : 'bg-zinc-200 dark:bg-zinc-700 text-zinc-400 dark:text-zinc-500 cursor-not-allowed'
            }`}
          >
            {isEditMode ? (
              <Check className="w-4 h-4 stroke-[3]" />
            ) : (
              <Plus className="w-4 h-4 stroke-[3]" />
            )}
            <span>{isEditMode ? 'Save' : 'Create'}</span>
          </button>
        </div>

        {/* Repeat Panel */}
        {repeatPanelEl}
      </div>
      {choiceMenusEl}
    </div>
  );
}
