// @vitest-environment happy-dom
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QuickAddSheet } from '../QuickAddSheet';
import {
  LONG_DESCRIPTION_MIN_LENGTH,
  descriptionExpandsDialog,
} from '../quickAddDescription';
import type { Task } from '../../../types/task';

function mount(ui: ReactElement) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  act(() => {
    root.render(ui);
  });
  return {
    container,
    unmount() {
      act(() => root.unmount());
      container.remove();
    },
  };
}

function dialogOf(container: HTMLElement): HTMLElement {
  const dialog = container.querySelector<HTMLElement>('[role="dialog"]');
  if (!dialog) throw new Error('dialog missing');
  return dialog;
}

function setDescription(textarea: HTMLTextAreaElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
  setter?.call(textarea, value);
  textarea.dispatchEvent(new Event('input', { bubbles: true }));
}

function taskWithNotes(notes: string): Task {
  return {
    id: 't1',
    title: 'Existing routine',
    notes,
    completionHistory: [],
    createdAt: 1,
    updatedAt: 1,
  };
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  document.body.replaceChildren();
});

describe('descriptionExpandsDialog', () => {
  it('stays compact for an empty or short one-line description', () => {
    expect(descriptionExpandsDialog('')).toBe(false);
    expect(descriptionExpandsDialog('Check the ferns')).toBe(false);
    expect(descriptionExpandsDialog('a'.repeat(LONG_DESCRIPTION_MIN_LENGTH - 1))).toBe(false);
    expect(descriptionExpandsDialog(`${'a'.repeat(LONG_DESCRIPTION_MIN_LENGTH - 1)}   `)).toBe(false);
  });

  it('expands for a line break or a long description', () => {
    expect(descriptionExpandsDialog('Buy milk\n')).toBe(true);
    expect(descriptionExpandsDialog('a'.repeat(LONG_DESCRIPTION_MIN_LENGTH))).toBe(true);
    expect(descriptionExpandsDialog(`  ${'a'.repeat(LONG_DESCRIPTION_MIN_LENGTH)}  `)).toBe(true);
  });
});

