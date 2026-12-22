import { useCallback, useRef, useState } from 'react';
import { daysInAnnualMonth, sanitizeAnnualWindow } from '../../domain/annualWindow';
import { dueAtForSelectedDay } from '../calendar/calendarNav';
import {
  addDays,
  addInterval,
  completionTimestampForDate,
  formatDate,
  getDueDatePart,
  parseDate,
} from '../../domain/dateUtils';
import {
  analyzeRecurringDateMove,
  recurrenceRulesEqual,
  type RecurringMoveScope,
} from '../../domain/moveRecurring';
import {
  getLatestCompletionMs,
  getWindowBounds,
  isAnnualWindow,
  isFixedRecurring,
  isSomedayTask,
  isWindowPeriodic,
} from '../../domain/taskPredicates';
import { useLatest } from '../../hooks/useLatest';
import { useTodayKey } from '../../hooks/useTodayKey';
import type {
  IntervalUnit,
  RecurrenceRule,
  RecurrenceType,
  Task,
  TaskInput,
  Weekday,
} from '../../types/task';
import type { DatePreset } from '../menu/DateChoiceMenu';

export type EndMode = 'never' | 'on_date' | 'after_count';

interface UseQuickAddFormParams {
  isOpen: boolean;
  initialTask: Task | null;
  defaultDueAt?: string | null;
  defaultSomeday: boolean;
  onSave: (
    task: TaskInput,
    options?: { recurringMoveScope?: RecurringMoveScope }
  ) => boolean | void | Promise<boolean | void>;
  onClose: () => void;
  onUpdateCompletionDate?: (
    taskId: string,
    fromDateStr: string,
    toDateStr: string
  ) => Promise<void> | void;
  onOpenRepeatSeeded?: () => void;
}

function formatShortDate(dStr: string): string {
  const [y, m, d] = dStr.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function useQuickAddForm({
  isOpen,
  initialTask,
  defaultDueAt,
  defaultSomeday,
  onSave,
  onClose,
  onUpdateCompletionDate,
  onOpenRepeatSeeded,
}: UseQuickAddFormParams) {
  const isEditMode = Boolean(initialTask?.id);
  const titleRef = useRef<HTMLTextAreaElement>(null);

  const [title, setTitle] = useState('');
  const [notes, setNotes] = useState('');
  const [dueAt, setDueAt] = useState<string | null>(null);
  const [isSomeday, setIsSomeday] = useState(false);
  const [completedDate, setCompletedDate] = useState<string | null>(null);
  const [panel, setPanel] = useState<'none' | 'repeat'>('none');
  const [dateMenuOpen, setDateMenuOpen] = useState(false);
  const [repeatMenuOpen, setRepeatMenuOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Recurrence state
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

  const defaultDueAtRef = useLatest(defaultDueAt);
  const defaultSomedayRef = useLatest(defaultSomeday);

  const applyCreateDefaults = useCallback(
    (
      currentDefaultDueAt: string | null | undefined,
      startSomeday: boolean,
      currentTodayStr: string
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
    },
    []
  );

  const resetForm = useCallback(
    (options?: { focus?: boolean; dueAt?: string | null; someday?: boolean }) => {
      const currentDefaultDueAt =
        options && 'dueAt' in options ? options.dueAt : defaultDueAtRef.current;
      const startSomeday =
        options && 'someday' in options ? Boolean(options.someday) : defaultSomedayRef.current;
      applyCreateDefaults(currentDefaultDueAt, startSomeday, formatDate(new Date()));
      if (options?.focus !== false) {
        titleRef.current?.focus({ preventScroll: true });
        window.requestAnimationFrame(() => {
          titleRef.current?.focus({ preventScroll: true });
        });
      }
    },
    [applyCreateDefaults, defaultDueAtRef, defaultSomedayRef]
  );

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
      const isApproxTask = !isAnnual && isWindowPeriodic(initialTask);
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
        } else if (isApproxTask) {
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
      if (openRepeatByDefault) onOpenRepeatSeeded?.();
    }
  }

  const canSubmit = title.trim().length > 0;
  const isApprox = isRecurring && recurrenceType === 'after_completion';
  const isWindowMode = isApprox || (isRecurring && recurrenceType === 'annual_window');
  const latestHistoryMs = getLatestCompletionMs({ completionHistory: localHistory });
  const latestHistoryDateStr =
    latestHistoryMs != null ? formatDate(new Date(latestHistoryMs)) : null;
  const approxHasCompletion = isApprox && (localHistory.length > 0 || !!initialLastDoneDate);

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
  const choosingFirstOpen =
    isApprox && localHistory.length === 0 && !initialLastDoneDate && !alreadyDoneMenu;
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
    setWeekdays((prev) => (prev.includes(d) ? prev.filter((x) => x !== d) : [...prev, d]));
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
      const isFixedTarget =
        recurrence?.type === 'fixed_interval' &&
        !(recurrence.maxIntervalValue != null && recurrence.maxIntervalValue >= recurrence.intervalValue);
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

  return {
    isEditMode,
    titleRef,
    title,
    setTitle,
    notes,
    setNotes,
    dueAt,
    setDueAt,
    isSomeday,
    setIsSomeday,
    completedDate,
    setCompletedDate,
    panel,
    setPanel,
    dateMenuOpen,
    setDateMenuOpen,
    repeatMenuOpen,
    setRepeatMenuOpen,
    isSubmitting,
    isRecurring,
    recurrenceType,
    todayStr,
    yesterdayStr,
    tomorrowStr,
    canSubmit,
    isApprox,
    isWindowMode,
    approxHasCompletion,
    datePart,
    isEditingCompletedDate,
    choosingFirstOpen,
    datePreset,
    dateChipLabel,
    initialLastDoneDate,
    setInitialLastDoneDate,
    firstOpenDate,
    setFirstOpenDate,
    setAlreadyDoneMenu,
    initialFromDate,
    targetDatePart,
    canChooseRecurringMoveScope,
    moveScope,
    setMoveScope,
    recurringMoveAnalysis,
    recurringTextChanged,
    handleSelectFixed,
    handleSelectApproximate,
    handleSelectAnnualWindow,
    handleClearRepeat,
    handleSubmit,
    fixed: {
      intervalValue,
      setIntervalValue,
      minInput,
      setMinInput,
      intervalUnit,
      setIntervalUnit,
      weekdays,
      toggleWeekday,
      setWeekdays,
      useMonthDay,
      setUseMonthDay,
      monthDay,
      setMonthDay,
      localSkippedDates,
      setLocalSkippedDates,
    },
    approx: {
      intervalValue,
      setIntervalValue,
      setMaxIntervalValue,
      minInput,
      setMinInput,
      maxInput,
      setMaxInput,
      intervalUnit,
      setIntervalUnit,
    },
    annual: {
      startMonth: annualStartMonth,
      setStartMonth: setAnnualStartMonth,
      startDay: annualStartDay,
      setStartDay: setAnnualStartDay,
      endMonth: annualEndMonth,
      setEndMonth: setAnnualEndMonth,
      endDay: annualEndDay,
      setEndDay: setAnnualEndDay,
    },
    end: {
      endMode,
      setEndMode,
      endOnDate,
      setEndOnDate,
      endAfterCount,
      setEndAfterCount,
    },
    history: {
      localHistory,
      setLocalHistory,
    },
    snooze: {
      snoozedUntil,
      setSnoozedUntil,
      snoozeAnchorRect,
      setSnoozeAnchorRect,
    },
  };
}
