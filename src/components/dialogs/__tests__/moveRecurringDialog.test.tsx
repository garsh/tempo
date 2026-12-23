// @vitest-environment happy-dom
import { act, createRef, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Task } from '../../../types/task';
import { MoveRecurringDialog } from '../MoveRecurringDialog';
import { ChangeDatePicker, type ChangeDatePickerHandle } from '../ChangeDatePicker';
import { QuickAddSheet } from '../../quickAdd/QuickAddSheet';
import { RecurringTasksView } from '../../RecurringTasksView';
import { addDays, completionTimestampForDate, formatDate, parseDate } from '../../../domain/dateUtils';
function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  setter.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

function mount(ui: ReactElement) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  act(() => {
    root.render(ui);
  });
  return {
    container,
    rerender(nextUi: ReactElement) {
      act(() => {
        root.render(nextUi);
      });
    },
    unmount() {
      act(() => root.unmount());
      container.remove();
    },
  };
}

function pointerEvent(type: 'pointerdown' | 'pointerup', clientX: number, clientY: number) {
  return new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX,
    clientY,
  });
}

function makeRecurringTask(overrides: Partial<Task> = {}): Task {
  return {
    id: 'rec-1',
    title: 'Take out recycling',
    dueAt: '2026-11-21',
    startDate: '2026-11-07',
    recurrence: {
      type: 'fixed_interval',
      intervalValue: 1,
      intervalUnit: 'weeks',
      weekdays: [6], // Sat
    },
    completionHistory: [],
    createdAt: 1000,
    updatedAt: 1000,
    ...overrides,
  };
}