describe('QuickAddSheet description auto-expand', () => {
  it('has no expand button and grows the dialog when the description becomes long', () => {
    const onClose = vi.fn();
    const view = mount(
      <QuickAddSheet isOpen={true} onSave={vi.fn()} onClose={onClose} />
    );

    expect(view.container.querySelector('button[aria-label="Full screen"]')).toBeNull();
    expect(view.container.querySelector('button[aria-label="Exit full screen"]')).toBeNull();
    expect(view.container.textContent).not.toContain('Full screen');

    const textarea = view.container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Description"]');
    expect(textarea).toBeTruthy();
    expect(Number(textarea!.rows)).toBe(1);
    expect(dialogOf(view.container).className).toContain('max-w-xl');
    expect(dialogOf(view.container).className).not.toContain('inset-0');

    act(() => {
      setDescription(textarea!, 'a'.repeat(LONG_DESCRIPTION_MIN_LENGTH - 1));
    });
    expect(Number(textarea!.rows)).toBe(1);
    expect(dialogOf(view.container).className).toContain('max-w-xl');

    act(() => {
      setDescription(textarea!, 'a'.repeat(LONG_DESCRIPTION_MIN_LENGTH));
    });
    expect(Number(textarea!.rows)).toBe(6);
    expect(dialogOf(view.container).className).not.toContain('max-w-xl');
    expect(dialogOf(view.container).className).toContain('inset-0');

    act(() => {
      view.container.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!.click();
    });
    expect(onClose).toHaveBeenCalledTimes(1);

    act(() => {
      setDescription(textarea!, 'Buy milk');
    });
    expect(Number(textarea!.rows)).toBe(1);
    expect(dialogOf(view.container).className).toContain('max-w-xl');

    act(() => {
      setDescription(textarea!, 'Buy milk\n');
    });
    expect(Number(textarea!.rows)).toBe(6);
    expect(dialogOf(view.container).className).toContain('inset-0');

    view.unmount();
  });

  it('opens expanded when editing a routine that already has a long description', () => {
    const view = mount(
      <QuickAddSheet
        isOpen={true}
        onSave={vi.fn()}
        onClose={vi.fn()}
        initialTask={taskWithNotes('Line one\nLine two')}
      />
    );

    const textarea = view.container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Description"]');
    expect(textarea!.value).toBe('Line one\nLine two');
    expect(Number(textarea!.rows)).toBe(6);
    expect(dialogOf(view.container).className).toContain('inset-0');
    expect(view.container.querySelector('button[aria-label="Full screen"]')).toBeNull();

    view.unmount();
  });

  it('renders Task name as a wrapping auto-grow textarea inside .autogrow-field', () => {
    const view = mount(<QuickAddSheet isOpen={true} onSave={vi.fn()} onClose={vi.fn()} />);

    expect(view.container.querySelector('input[aria-label="Task name"]')).toBeNull();
    const titleTextarea = view.container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Task name"]');
    expect(titleTextarea).toBeTruthy();
    expect(Number(titleTextarea!.rows)).toBe(1);
    expect(titleTextarea!.className).toContain('wrap-break-word');

    const wrapper = titleTextarea!.closest<HTMLElement>('.autogrow-field');
    expect(wrapper).toBeTruthy();
    expect(wrapper!.dataset.replicatedValue).toBe('Name');
    expect(wrapper!.style.getPropertyValue('--autogrow-min')).toBe('1lh');
    expect(wrapper!.style.getPropertyValue('--autogrow-max')).toBe('8lh');

    const longTitle =
      'Call regional HVAC contractor about annual maintenance plan and filter replacement schedule';
    act(() => {
      setDescription(titleTextarea!, longTitle);
    });
    expect(titleTextarea!.value).toBe(longTitle);
    expect(wrapper!.dataset.replicatedValue).toBe(longTitle);

    view.unmount();
  });

  it('uses Name placeholder in both new and edit modes with muted contrast and hide-on-focus classes', () => {
    const newView = mount(<QuickAddSheet isOpen={true} onSave={vi.fn()} onClose={vi.fn()} />);
    const newTitle = newView.container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Task name"]')!;
    const newNotes = newView.container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Description"]')!;

    expect(newTitle.placeholder).toBe('Name');
    expect(newTitle.className).toContain('placeholder:text-muted/70');
    expect(newTitle.className).toContain('focus:placeholder:text-transparent');
    expect(newTitle.className).toContain('focus:placeholder:opacity-0');

    expect(newNotes.placeholder).toBe('Description (optional)');
    expect(newNotes.className).toContain('placeholder:text-muted/70');
    expect(newNotes.className).toContain('focus:placeholder:text-transparent');
    expect(newNotes.className).toContain('focus:placeholder:opacity-0');
    newView.unmount();

    const editView = mount(
      <QuickAddSheet
        isOpen={true}
        onSave={vi.fn()}
        onClose={vi.fn()}
        initialTask={taskWithNotes('')}
      />
    );
    const editTitle = editView.container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Task name"]')!;
    expect(editTitle.placeholder).toBe('Name');
    expect(editTitle.className).toContain('placeholder:text-muted/70');
    expect(editTitle.className).toContain('focus:placeholder:text-transparent');
    expect(editTitle.className).toContain('focus:placeholder:opacity-0');
    editView.unmount();
  });

  it('strips newlines in Task name, prevents Shift+Enter newline, and submits on Enter', async () => {
    const onSave = vi.fn();
    const view = mount(<QuickAddSheet isOpen={true} onSave={onSave} onClose={vi.fn()} />);

    const titleTextarea = view.container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Task name"]')!;
    act(() => {
      setDescription(titleTextarea, 'First line\nSecond line\r\nThird');
    });
    expect(titleTextarea.value).toBe('First line Second line Third');

    let shiftEnterEvent: KeyboardEvent;
    act(() => {
      shiftEnterEvent = new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true, cancelable: true });
      titleTextarea.dispatchEvent(shiftEnterEvent);
    });
    expect(shiftEnterEvent!.defaultPrevented).toBe(true);
    expect(onSave).not.toHaveBeenCalled();

    let enterEvent: KeyboardEvent;
    await act(async () => {
      enterEvent = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
      titleTextarea.dispatchEvent(enterEvent);
    });
    expect(enterEvent!.defaultPrevented).toBe(true);
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ title: 'First line Second line Third' }));

    view.unmount();
  });

  it('wraps Description textarea in .autogrow-field and tracks replicated value and min-block-size', () => {
    const view = mount(<QuickAddSheet isOpen={true} onSave={vi.fn()} onClose={vi.fn()} />);

    const notesTextarea = view.container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Description"]')!;
    expect(notesTextarea.className).toContain('wrap-break-word');

    const wrapper = notesTextarea.closest<HTMLElement>('.autogrow-field');
    expect(wrapper).toBeTruthy();
    expect(wrapper!.dataset.replicatedValue).toBe('Description (optional)');
    expect(wrapper!.style.getPropertyValue('--autogrow-min')).toBe('1lh');

    act(() => {
      setDescription(notesTextarea, 'Line one\nLine two');
    });
    expect(wrapper!.dataset.replicatedValue).toBe('Line one\nLine two');
    expect(wrapper!.style.getPropertyValue('--autogrow-min')).toBe('6lh');

    view.unmount();
  });

  it('adds safe-area padding and keeps a single submit button when expanded (Item N)', () => {
    const view = mount(
      <QuickAddSheet
        isOpen={true}
        onSave={vi.fn()}
        onClose={vi.fn()}
        initialTask={taskWithNotes('Line one\nLine two')}
      />
    );

    const dialog = dialogOf(view.container);
    expect(dialog.className).toContain('pt-[env(safe-area-inset-top)]');
    expect(dialog.className).toContain('pb-[env(safe-area-inset-bottom)]');
    const submitButtons = Array.from(dialog.querySelectorAll('button')).filter(
      (b) => b.textContent?.trim() === 'Save' || b.textContent?.trim() === 'Done'
    );
    expect(submitButtons).toHaveLength(1);
    expect(submitButtons[0]?.textContent?.trim()).toBe('Save');

    view.unmount();
  });

  it('shows clickable external link chips when title or notes contain URLs', () => {
    const emptyView = mount(
      <QuickAddSheet
        isOpen={true}
        onSave={vi.fn()}
        onClose={vi.fn()}
        initialTask={taskWithNotes('No links here')}
      />
    );
    expect(emptyView.container.querySelector('[data-testid="quick-add-links"]')).toBeNull();
    emptyView.unmount();

    const task: Task = {
      id: 't2',
      title: 'Read https://tempo.bot.nu',
      notes: 'Also check https://example.com/docs and https://tempo.bot.nu/',
      completionHistory: [],
      createdAt: 1,
      updatedAt: 1,
    };
    const linkView = mount(
      <QuickAddSheet isOpen={true} onSave={vi.fn()} onClose={vi.fn()} initialTask={task} />
    );
    const links = linkView.container.querySelectorAll<HTMLAnchorElement>(
      '[data-testid="quick-add-links"] a'
    );
    expect(links).toHaveLength(2);
    expect(links[0].getAttribute('href')).toBe('https://tempo.bot.nu/');
    expect(links[0].getAttribute('target')).toBe('_blank');
    expect(links[0].getAttribute('rel')).toBe('noopener noreferrer');
    expect(links[1].getAttribute('href')).toBe('https://example.com/docs');
    linkView.unmount();
  });
});
