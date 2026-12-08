// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { UndoToast } from '../ui/UndoToast';
import type { UndoToastState } from '../../hooks/useUndoToast';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function mountUndoToast(
  toast: UndoToastState,
  onDismiss: () => void,
  onUndo?: () => void,
) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);

  act(() => {
    root.render(<UndoToast toast={toast} onDismiss={onDismiss} onUndo={onUndo} />);
  });

  return {
    container,
    unmount() {
      act(() => root.unmount());
      container.remove();
    },
  };
}

describe('UndoToast', () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  it('renders the message and the Undo button with enlarged typography', () => {
    const onUndo = vi.fn();
    const onDismiss = vi.fn();
    const view = mountUndoToast(
      { id: 1, message: 'Deleted "Milk"', offerUndo: true },
      onDismiss,
      onUndo,
    );

    const toastEl = view.container.querySelector<HTMLElement>('[data-testid="undo-toast"]');
    expect(toastEl).not.toBeNull();

    const messageEl = toastEl?.querySelector('span');
    expect(messageEl?.textContent).toBe('Deleted "Milk"');
    expect(messageEl?.className).toContain('text-[17px]');
    expect(messageEl?.className).toContain('desktop:text-[16px]');

    const undoButton = Array.from(toastEl?.querySelectorAll('button') ?? []).find(
      (btn) => btn.textContent?.trim() === 'Undo',
    );
    expect(undoButton).toBeTruthy();
    expect(undoButton?.className).toContain('text-[17px]');
    expect(undoButton?.className).toContain('desktop:text-[16px]');

    const dismissButton = toastEl?.querySelector<HTMLButtonElement>(
      'button[aria-label="Dismiss notification"]',
    );
    expect(dismissButton).toBeTruthy();

    act(() => {
      undoButton?.click();
    });
    expect(onUndo).toHaveBeenCalledTimes(1);

    act(() => {
      dismissButton?.click();
    });
    expect(onDismiss).toHaveBeenCalledTimes(1);

    view.unmount();
  });

  it('hides the Undo button when offerUndo is false while keeping enlarged text', () => {
    const onDismiss = vi.fn();
    const view = mountUndoToast(
      { id: 2, message: 'Can\'t undo; "Milk" changed', offerUndo: false },
      onDismiss,
      vi.fn(),
    );

    const toastEl = view.container.querySelector<HTMLElement>('[data-testid="undo-toast"]');
    expect(toastEl).not.toBeNull();

    const messageEl = toastEl?.querySelector('span');
    expect(messageEl?.textContent).toBe('Can\'t undo; "Milk" changed');
    expect(messageEl?.className).toContain('text-[17px]');
    expect(messageEl?.className).toContain('desktop:text-[16px]');

    const undoButton = Array.from(toastEl?.querySelectorAll('button') ?? []).find(
      (btn) => btn.textContent?.trim() === 'Undo',
    );
    expect(undoButton).toBeUndefined();

    const dismissButton = toastEl?.querySelector<HTMLButtonElement>(
      'button[aria-label="Dismiss notification"]',
    );
    expect(dismissButton).toBeTruthy();

    act(() => {
      dismissButton?.click();
    });
    expect(onDismiss).toHaveBeenCalledTimes(1);

    view.unmount();
  });
});