describe('MoveRecurringDialog & entry-point wiring', () => {
  const mounted: Array<() => void> = [];

  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    while (mounted.length > 0) {
      mounted.pop()!();
    }
    vi.restoreAllMocks();
  });

  it('opens native <dialog> via showModal(), defaults to Only this occurrence, shows schedule previews, and calls choice handlers with target date', async () => {
    const showModalSpy = vi.spyOn(HTMLDialogElement.prototype, 'showModal');
    const onClose = vi.fn();
    const onMoveOccurrence = vi.fn();
    const onMoveSeries = vi.fn();
    const task = makeRecurringTask();

    const view = mount(
      <MoveRecurringDialog
        isOpen={true}
        task={task}
        fromDate="2026-11-21"
        toDate="2026-11-22"
        textChanged={true}
        today={parseDate('2026-11-21')}
        onClose={onClose}
        onMoveOccurrence={onMoveOccurrence}
        onMoveSeries={onMoveSeries}
      />
    );
    mounted.push(view.unmount);

    const dialog = view.container.querySelector('dialog')!;
    expect(dialog).not.toBeNull();
    expect(showModalSpy).toHaveBeenCalledTimes(1);
    expect(dialog.open).toBe(true);
    expect(dialog.textContent).toContain('Only this occurrence');
    expect(dialog.textContent).toContain('Every Sat');
    expect(dialog.textContent).toContain('Move recurring task');
    expect(dialog.textContent).toContain('Every Sun');
    expect(dialog.textContent).toContain('Title and notes changes will apply to the recurring task');

    const occCard = dialog.querySelector<HTMLLabelElement>('[data-testid="move-occurrence-only-btn"]')!;
    const occRadio = occCard.querySelector<HTMLInputElement>('input[type="radio"]')!;
    expect(occRadio.checked).toBe(true);

    const confirmBtn = dialog.querySelector<HTMLButtonElement>('[data-testid="move-recurring-confirm-btn"]')!;
    await act(async () => {
      confirmBtn.click();
    });
    expect(onMoveOccurrence).toHaveBeenCalledTimes(1);
    expect(onMoveOccurrence).toHaveBeenCalledWith('2026-11-22');
    expect(onMoveSeries).not.toHaveBeenCalled();
  });

  it('defaults target date when toDate is omitted, updates preview via date input & presets, and supports Move recurring task', async () => {
    const onMoveOccurrence = vi.fn();
    const onMoveSeries = vi.fn();
    const task = makeRecurringTask({
      recurrence: {
        type: 'fixed_interval',
        intervalValue: 1,
        intervalUnit: 'weeks',
        weekdays: [1, 3, 5], // Mon, Wed, Fri
      },
      startDate: '2026-11-02',
      dueAt: '2026-11-25',
    });

    const view = mount(
      <MoveRecurringDialog
        isOpen={true}
        task={task}
        fromDate="2026-11-25" // Wed (future -> defaults to next day Thu 2026-11-26)
        today={parseDate('2026-11-21')}
        onClose={vi.fn()}
        onMoveOccurrence={onMoveOccurrence}
        onMoveSeries={onMoveSeries}
      />
    );
    mounted.push(view.unmount);

    const dialog = view.container.querySelector('dialog')!;
    const dateInput = dialog.querySelector<HTMLInputElement>('[data-testid="move-recurring-date-input"]')!;
    expect(dateInput.value).toBe('2026-11-26');
    expect(dialog.textContent).not.toContain('Already scheduled on');

    // Change to Fri 2026-11-27 (collision!)
    act(() => {
      setInputValue(dateInput, '2026-11-27');
    });
    expect(dialog.textContent).toContain('Already scheduled on');
    expect(dialog.textContent).toContain('Every Mon, Fri');

    // Setting back to fromDate disables confirm
    const confirmBtn = dialog.querySelector<HTMLButtonElement>('[data-testid="move-recurring-confirm-btn"]')!;
    act(() => {
      setInputValue(dateInput, '2026-11-25');
    });
    expect(confirmBtn.disabled).toBe(true);

    // Pick Fri 2026-11-27 again and choose Move recurring task
    act(() => {
      setInputValue(dateInput, '2026-11-27');
    });
    const seriesCard = dialog.querySelector<HTMLLabelElement>('[data-testid="move-recurring-series-btn"]')!;
    const seriesRadio = seriesCard.querySelector<HTMLInputElement>('input[type="radio"]')!;
    act(() => {
      seriesRadio.click();
    });
    expect(seriesRadio.checked).toBe(true);

    await act(async () => {
      confirmBtn.click();
    });
    expect(onMoveSeries).toHaveBeenCalledTimes(1);
    expect(onMoveSeries).toHaveBeenCalledWith('2026-11-27');
    expect(onMoveOccurrence).not.toHaveBeenCalled();

    // Overdue fromDate (< today) without toDate defaults to today
    const overdueView = mount(
      <MoveRecurringDialog
        isOpen={true}
        task={makeRecurringTask({ id: 'rec-overdue', dueAt: '2026-11-18' })}
        fromDate="2026-11-18"
        today={parseDate('2026-11-21')}
        onClose={vi.fn()}
        onMoveOccurrence={vi.fn()}
        onMoveSeries={vi.fn()}
      />
    );
    mounted.push(overdueView.unmount);
    const overdueInput = overdueView.container.querySelector<HTMLInputElement>(
      '[data-testid="move-recurring-date-input"]'
    )!;
    expect(overdueInput.value).toBe('2026-11-21');
  });

  it('Decision D1: displays Move this completion and disables moving completion to future dates', () => {
    const task = makeRecurringTask({
      completionHistory: [completionTimestampForDate('2026-11-21', parseDate('2026-11-21').getTime())],
    });

    const viewFuture = mount(
      <MoveRecurringDialog
        isOpen={true}
        task={task}
        fromDate="2026-11-21"
        toDate="2026-11-22"
        today={parseDate('2026-11-21')}
        onClose={vi.fn()}
        onMoveOccurrence={vi.fn()}
        onMoveSeries={vi.fn()}
      />
    );
    mounted.push(viewFuture.unmount);

    const futureCard = viewFuture.container.querySelector<HTMLLabelElement>(
      '[data-testid="move-occurrence-only-btn"]'
    )!;
    const futureRadio = futureCard.querySelector<HTMLInputElement>('input[type="radio"]')!;
    const confirmBtn = viewFuture.container.querySelector<HTMLButtonElement>(
      '[data-testid="move-recurring-confirm-btn"]'
    )!;
    expect(futureCard.textContent).toContain('Move this completion');
    expect(futureCard.textContent).toContain('cannot be moved to a future date');
    expect(futureRadio.disabled).toBe(true);
    expect(confirmBtn.disabled).toBe(true);

    viewFuture.rerender(
      <MoveRecurringDialog
        isOpen={true}
        task={task}
        fromDate="2026-11-21"
        toDate="2026-11-20"
        today={parseDate('2026-11-21')}
        onClose={vi.fn()}
        onMoveOccurrence={vi.fn()}
        onMoveSeries={vi.fn()}
      />
    );
    expect(futureRadio.disabled).toBe(false);
    expect(confirmBtn.disabled).toBe(false);
    expect(futureCard.textContent).toContain('Move completion from');
  });

  it('dismisses via Cancel or outside pointer click without committing changes, ignoring inside-to-outside drags', () => {
    const onClose = vi.fn();
    const onMoveOccurrence = vi.fn();
    const onMoveSeries = vi.fn();
    const task = makeRecurringTask();

    const view = mount(
      <MoveRecurringDialog
        isOpen={true}
        task={task}
        fromDate="2026-11-21"
        toDate="2026-11-22"
        onClose={onClose}
        onMoveOccurrence={onMoveOccurrence}
        onMoveSeries={onMoveSeries}
      />
    );
    mounted.push(view.unmount);

    const dialog = view.container.querySelector('dialog')!;
    vi.spyOn(dialog, 'getBoundingClientRect').mockReturnValue({
      left: 100,
      top: 100,
      right: 500,
      bottom: 450,
      width: 400,
      height: 350,
      x: 100,
      y: 100,
      toJSON: () => ({}),
    });

    act(() => {
      dialog.dispatchEvent(pointerEvent('pointerdown', 200, 200));
      dialog.dispatchEvent(pointerEvent('pointerup', 10, 10));
    });
    expect(dialog.open).toBe(true);
    expect(onClose).not.toHaveBeenCalled();

    act(() => {
      dialog.dispatchEvent(pointerEvent('pointerdown', 10, 10));
      dialog.dispatchEvent(pointerEvent('pointerup', 12, 12));
    });
    expect(dialog.open).toBe(false);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onMoveOccurrence).not.toHaveBeenCalled();
    expect(onMoveSeries).not.toHaveBeenCalled();
  });

  it('QuickAddSheet strips legacy due time and stays open when onSave returns false', async () => {
    const onClose = vi.fn();
    const onSave = vi.fn().mockResolvedValue(false);
    const task = makeRecurringTask({ dueAt: '2026-11-21T08:30' });

    const view = mount(
      <QuickAddSheet
        isOpen={true}
        initialTask={task}
        onSave={onSave}
        onClose={onClose}
      />
    );
    mounted.push(view.unmount);

    const saveBtn = view.container.querySelector<HTMLButtonElement>('button[aria-label="Save routine"]')!;
    await act(async () => {
      saveBtn.click();
    });

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        id: task.id,
        dueAt: '2026-11-21',
      })
    );
    expect(onClose).not.toHaveBeenCalled();
  });

  it('ChangeDatePicker passes full projected task and date-only dueAt to onSaveTask when provided', () => {
    const pickerRef = createRef<ChangeDatePickerHandle>();
    const onSaveTask = vi.fn();
    const projectedTask = makeRecurringTask({ dueAt: '2026-11-21T09:15' });

    const view = mount(<ChangeDatePicker ref={pickerRef} onSaveTask={onSaveTask} />);
    mounted.push(view.unmount);

    const input = view.container.querySelector<HTMLInputElement>(
      '[data-testid="change-date-native-input"]'
    )!;
    Object.defineProperty(input, 'showPicker', {
      value: vi.fn(),
      configurable: true,
      writable: true,
    });

    act(() => {
      pickerRef.current?.open(projectedTask);
    });

    act(() => {
      input.value = '2026-11-22';
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });

    expect(onSaveTask).toHaveBeenCalledTimes(1);
    expect(onSaveTask).toHaveBeenCalledWith(projectedTask, '2026-11-22');
  });

  it('RecurringTasksView passes projected occurrence date (not stale raw dueAt) to onEdit', () => {
    const onEdit = vi.fn();
    const todayStr = formatDate(new Date());
    const staleRaw = makeRecurringTask({
      dueAt: '2026-01-03',
      startDate: '2026-01-03',
      recurrence: {
        type: 'fixed_interval',
        intervalValue: 1,
        intervalUnit: 'days',
      },
    });

    const view = mount(
      <RecurringTasksView
        tasks={[staleRaw]}
        showDetails={false}
        onClose={vi.fn()}
        onComplete={vi.fn()}
        onEdit={onEdit}
        onDelete={vi.fn()}
      />
    );
    mounted.push(view.unmount);

    const cardText = view.container.querySelector('[data-testid="recurring-tasks-view"] span');
    expect(cardText).not.toBeNull();
    // Click on the task card title area (onSelect)
    const rowClickable = Array.from(view.container.querySelectorAll('div')).find(
      (el) => el.textContent?.includes('Take out recycling') && el.className.includes('cursor-pointer')
    );
    expect(rowClickable).toBeDefined();
    act(() => {
      rowClickable!.click();
    });

    expect(onEdit).toHaveBeenCalledTimes(1);
    expect(onEdit.mock.calls[0][0].dueAt).toBe(todayStr);
  });

  it('QuickAddSheet shows occurrence vs series scope inside DateChoiceMenu and inline banner', async () => {
    const today = new Date();
    const todayStr = formatDate(today);
    const tomorrowStr = formatDate(addDays(today, 1));
    const onSave = vi.fn().mockResolvedValue(true);
    const onClose = vi.fn();
    const task = makeRecurringTask({
      dueAt: todayStr,
      startDate: todayStr,
      recurrence: {
        type: 'fixed_interval',
        intervalValue: 1,
        intervalUnit: 'weeks',
        weekdays: [today.getDay() as 0 | 1 | 2 | 3 | 4 | 5 | 6],
      },
    });

    const view = mount(
      <QuickAddSheet
        isOpen={true}
        initialTask={task}
        onSave={onSave}
        onClose={onClose}
      />
    );
    mounted.push(view.unmount);

    const dateBtn = view.container.querySelector<HTMLButtonElement>('button[aria-label="Date"]')!;
    act(() => {
      dateBtn.click();
    });

    const scopeGroup = view.container.querySelector('[data-testid="date-menu-recurring-scope"]')!;
    expect(scopeGroup).not.toBeNull();
    const scopeButtons = Array.from(scopeGroup.querySelectorAll<HTMLButtonElement>('button[role="radio"]'));
    expect(scopeButtons.map((b) => b.textContent)).toEqual(['This occurrence', 'Whole series']);
    expect(scopeButtons[0].getAttribute('aria-checked')).toBe('true');

    // Toggling scope inside the Date menu does not close the menu
    act(() => {
      scopeButtons[1].click();
    });
    expect(view.container.querySelector('[data-testid="date-choice-menu-layer"]')).not.toBeNull();
    expect(scopeButtons[1].getAttribute('aria-checked')).toBe('true');

    act(() => {
      scopeButtons[0].click();
    });
    expect(scopeButtons[0].getAttribute('aria-checked')).toBe('true');

    // Pick Tomorrow -> menu closes and inline banner appears
    const tomorrowItem = Array.from(
      view.container.querySelectorAll<HTMLButtonElement>('#date-choice-menu button[role="menuitemradio"]')
    ).find((b) => b.textContent?.includes('Tomorrow'))!;
    act(() => {
      tomorrowItem.click();
    });

    expect(view.container.querySelector('[data-testid="date-choice-menu-layer"]')).toBeNull();
    const banner = view.container.querySelector('[data-testid="quick-add-recurring-move-banner"]')!;
    expect(banner).not.toBeNull();
    expect(banner.textContent).toContain('Repeats stay');

    const saveBtn = view.container.querySelector<HTMLButtonElement>('button[aria-label="Save routine"]')!;
    await act(async () => {
      saveBtn.click();
    });

    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ id: task.id, dueAt: tomorrowStr }),
      { recurringMoveScope: 'occurrence' }
    );
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('QuickAddSheet passes recurringMoveScope: series when toggled inline and omits it if repeat rule changes', async () => {
    const today = new Date();
    const todayStr = formatDate(today);
    const tomorrowStr = formatDate(addDays(today, 1));
    const onSave = vi.fn().mockResolvedValue(true);
    const task = makeRecurringTask({
      dueAt: todayStr,
      startDate: todayStr,
      recurrence: {
        type: 'fixed_interval',
        intervalValue: 1,
        intervalUnit: 'weeks',
        weekdays: [today.getDay() as 0 | 1 | 2 | 3 | 4 | 5 | 6],
      },
    });

    const view = mount(
      <QuickAddSheet
        isOpen={true}
        initialTask={task}
        onSave={onSave}
        onClose={vi.fn()}
      />
    );
    mounted.push(view.unmount);

    act(() => {
      view.container.querySelector<HTMLButtonElement>('button[aria-label="Date"]')!.click();
    });
    const tomorrowItem = Array.from(
      view.container.querySelectorAll<HTMLButtonElement>('#date-choice-menu button[role="menuitemradio"]')
    ).find((b) => b.textContent?.includes('Tomorrow'))!;
    act(() => {
      tomorrowItem.click();
    });

    const banner = view.container.querySelector('[data-testid="quick-add-recurring-move-banner"]')!;
    const seriesRadio = Array.from(banner.querySelectorAll<HTMLButtonElement>('button[role="radio"]')).find(
      (b) => b.textContent === 'Move recurring task'
    )!;
    act(() => {
      seriesRadio.click();
    });
    expect(banner.textContent).toContain('Change schedule to');

    await act(async () => {
      view.container.querySelector<HTMLButtonElement>('button[aria-label="Save routine"]')!.click();
    });

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ id: task.id, dueAt: tomorrowStr }),
      { recurringMoveScope: 'series' }
    );

    // Changing the repeat rule hides the inline scope banner and omits recurringMoveScope
    const intervalInput = view.container.querySelector<HTMLInputElement>('#repeat-interval-input')!;
    act(() => {
      setInputValue(intervalInput, '2');
    });

    expect(view.container.querySelector('[data-testid="quick-add-recurring-move-banner"]')).toBeNull();
    onSave.mockClear();
    await act(async () => {
      view.container.querySelector<HTMLButtonElement>('button[aria-label="Save routine"]')!.click();
    });
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave.mock.calls[0]).toHaveLength(1);
  });

  it('QuickAddSheet keeps inline move-scope banner when date and end bounds change together and previews extended endOnDate (Bug H)', async () => {
    const today = new Date();
    const todayStr = formatDate(today);
    const tomorrowStr = formatDate(addDays(today, 1));
    const onSave = vi.fn().mockResolvedValue(true);
    const task = makeRecurringTask({
      dueAt: todayStr,
      startDate: todayStr,
      recurrence: {
        type: 'fixed_interval',
        intervalValue: 1,
        intervalUnit: 'weeks',
        weekdays: [today.getDay() as 0 | 1 | 2 | 3 | 4 | 5 | 6],
      },
    });

    const view = mount(
      <QuickAddSheet
        isOpen={true}
        initialTask={task}
        onSave={onSave}
        onClose={vi.fn()}
      />
    );
    mounted.push(view.unmount);

    act(() => {
      view.container.querySelector<HTMLButtonElement>('button[aria-label="Date"]')!.click();
    });
    const tomorrowItem = Array.from(
      view.container.querySelectorAll<HTMLButtonElement>('#date-choice-menu button[role="menuitemradio"]')
    ).find((b) => b.textContent?.includes('Tomorrow'))!;
    act(() => {
      tomorrowItem.click();
    });

    // Set endAfterCount = 10 alongside the date change -> move-scope banner stays visible
    const endModeSelect = view.container.querySelector<HTMLSelectElement>('#end-mode-select')!;
    act(() => {
      endModeSelect.value = 'after_count';
      endModeSelect.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const endCountInput = view.container.querySelector<HTMLInputElement>('#end-after-count-input')!;
    act(() => {
      setInputValue(endCountInput, '10');
    });

    let banner = view.container.querySelector('[data-testid="quick-add-recurring-move-banner"]')!;
    expect(banner).not.toBeNull();

    await act(async () => {
      view.container.querySelector<HTMLButtonElement>('button[aria-label="Save routine"]')!.click();
    });
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        id: task.id,
        dueAt: tomorrowStr,
        recurrence: expect.objectContaining({ endAfterCount: 10 }),
      }),
      { recurringMoveScope: 'occurrence' }
    );

    // Switch to on_date set to todayStr (< tomorrowStr) with series scope -> shows extended end-date warning
    act(() => {
      endModeSelect.value = 'on_date';
      endModeSelect.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const endDateInput = view.container.querySelector<HTMLInputElement>('#end-on-date-input')!;
    act(() => {
      setInputValue(endDateInput, todayStr);
    });
    banner = view.container.querySelector('[data-testid="quick-add-recurring-move-banner"]')!;
    expect(banner).not.toBeNull();
    const seriesRadio = Array.from(banner.querySelectorAll<HTMLButtonElement>('button[role="radio"]')).find(
      (b) => b.textContent === 'Move recurring task'
    )!;
    act(() => {
      seriesRadio.click();
    });
    expect(banner.textContent).toContain('End date extends to');
  });
});
