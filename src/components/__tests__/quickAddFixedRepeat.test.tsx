// @vitest-environment happy-dom
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QuickAddSheet } from '../quickAdd/QuickAddSheet';
import { formatDate } from '../../domain/dateUtils';
import { type Task } from '../../types/task';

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

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

function openRepeatChoice(container: HTMLElement, label: 'On fixed interval' | 'Approximately' | 'No repeat') {
  const btn = container.querySelector<HTMLButtonElement>('button[aria-label="Repeat"]');
  expect(btn).toBeTruthy();
  act(() => {
    btn!.click();
  });
  const menu = container.querySelector('#repeat-choice-menu');
  expect(menu).toBeTruthy();
  const option = Array.from(
    menu!.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"], [role="menuitem"]')
  ).find((el) => el.textContent?.includes(label));
  expect(option).toBeTruthy();
  act(() => {
    option!.click();
  });
}


describe('QuickAddSheet recurrence UI (fixed & approximate setup)', () => {
  it('Repeat button starts greyed out, opens RepeatChoiceMenu, and opens Fixed panel cleanly', async () => {
    const onSave = vi.fn();
    const onClose = vi.fn();
    const view = mount(
      <QuickAddSheet
        isOpen={true}
        onSave={onSave}
        onClose={onClose}
      />
    );

    const repeatToolbarBtn = view.container.querySelector<HTMLButtonElement>(
      'button[aria-label="Repeat"]'
    );
    expect(repeatToolbarBtn).toBeTruthy();
    expect(repeatToolbarBtn!.textContent?.trim()).toBe('Repeat');

    // Initially muted on surface without active highlight
    expect(repeatToolbarBtn!.getAttribute('aria-pressed')).toBe('false');
    expect(repeatToolbarBtn!.className).toContain('bg-surface');
    expect(repeatToolbarBtn!.className).toContain('text-secondary');

    // Tap Repeat toolbar button: opens RepeatChoiceMenu with On fixed interval / Approximately
    act(() => {
      repeatToolbarBtn!.click();
    });
    const choiceMenu = view.container.querySelector('#repeat-choice-menu');
    expect(choiceMenu).toBeTruthy();
    expect(choiceMenu!.textContent).toContain('On fixed interval');
    expect(choiceMenu!.textContent).toContain('Approximately');
    expect(choiceMenu!.textContent).not.toContain('No repeat');

    // Choose On fixed interval
    const fixedBtn = Array.from(choiceMenu!.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')).find(
      (b) => b.textContent?.includes('On fixed interval')
    );
    act(() => {
      fixedBtn!.click();
    });

    expect(repeatToolbarBtn!.getAttribute('aria-pressed')).toBe('true');
    expect(repeatToolbarBtn!.className).toContain('bg-accent');
    expect(repeatToolbarBtn!.className).toContain('text-white');
    expect(repeatToolbarBtn!.textContent?.trim()).toBe('Fixed');

    const intervalInput = view.container.querySelector<HTMLInputElement>('#repeat-interval-input');
    expect(intervalInput).toBeTruthy();
    expect(intervalInput!.value).toBe('1');

    const unitSelect = view.container.querySelector<HTMLSelectElement>('#repeat-unit-select');
    expect(unitSelect).toBeTruthy();
    expect(unitSelect!.value).toBe('days');
    expect(Array.from(unitSelect!.options).map((o) => o.value)).toEqual([
      'days',
      'weeks',
      'months',
      'years',
    ]);

    // Recurrence Logic dropdown was removed under S2
    expect(view.container.querySelector('#recurrence-logic-select')).toBeNull();

    const endModeSelect = view.container.querySelector<HTMLSelectElement>('#end-mode-select');
    expect(endModeSelect).toBeTruthy();
    expect(endModeSelect!.value).toBe('never');

    view.unmount();
  });

  it('toggles recurrence off via RepeatChoiceMenu No repeat without rendering a Remove repeat button', async () => {
    const onSave = vi.fn();
    const onClose = vi.fn();
    const view = mount(
      <QuickAddSheet
        isOpen={true}
        onSave={onSave}
        onClose={onClose}
      />
    );

    const repeatToolbarBtn = view.container.querySelector<HTMLButtonElement>(
      'button[aria-label="Repeat"]'
    );
    openRepeatChoice(view.container, 'On fixed interval');

    expect(repeatToolbarBtn!.getAttribute('aria-pressed')).toBe('true');
    expect(view.container.querySelector('#repeat-interval-input')).toBeTruthy();

    const removeRepeatBtn = Array.from(view.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Remove repeat')
    );
    expect(removeRepeatBtn).toBeUndefined();

    // Tap Repeat again while panel is open -> RepeatChoiceMenu -> No repeat
    openRepeatChoice(view.container, 'No repeat');

    expect(repeatToolbarBtn!.getAttribute('aria-pressed')).toBe('false');
    expect(repeatToolbarBtn!.className).toContain('bg-surface');
    expect(view.container.querySelector('#repeat-interval-input')).toBeNull();

    view.unmount();
  });

  it('opens the recurring section automatically when editing an existing recurring task', () => {
    const existingFixedTask: Task = {
      id: 'rec-fixed-1',
      title: 'Water plants',
      dueAt: '2026-05-20',
      startDate: '2026-05-01',
      recurrence: {
        type: 'fixed_interval',
        intervalValue: 3,
        intervalUnit: 'days',
      },
      completionHistory: [],
      createdAt: 1000,
      updatedAt: 1000,
    };

    const view = mount(
      <QuickAddSheet
        isOpen={true}
        initialTask={existingFixedTask}
        onSave={vi.fn()}
        onClose={vi.fn()}
      />
    );

    const repeatInput = view.container.querySelector<HTMLInputElement>('#repeat-interval-input');
    expect(repeatInput).toBeTruthy();
    expect(repeatInput!.value).toBe('3');
    view.unmount();
  });

  it('configures On fixed interval with weekdays and endAfterCount', async () => {
    const onSave = vi.fn();
    const onClose = vi.fn();
    const view = mount(
      <QuickAddSheet
        isOpen={true}
        onSave={onSave}
        onClose={onClose}
      />
    );

    const titleInput = view.container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Routine title"]');
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
      setter?.call(titleInput, 'Gym workout');
      titleInput!.dispatchEvent(new Event('input', { bubbles: true }));
      titleInput!.dispatchEvent(new Event('change', { bubbles: true }));
    });

    openRepeatChoice(view.container, 'On fixed interval');

    // Tapping Mon/Wed/Fri while on 1 Day auto-switches unit to weeks
    const weekdayBtns = Array.from(view.container.querySelectorAll('button')).filter((b) =>
      ['Mon', 'Wed', 'Fri'].includes(b.textContent?.trim() || '')
    );
    expect(weekdayBtns.length).toBe(3);
    act(() => {
      weekdayBtns.forEach((btn) => btn.click());
    });

    const unitSelect = view.container.querySelector<HTMLSelectElement>('#repeat-unit-select');
    expect(unitSelect!.value).toBe('weeks');

    const endModeSelect = view.container.querySelector<HTMLSelectElement>('#end-mode-select');
    act(() => {
      endModeSelect!.value = 'after_count';
      endModeSelect!.dispatchEvent(new Event('change', { bubbles: true }));
    });

    const endCountInput = view.container.querySelector<HTMLInputElement>('#end-after-count-input');
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
      setter?.call(endCountInput, '10');
      endCountInput!.dispatchEvent(new Event('input', { bubbles: true }));
      endCountInput!.dispatchEvent(new Event('change', { bubbles: true }));
    });

    const createBtn = view.container.querySelector<HTMLButtonElement>('button[aria-label="Create routine"]');
    await act(async () => {
      createBtn!.click();
    });

    expect(onSave).toHaveBeenCalledTimes(1);
    const savedTask = onSave.mock.calls[0][0];
    expect(savedTask.title).toBe('Gym workout');
    expect(savedTask.recurrence).toEqual({
      type: 'fixed_interval',
      intervalValue: 1,
      intervalUnit: 'weeks',
      weekdays: [1, 3, 5],
      monthDay: undefined,
      endOnDate: null,
      endAfterCount: 10,
    });

    view.unmount();
  });

  it('configures Approximately with min/max window, clears due date, and supports optional endOnDate', async () => {
    const onSave = vi.fn();
    const view = mount(
      <QuickAddSheet
        isOpen={true}
        onSave={onSave}
        onClose={vi.fn()}
        defaultDueAt={null}
      />
    );

    const titleInput = view.container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Routine title"]');
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
      setter?.call(titleInput, 'Mow lawn');
      titleInput!.dispatchEvent(new Event('input', { bubbles: true }));
      titleInput!.dispatchEvent(new Event('change', { bubbles: true }));
    });

    openRepeatChoice(view.container, 'Approximately');
    expect(view.container.querySelector('button[aria-label="Starts"]')?.textContent).toContain('Starts');

    const minInput = view.container.querySelector<HTMLInputElement>('#repeat-min-input')!;
    const maxInput = view.container.querySelector<HTMLInputElement>('#repeat-max-input')!;
    const unitSelect = view.container.querySelector<HTMLSelectElement>('#repeat-unit-select')!;
    expect(minInput.value).toBe('');
    expect(maxInput.value).toBe('');
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
      setter?.call(minInput, '7');
      minInput.dispatchEvent(new Event('input', { bubbles: true }));
      setter?.call(maxInput, '10');
      maxInput.dispatchEvent(new Event('input', { bubbles: true }));
      unitSelect.value = 'days';
      unitSelect.dispatchEvent(new Event('change', { bubbles: true }));
    });

    const endModeSelect = view.container.querySelector<HTMLSelectElement>('#end-mode-select')!;
    act(() => {
      endModeSelect.value = 'on_date';
      endModeSelect.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const endDateInput = view.container.querySelector<HTMLInputElement>('#end-on-date-input')!;
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
      setter?.call(endDateInput, '2026-10-31');
      endDateInput.dispatchEvent(new Event('input', { bubbles: true }));
      endDateInput.dispatchEvent(new Event('change', { bubbles: true }));
    });

    const createBtn = view.container.querySelector<HTMLButtonElement>('button[aria-label="Create routine"]')!;
    await act(async () => {
      createBtn.click();
    });

    expect(onSave).toHaveBeenCalledTimes(1);
    const saved = onSave.mock.calls[0][0];
    expect(saved.dueAt).toBeNull();
    expect(saved.firstOpenDate).toBe(formatDate(new Date()));
    expect(saved.recurrence).toEqual({
      type: 'after_completion',
      intervalValue: 7,
      maxIntervalValue: 10,
      intervalUnit: 'days',
      endOnDate: '2026-10-31',
    });

    view.unmount();
  });

  it('sets, clears, and converts the first open day of an approximate task', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 5, 1, 12, 0));
    const onSave = vi.fn();
    const view = mount(
      <QuickAddSheet isOpen={true} onSave={onSave} onClose={vi.fn()} defaultDueAt={null} />
    );

    const titleInput = view.container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Routine title"]');
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
      setter?.call(titleInput, 'Replace filter');
      titleInput!.dispatchEvent(new Event('input', { bubbles: true }));
    });

    openRepeatChoice(view.container, 'Approximately');
    const startsBtn = view.container.querySelector<HTMLButtonElement>('button[aria-label="Starts"]')!;
    expect(startsBtn.textContent).toContain('Starts Today');

    act(() => {
      startsBtn.click();
    });
    const menu = view.container.querySelector('#date-choice-menu')!;
    const tomorrow = Array.from(menu.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')).find((el) =>
      el.textContent?.includes('Tomorrow')
    )!;
    act(() => {
      tomorrow.click();
    });
    expect(view.container.querySelector('button[aria-label="Starts"]')?.textContent).toContain('Starts Tomorrow');

    act(() => {
      view.container.querySelector<HTMLButtonElement>('button[aria-label="Starts"]')!.click();
    });
    const noStart = Array.from(
      view.container.querySelectorAll<HTMLButtonElement>('#date-choice-menu [role="menuitemradio"]')
    ).find((el) => el.textContent?.includes('No start date'))!;
    act(() => {
      noStart.click();
    });
    expect(view.container.querySelector('button[aria-label="Starts"]')?.textContent).toContain('Not done yet');

    act(() => {
      view.container.querySelector<HTMLButtonElement>('button[aria-label="Starts"]')!.click();
    });
    const dateInput = view.container.querySelector<HTMLInputElement>('#date-choice-menu input[aria-label="Select"]')!;
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
      setter?.call(dateInput, '2026-06-15');
      dateInput.dispatchEvent(new Event('input', { bubbles: true }));
      dateInput.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(view.container.querySelector('button[aria-label="Starts"]')?.textContent).toContain('Jun 15');

    openRepeatChoice(view.container, 'On fixed interval');
    const createBtn = view.container.querySelector<HTMLButtonElement>('button[aria-label="Create routine"]')!;
    await act(async () => {
      createBtn.click();
    });
    expect(onSave.mock.calls[0][0].dueAt).toBe('2026-06-15');
    expect(onSave.mock.calls[0][0].recurrence.type).toBe('fixed_interval');
    expect(onSave.mock.calls[0][0].firstOpenDate).toBeUndefined();

    view.unmount();
  });

  it('keeps a non-today date picked before choosing Approximately as the starting date', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 5, 1, 12, 0));
    const onSave = vi.fn();
    const view = mount(
      <QuickAddSheet isOpen={true} onSave={onSave} onClose={vi.fn()} defaultDueAt={null} />
    );

    const titleInput = view.container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Routine title"]');
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
      setter?.call(titleInput, 'Replace filter');
      titleInput!.dispatchEvent(new Event('input', { bubbles: true }));
    });

    act(() => {
      view.container.querySelector<HTMLButtonElement>('button[aria-label="Date"]')!.click();
    });
    const dateInput = view.container.querySelector<HTMLInputElement>('#date-choice-menu input[aria-label="Select"]')!;
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
      setter?.call(dateInput, '2026-06-15');
      dateInput.dispatchEvent(new Event('input', { bubbles: true }));
      dateInput.dispatchEvent(new Event('change', { bubbles: true }));
    });

    openRepeatChoice(view.container, 'Approximately');
    const startsBtn = view.container.querySelector<HTMLButtonElement>('button[aria-label="Starts"]')!;
    expect(startsBtn.textContent).toContain('Starts Jun 15');

    const createBtn = view.container.querySelector<HTMLButtonElement>('button[aria-label="Create routine"]')!;
    await act(async () => {
      createBtn.click();
    });

    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave.mock.calls[0][0].dueAt).toBeNull();
    expect(onSave.mock.calls[0][0].firstOpenDate).toBe('2026-06-15');

    view.unmount();
  });

  it('uses a non-today defaultDueAt as the starting date when choosing Approximately', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 5, 1, 12, 0));
    const onSave = vi.fn();
    const view = mount(
      <QuickAddSheet isOpen={true} onSave={onSave} onClose={vi.fn()} defaultDueAt="2026-06-20" />
    );

    const titleInput = view.container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Routine title"]');
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
      setter?.call(titleInput, 'Check salt');
      titleInput!.dispatchEvent(new Event('input', { bubbles: true }));
    });

    openRepeatChoice(view.container, 'Approximately');
    const startsBtn = view.container.querySelector<HTMLButtonElement>('button[aria-label="Starts"]')!;
    expect(startsBtn.textContent).toContain('Starts Jun 20');

    const createBtn = view.container.querySelector<HTMLButtonElement>('button[aria-label="Create routine"]')!;
    await act(async () => {
      createBtn.click();
    });

    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave.mock.calls[0][0].dueAt).toBeNull();
    expect(onSave.mock.calls[0][0].firstOpenDate).toBe('2026-06-20');

    view.unmount();
  });

  it('updates firstOpenDate when switching Approximately -> Fixed -> new date -> Approximately', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 5, 1, 12, 0));
    const onSave = vi.fn();
    const view = mount(
      <QuickAddSheet isOpen={true} onSave={onSave} onClose={vi.fn()} defaultDueAt={null} />
    );

    const titleInput = view.container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Routine title"]');
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
      setter?.call(titleInput, 'Descale brewer');
      titleInput!.dispatchEvent(new Event('input', { bubbles: true }));
    });

    openRepeatChoice(view.container, 'Approximately');
    expect(view.container.querySelector('button[aria-label="Starts"]')?.textContent).toContain('Starts Today');

    openRepeatChoice(view.container, 'On fixed interval');
    act(() => {
      view.container.querySelector<HTMLButtonElement>('button[aria-label="Date"]')!.click();
    });
    const dateInput = view.container.querySelector<HTMLInputElement>('#date-choice-menu input[aria-label="Select"]')!;
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
      setter?.call(dateInput, '2026-06-25');
      dateInput.dispatchEvent(new Event('input', { bubbles: true }));
      dateInput.dispatchEvent(new Event('change', { bubbles: true }));
    });

    openRepeatChoice(view.container, 'Approximately');
    expect(view.container.querySelector('button[aria-label="Starts"]')?.textContent).toContain('Starts Jun 25');

    const createBtn = view.container.querySelector<HTMLButtonElement>('button[aria-label="Create routine"]')!;
    await act(async () => {
      createBtn.click();
    });

    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave.mock.calls[0][0].dueAt).toBeNull();
    expect(onSave.mock.calls[0][0].firstOpenDate).toBe('2026-06-25');

    view.unmount();
  });

  it('preserves unsaved title and notes when defaultDueAt changes while open for a new routine (Item K)', () => {
    const view = mount(
      <QuickAddSheet
        isOpen={true}
        onSave={vi.fn()}
        onClose={vi.fn()}
        defaultDueAt="2026-11-23"
      />
    );

    const titleInput = view.container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Routine title"]')!;
    const notesInput = view.container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Description"]')!;
    act(() => {
      const setTA = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
      setTA?.call(titleInput, 'Unsaved draft title');
      titleInput.dispatchEvent(new Event('input', { bubbles: true }));
      setTA?.call(notesInput, 'Unsaved draft notes');
      notesInput.dispatchEvent(new Event('input', { bubbles: true }));
    });

    // Selecting another day on the calendar updates defaultDueAt while drawer stays open
    view.rerender(
      <QuickAddSheet
        isOpen={true}
        onSave={vi.fn()}
        onClose={vi.fn()}
        defaultDueAt="2026-11-28"
      />
    );

    expect(titleInput.value).toBe('Unsaved draft title');
    expect(notesInput.value).toBe('Unsaved draft notes');

    view.unmount();
  });

  it('preserves unsaved edits across midnight roll-over while updating maxDate to the new day (Item K)', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 10, 23, 23, 59, 55, 0));

    const existing: Task = {
      id: 'approx-1',
      title: 'Water plants',
      notes: 'Original note',
      createdAt: 1000,
      updatedAt: 1000,
      dueAt: null,
      completionHistory: [],
      recurrence: {
        type: 'after_completion',
        intervalValue: 5,
        maxIntervalValue: 7,
        intervalUnit: 'days',
      },
    };

    const view = mount(
      <QuickAddSheet
        isOpen={true}
        onSave={vi.fn()}
        onClose={vi.fn()}
        initialTask={existing}
        defaultDueAt="2026-11-23"
        onLogCompletionDate={vi.fn()}
      />
    );

    const titleInput = view.container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Routine title"]')!;
    const minInput = view.container.querySelector<HTMLInputElement>('#repeat-min-input')!;
    const logInputBefore = view.container.querySelector<HTMLInputElement>('input[aria-label="Log past completion date"]')!;
    expect(logInputBefore.max).toBe('2026-11-23');

    act(() => {
      const setTA = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
      setTA?.call(titleInput, 'Water indoor plants');
      titleInput.dispatchEvent(new Event('input', { bubbles: true }));
      const setInput = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
      setInput?.call(minInput, '6');
      minInput.dispatchEvent(new Event('input', { bubbles: true }));
    });

    // Cross midnight and also change defaultDueAt
    act(() => {
      vi.advanceTimersByTime(6_000);
    });
    view.rerender(
      <QuickAddSheet
        isOpen={true}
        onSave={vi.fn()}
        onClose={vi.fn()}
        initialTask={existing}
        defaultDueAt="2026-11-24"
        onLogCompletionDate={vi.fn()}
      />
    );

    expect(titleInput.value).toBe('Water indoor plants');
    expect(minInput.value).toBe('6');
    const logInputAfter = view.container.querySelector<HTMLInputElement>('input[aria-label="Log past completion date"]')!;
    expect(logInputAfter.max).toBe('2026-11-24');

    view.unmount();
  });

});
