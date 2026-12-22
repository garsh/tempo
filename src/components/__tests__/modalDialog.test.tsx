// @vitest-environment happy-dom
import { act, createRef, StrictMode, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ModalDialog } from '../ui/ModalDialog';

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

function pointerEvent(type: 'pointerdown' | 'pointerup' | 'pointercancel', clientX: number, clientY: number) {
  return new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX,
    clientY,
  });
}

function mockDialogBounds(dialog: HTMLDialogElement) {
  vi.spyOn(dialog, 'getBoundingClientRect').mockReturnValue({
    left: 100,
    top: 100,
    right: 440,
    bottom: 420,
    width: 340,
    height: 320,
    x: 100,
    y: 100,
    toJSON: () => ({}),
  });
}

describe('ModalDialog', () => {
  const mounted: Array<() => void> = [];

  afterEach(() => {
    while (mounted.length > 0) {
      mounted.pop()!();
    }
    vi.restoreAllMocks();
  });

  it('mounts only when open in default mode and focuses initialFocusRef', () => {
    const onClose = vi.fn();
    const onOpen = vi.fn();
    const focusRef = createRef<HTMLButtonElement>();
    const showModalSpy = vi.spyOn(HTMLDialogElement.prototype, 'showModal');

    const view = mount(
      <ModalDialog open={false} onClose={onClose} onOpen={onOpen} initialFocusRef={focusRef}>
        <button ref={focusRef} type="button">
          Focus target
        </button>
      </ModalDialog>
    );
    mounted.push(view.unmount);

    expect(view.container.querySelector('dialog')).toBeNull();

    view.rerender(
      <ModalDialog open={true} onClose={onClose} onOpen={onOpen} initialFocusRef={focusRef}>
        <button ref={focusRef} type="button">
          Focus target
        </button>
      </ModalDialog>
    );

    const dialog = view.container.querySelector('dialog');
    expect(dialog).not.toBeNull();
    expect(showModalSpy).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(focusRef.current);

    view.rerender(
      <ModalDialog open={false} onClose={onClose} onOpen={onOpen} initialFocusRef={focusRef}>
        <button ref={focusRef} type="button">
          Focus target
        </button>
      </ModalDialog>
    );
    expect(view.container.querySelector('dialog')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('supports keepMounted mode with ref forwarding and onOpen without firing onClose on programmatic close', () => {
    const onClose = vi.fn();
    const onOpen = vi.fn();
    const dialogRef = createRef<HTMLDialogElement>();
    const showModalSpy = vi.spyOn(HTMLDialogElement.prototype, 'showModal');

    const view = mount(
      <ModalDialog ref={dialogRef} open={false} keepMounted onOpen={onOpen} onClose={onClose}>
        <div>Body</div>
      </ModalDialog>
    );
    mounted.push(view.unmount);

    const dialog = view.container.querySelector('dialog')!;
    expect(dialog).not.toBeNull();
    expect(dialogRef.current).toBe(dialog);
    expect(dialog.open).toBe(false);
    expect(showModalSpy).not.toHaveBeenCalled();

    view.rerender(
      <ModalDialog ref={dialogRef} open={true} keepMounted onOpen={onOpen} onClose={onClose}>
        <div>Body</div>
      </ModalDialog>
    );
    expect(dialog.open).toBe(true);
    expect(showModalSpy).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenCalledTimes(1);

    view.rerender(
      <ModalDialog ref={dialogRef} open={false} keepMounted onOpen={onOpen} onClose={onClose}>
        <div>Body</div>
      </ModalDialog>
    );
    expect(dialog.open).toBe(false);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('handles light-dismiss fallback only for outside press+release without pointercancel', () => {
    const onClose = vi.fn();
    const view = mount(
      <ModalDialog open={true} onClose={onClose}>
        <div>Body</div>
      </ModalDialog>
    );
    mounted.push(view.unmount);

    const dialog = view.container.querySelector('dialog')!;
    mockDialogBounds(dialog);

    // Inside press + inside release -> stays open
    act(() => {
      dialog.dispatchEvent(pointerEvent('pointerdown', 200, 200));
      dialog.dispatchEvent(pointerEvent('pointerup', 210, 210));
    });
    expect(dialog.open).toBe(true);
    expect(onClose).not.toHaveBeenCalled();

    // Outside press + inside release -> stays open
    act(() => {
      dialog.dispatchEvent(pointerEvent('pointerdown', 20, 20));
      dialog.dispatchEvent(pointerEvent('pointerup', 200, 200));
    });
    expect(dialog.open).toBe(true);
    expect(onClose).not.toHaveBeenCalled();

    // Outside press + pointercancel + outside release -> stays open
    act(() => {
      dialog.dispatchEvent(pointerEvent('pointerdown', 20, 20));
      dialog.dispatchEvent(pointerEvent('pointercancel', 20, 20));
      dialog.dispatchEvent(pointerEvent('pointerup', 25, 25));
    });
    expect(dialog.open).toBe(true);
    expect(onClose).not.toHaveBeenCalled();

    // Outside press + outside release -> closes and fires onClose once
    act(() => {
      dialog.dispatchEvent(pointerEvent('pointerdown', 20, 20));
      dialog.dispatchEvent(pointerEvent('pointerup', 25, 25));
    });
    expect(dialog.open).toBe(false);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('stays open when a StrictMode remount defers the dialog close event', async () => {
    vi.spyOn(HTMLDialogElement.prototype, 'close').mockImplementation(function (
      this: HTMLDialogElement,
    ) {
      const dialog = this;
      dialog.open = false;
      queueMicrotask(() => {
        dialog.dispatchEvent(new Event('close'));
      });
    });

    const onClose = vi.fn();
    const view = mount(
      <StrictMode>
        <ModalDialog open onClose={onClose}>
          <div>Body</div>
        </ModalDialog>
      </StrictMode>,
    );
    mounted.push(view.unmount);

    await act(async () => {
      await new Promise<void>((resolve) => {
        queueMicrotask(() => resolve());
      });
    });

    const dialog = view.container.querySelector('dialog');
    expect(dialog).not.toBeNull();
    expect(dialog!.open).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('closes on synthetic Escape only when open', () => {
    const onClose = vi.fn();
    const view = mount(
      <ModalDialog open={false} keepMounted onClose={onClose}>
        <div>Body</div>
      </ModalDialog>
    );
    mounted.push(view.unmount);

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    expect(onClose).not.toHaveBeenCalled();

    view.rerender(
      <ModalDialog open={true} keepMounted onClose={onClose}>
        <div>Body</div>
      </ModalDialog>
    );
    const dialog = view.container.querySelector('dialog')!;
    expect(dialog.open).toBe(true);

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    expect(dialog.open).toBe(false);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
