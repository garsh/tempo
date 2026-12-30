// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useKeyboardShortcuts, type ShortcutHandlers } from '../useKeyboardShortcuts';

function mountHarness(handlers: ShortcutHandlers, enabled = true) {
  function Harness(props: { handlers: ShortcutHandlers; enabled: boolean }) {
    useKeyboardShortcuts(props.handlers, props.enabled);
    return null;
  }

  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  act(() => {
    root.render(<Harness handlers={handlers} enabled={enabled} />);
  });

  return {
    rerender(nextHandlers: ShortcutHandlers, nextEnabled = true) {
      act(() => {
        root.render(<Harness handlers={nextHandlers} enabled={nextEnabled} />);
      });
    },
    unmount() {
      act(() => root.unmount());
      container.remove();
    },
  };
}

describe('useKeyboardShortcuts', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  it('triggers all defined shortcut handlers and prevents default where applicable', () => {
    const handlers: Required<ShortcutHandlers> = {
      onCapture: vi.fn(),
      onSearch: vi.fn(),
      onEscape: vi.fn(),
      onOpenHelp: vi.fn(),
      onViewTasks: vi.fn(),
      onViewCalendar: vi.fn(),
      onViewSoon: vi.fn(),
      onViewSomeday: vi.fn(),
      onViewRecurring: vi.fn(),
      onToday: vi.fn(),
      onPrevPeriod: vi.fn(),
      onNextPeriod: vi.fn(),
    };

    const view = mountHarness(handlers, true);

    const expected: Array<[string, keyof ShortcutHandlers, boolean]> = [
      ['n', 'onCapture', true],
      ['/', 'onSearch', true],
      ['?', 'onOpenHelp', false],
      ['1', 'onViewCalendar', true],
      ['2', 'onViewSoon', true],
      ['3', 'onViewSomeday', true],
      ['4', 'onViewRecurring', true],
      ['5', 'onViewTasks', true],
      ['t', 'onToday', true],
      ['[', 'onPrevPeriod', true],
      [']', 'onNextPeriod', true],
      ['Escape', 'onEscape', false],
    ];

    for (const [key, handlerName, shouldPrevent] of expected) {
      const event = new KeyboardEvent('keydown', { key, cancelable: true, bubbles: true });
      act(() => {
        window.dispatchEvent(event);
      });
      expect(handlers[handlerName]).toHaveBeenCalledTimes(1);
      expect(event.defaultPrevented).toBe(shouldPrevent);
    }

    // Does not preventDefault when optional navigation/capture handlers are omitted
    view.rerender({});
    for (const key of ['n', '/', '1', '2', '3', '4', '5', 't', '[', ']']) {
      const event = new KeyboardEvent('keydown', { key, cancelable: true, bubbles: true });
      act(() => {
        window.dispatchEvent(event);
      });
      expect(event.defaultPrevented).toBe(false);
    }

    view.unmount();
  });

  it('ignores non-Escape shortcuts when ctrlKey, metaKey, or altKey is pressed', () => {
    const handlers: ShortcutHandlers = {
      onCapture: vi.fn(),
      onSearch: vi.fn(),
      onEscape: vi.fn(),
    };
    const view = mountHarness(handlers, true);

    for (const mod of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }]) {
      act(() => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', ...mod }));
        window.dispatchEvent(new KeyboardEvent('keydown', { key: '/', ...mod }));
      });
    }
    expect(handlers.onCapture).not.toHaveBeenCalled();
    expect(handlers.onSearch).not.toHaveBeenCalled();

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', ctrlKey: true }));
    });
    expect(handlers.onEscape).toHaveBeenCalledTimes(1);

    view.unmount();
  });

  it('ignores non-Escape shortcuts inside typing targets while still handling Escape', () => {
    const handlers: ShortcutHandlers = {
      onCapture: vi.fn(),
      onSearch: vi.fn(),
      onEscape: vi.fn(),
    };
    const view = mountHarness(handlers, true);

    const input = document.createElement('input');
    const textarea = document.createElement('textarea');
    const select = document.createElement('select');
    const editable = document.createElement('div');
    editable.contentEditable = 'true';
    document.body.append(input, textarea, select, editable);

    for (const target of [input, textarea, select, editable]) {
      act(() => {
        target.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', bubbles: true }));
        target.dispatchEvent(new KeyboardEvent('keydown', { key: '/', bubbles: true }));
      });
    }
    expect(handlers.onCapture).not.toHaveBeenCalled();
    expect(handlers.onSearch).not.toHaveBeenCalled();

    act(() => {
      textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(handlers.onEscape).toHaveBeenCalledTimes(1);

    view.unmount();
  });

  it('ignores all shortcuts including Escape when enabled is false and cleans up on unmount', () => {
    const removeSpy = vi.spyOn(window, 'removeEventListener');
    const handlers: ShortcutHandlers = {
      onCapture: vi.fn(),
      onEscape: vi.fn(),
    };

    const view = mountHarness(handlers, false);
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'n' }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(handlers.onCapture).not.toHaveBeenCalled();
    expect(handlers.onEscape).not.toHaveBeenCalled();

    view.rerender(handlers, true);
    view.unmount();
    expect(removeSpy).toHaveBeenCalledWith('keydown', expect.any(Function));
  });
});
