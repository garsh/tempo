// @vitest-environment happy-dom
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QuickAddSheet } from '../quickAdd/QuickAddSheet';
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


describe('QuickAddSheet recurrence UI (edge cases & controls)', () => {
  it('treats a Share-to-Tempo draft without an id as a new routine using defaultDueAt (Item N)', async () => {
    const onSave = vi.fn();
    const sharedDraft = {
      title: 'Shared article',
      notes: 'https://example.com',
    } as Task;

    const view = mount(
      <QuickAddSheet
        isOpen={true}
        onSave={onSave}
        onClose={vi.fn()}
        initialTask={sharedDraft}
        defaultDueAt="2026-11-23"
        onRequestDelete={vi.fn()}
      />
    );

    expect(view.container.textContent).toContain('New Routine');
    expect(view.container.textContent).not.toContain('Edit Routine');
    expect(view.container.querySelector('button[aria-label="Delete routine"]')).toBeNull();
    const createBtn = view.container.querySelector<HTMLButtonElement>('button[aria-label="Create routine"]')!;
    expect(createBtn).not.toBeNull();
    expect(createBtn.textContent).toContain('Create');

    await act(async () => {
      createBtn.click();
    });
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Shared article',
        notes: 'https://example.com',
        dueAt: '2026-11-23',
      })
    );

    view.unmount();
  });

  it('ignores Enter during IME composition (isComposing or keyCode 229) and submits on normal Enter (Item N)', async () => {
    const onSave = vi.fn();
    const view = mount(
      <QuickAddSheet
        isOpen={true}
        onSave={onSave}
        onClose={vi.fn()}
        defaultDueAt="2026-11-23"
      />
    );

    const titleInput = view.container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Routine title"]')!;
    act(() => {
      const setTA = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
      setTA?.call(titleInput, 'Japanese IME title');
      titleInput.dispatchEvent(new Event('input', { bubbles: true }));
    });

    act(() => {
      titleInput.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true, cancelable: true })
      );
      const key229 = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
      Object.defineProperty(key229, 'keyCode', { value: 229 });
      titleInput.dispatchEvent(key229);
    });
    expect(onSave).not.toHaveBeenCalled();

    await act(async () => {
      titleInput.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
      );
    });
    expect(onSave).toHaveBeenCalledTimes(1);

    view.unmount();
  });

  it('shows a Delete button in mobile sheet headers when editing an existing routine (Item T)', () => {
    const onRequestDelete = vi.fn();
    const existing: Task = {
      id: 'edit-mobile-1',
      title: 'Water ferns',
      dueAt: '2026-11-23',
      recurrence: null,
      completionHistory: [],
      createdAt: 1000,
      updatedAt: 1000,
    };

    const compactView = mount(
      <QuickAddSheet
        isOpen={true}
        presentation="sheet"
        onSave={vi.fn()}
        onClose={vi.fn()}
        initialTask={existing}
        onRequestDelete={onRequestDelete}
      />
    );
    const compactDel = compactView.container.querySelector<HTMLButtonElement>('button[aria-label="Delete routine"]')!;
    expect(compactDel).not.toBeNull();
    act(() => compactDel.click());
    expect(onRequestDelete).toHaveBeenCalledWith(existing);
    compactView.unmount();

    const expandedView = mount(
      <QuickAddSheet
        isOpen={true}
        presentation="sheet"
        onSave={vi.fn()}
        onClose={vi.fn()}
        initialTask={{ ...existing, notes: 'Line 1\nLine 2' }}
        onRequestDelete={onRequestDelete}
      />
    );
    const expandedDel = expandedView.container.querySelector<HTMLButtonElement>('button[aria-label="Delete routine"]')!;
    expect(expandedDel).not.toBeNull();
    act(() => expandedDel.click());
    expect(onRequestDelete).toHaveBeenCalledTimes(2);
    expandedView.unmount();
  });

  it('allows clearing and typing a monthly day-of-month value before clamping on blur (Item N)', async () => {
    const onSave = vi.fn();
    const monthly: Task = {
      id: 'monthly-1',
      title: 'Pay rent',
      dueAt: '2026-11-15',
      recurrence: {
        type: 'fixed_interval',
        intervalValue: 1,
        intervalUnit: 'months',
        monthDay: 15,
      },
      completionHistory: [],
      createdAt: 1000,
      updatedAt: 1000,
    };

    const view = mount(
      <QuickAddSheet
        isOpen={true}
        onSave={onSave}
        onClose={vi.fn()}
        initialTask={monthly}
      />
    );

    const monthDayInput = view.container.querySelector<HTMLInputElement>('input[aria-label="Day of month"]')!;
    expect(monthDayInput.value).toBe('15');
    const setInput = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;

    act(() => {
      setInput?.call(monthDayInput, '');
      monthDayInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(monthDayInput.value).toBe('');

    const triggerBlur = () => {
      monthDayInput.focus();
      monthDayInput.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
      monthDayInput.blur();
    };

    act(() => {
      setInput?.call(monthDayInput, '25');
      monthDayInput.dispatchEvent(new Event('input', { bubbles: true }));
      triggerBlur();
    });
    expect(monthDayInput.value).toBe('25');

    await act(async () => {
      view.container.querySelector<HTMLButtonElement>('button[aria-label="Save routine"]')!.click();
    });
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        recurrence: expect.objectContaining({ monthDay: 25 }),
      })
    );

    act(() => {
      setInput?.call(monthDayInput, '99');
      monthDayInput.dispatchEvent(new Event('input', { bubbles: true }));
      triggerBlur();
    });
    expect(monthDayInput.value).toBe('31');

    act(() => {
      setInput?.call(monthDayInput, '0');
      monthDayInput.dispatchEvent(new Event('input', { bubbles: true }));
      triggerBlur();
    });
    expect(monthDayInput.value).toBe('1');

    view.unmount();
  });

  it('rotates RepeatPanel weekday buttons by prefs.weekStart and unskips skipped dates (Item T)', async () => {
    const { PREFS_STORAGE_KEY, resetPrefsCache, updatePrefs } = await import('../../prefs/prefs');
    updatePrefs({ weekStart: 1 });
    try {
      const onUnskipOccurrence = vi.fn();
      const weekly: Task = {
        id: 'weekly-skip-1',
        title: 'Trash day',
        dueAt: '2026-11-28',
        recurrence: {
          type: 'fixed_interval',
          intervalValue: 1,
          intervalUnit: 'weeks',
          weekdays: [6],
        },
        skippedDates: ['2026-11-21', '2026-11-28'],
        completionHistory: [],
        createdAt: 1000,
        updatedAt: 1000,
      };

      const view = mount(
        <QuickAddSheet
          isOpen={true}
          onSave={vi.fn()}
          onClose={vi.fn()}
          initialTask={weekly}
          onUnskipOccurrence={onUnskipOccurrence}
        />
      );

      const weekdayNames = new Set(['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']);
      const weekdayOrder = Array.from(view.container.querySelectorAll<HTMLButtonElement>('button'))
        .map((b) => b.textContent?.trim() ?? '')
        .filter((t) => weekdayNames.has(t));
      expect(weekdayOrder).toEqual(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);

      const skippedPanel = view.container.querySelector<HTMLElement>('[data-testid="skipped-dates-panel"]')!;
      expect(skippedPanel).not.toBeNull();
      const unskipNov21 = skippedPanel.querySelector<HTMLButtonElement>('button[aria-label="Unskip 2026-11-21"]')!;
      expect(unskipNov21).not.toBeNull();

      act(() => {
        unskipNov21.click();
      });
      expect(onUnskipOccurrence).toHaveBeenCalledWith('weekly-skip-1', '2026-11-21');
      expect(skippedPanel.querySelector('button[aria-label="Unskip 2026-11-21"]')).toBeNull();
      expect(skippedPanel.querySelector('button[aria-label="Unskip 2026-11-28"]')).not.toBeNull();

      view.unmount();
    } finally {
      updatePrefs({ weekStart: 0 });
      localStorage.removeItem(PREFS_STORAGE_KEY);
      resetPrefsCache();
    }
  });

  it('leaves Min and Max empty when creating a new Approximately task and preserves empty fields on blur', async () => {
    const setTA = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
    const setInput = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
    const blurInput = (el: HTMLInputElement) => {
      el.focus();
      el.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
      el.blur();
    };

    for (const defaultDueAt of [null, '2026-06-20'] as const) {
      const onSave = vi.fn();
      const view = mount(
        <QuickAddSheet
          isOpen={true}
          onSave={onSave}
          onClose={vi.fn()}
          defaultDueAt={defaultDueAt}
        />
      );

      const titleInput = view.container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Routine title"]')!;
      act(() => {
        setTA?.call(titleInput, 'Flush water heater');
        titleInput.dispatchEvent(new Event('input', { bubbles: true }));
      });

      openRepeatChoice(view.container, 'Approximately');
      const minInput = view.container.querySelector<HTMLInputElement>('#repeat-min-input')!;
      const maxInput = view.container.querySelector<HTMLInputElement>('#repeat-max-input')!;
      expect(minInput.value).toBe('');
      expect(maxInput.value).toBe('');

      // Blurring empty Min and Max keeps both empty
      act(() => {
        blurInput(minInput);
        blurInput(maxInput);
      });
      expect(minInput.value).toBe('');
      expect(maxInput.value).toBe('');

      // Typing Min and blurring Min does not auto-fill empty Max
      act(() => {
        setInput?.call(minInput, '7');
        minInput.dispatchEvent(new Event('input', { bubbles: true }));
        blurInput(minInput);
      });
      expect(minInput.value).toBe('7');
      expect(maxInput.value).toBe('');

      // Typing Max and submitting saves both values
      act(() => {
        setInput?.call(maxInput, '10');
        maxInput.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await act(async () => {
        view.container.querySelector<HTMLButtonElement>('button[aria-label="Create routine"]')!.click();
      });

      expect(onSave).toHaveBeenCalledTimes(1);
      expect(onSave.mock.calls[0][0].recurrence).toEqual({
        type: 'after_completion',
        intervalValue: 7,
        maxIntervalValue: 10,
        intervalUnit: defaultDueAt === null ? 'weeks' : 'days',
        endOnDate: null,
      });

      view.unmount();
    }
  });

  it('handles submitting a new Approximately task with only Min or only Max filled', async () => {
    const setTA = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
    const setInput = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;

    // Only Min filled -> maxIntervalValue matches Min
    const onSaveMinOnly = vi.fn();
    const viewMinOnly = mount(
      <QuickAddSheet isOpen={true} onSave={onSaveMinOnly} onClose={vi.fn()} defaultDueAt={null} />
    );
    act(() => {
      const titleInput = viewMinOnly.container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Routine title"]')!;
      setTA?.call(titleInput, 'Only min');
      titleInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    openRepeatChoice(viewMinOnly.container, 'Approximately');
    act(() => {
      const minInput = viewMinOnly.container.querySelector<HTMLInputElement>('#repeat-min-input')!;
      setInput?.call(minInput, '7');
      minInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      viewMinOnly.container.querySelector<HTMLButtonElement>('button[aria-label="Create routine"]')!.click();
    });
    expect(onSaveMinOnly.mock.calls[0][0].recurrence).toEqual({
      type: 'after_completion',
      intervalValue: 7,
      maxIntervalValue: 7,
      intervalUnit: 'weeks',
      endOnDate: null,
    });
    viewMinOnly.unmount();

    // Only Max filled -> intervalValue falls back to 1
    const onSaveMaxOnly = vi.fn();
    const viewMaxOnly = mount(
      <QuickAddSheet isOpen={true} onSave={onSaveMaxOnly} onClose={vi.fn()} defaultDueAt={null} />
    );
    act(() => {
      const titleInput = viewMaxOnly.container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Routine title"]')!;
      setTA?.call(titleInput, 'Only max');
      titleInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    openRepeatChoice(viewMaxOnly.container, 'Approximately');
    act(() => {
      const maxInput = viewMaxOnly.container.querySelector<HTMLInputElement>('#repeat-max-input')!;
      setInput?.call(maxInput, '10');
      maxInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      viewMaxOnly.container.querySelector<HTMLButtonElement>('button[aria-label="Create routine"]')!.click();
    });
    expect(onSaveMaxOnly.mock.calls[0][0].recurrence).toEqual({
      type: 'after_completion',
      intervalValue: 1,
      maxIntervalValue: 10,
      intervalUnit: 'weeks',
      endOnDate: null,
    });
    viewMaxOnly.unmount();
  });

  it('restores Fixed interval input to 1 when switching from unfilled Approximately and keeps existing Approximately task prefilled when editing', () => {
    const newView = mount(
      <QuickAddSheet isOpen={true} onSave={vi.fn()} onClose={vi.fn()} defaultDueAt={null} />
    );
    openRepeatChoice(newView.container, 'Approximately');
    expect(newView.container.querySelector<HTMLInputElement>('#repeat-min-input')!.value).toBe('');
    openRepeatChoice(newView.container, 'On fixed interval');
    expect(newView.container.querySelector<HTMLInputElement>('#repeat-interval-input')!.value).toBe('1');
    newView.unmount();

    const existingApprox: Task = {
      id: 'approx-edit-1',
      title: 'Vacuum rugs',
      dueAt: null,
      createdAt: 1000,
      updatedAt: 1000,
      completionHistory: [],
      recurrence: {
        type: 'after_completion',
        intervalValue: 5,
        maxIntervalValue: 7,
        intervalUnit: 'days',
      },
    };
    const editView = mount(
      <QuickAddSheet
        isOpen={true}
        onSave={vi.fn()}
        onClose={vi.fn()}
        initialTask={existingApprox}
      />
    );
    expect(editView.container.querySelector<HTMLInputElement>('#repeat-min-input')!.value).toBe('5');
    expect(editView.container.querySelector<HTMLInputElement>('#repeat-max-input')!.value).toBe('7');
    editView.unmount();
  });
});
