// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useEscapeKey } from '../useEscapeKey';

function mountHarness(
  active: boolean,
  onEscape: () => void,
  options?: Parameters<typeof useEscapeKey>[2]
) {
  function Harness(props: {
    active: boolean;
    onEscape: () => void;
    options?: Parameters<typeof useEscapeKey>[2];
  }) {
    useEscapeKey(props.active, props.onEscape, props.options);
    return null;
  }

  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  act(() => {
    root.render(<Harness active={active} onEscape={onEscape} options={options} />);
  });

  return {
    rerender(
      nextActive: boolean,
      nextOnEscape: () => void,
      nextOptions?: Parameters<typeof useEscapeKey>[2]
    ) {
      act(() => {
        root.render(<Harness active={nextActive} onEscape={nextOnEscape} options={nextOptions} />);
      });
    },
    unmount() {
      act(() => root.unmount());
      container.remove();
    },
  };
}

describe('useEscapeKey', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  it('calls onEscape when active and Escape is pressed, ignoring non-Escape keys', () => {
    const onEscape = vi.fn();
    const view = mountHarness(true, onEscape);

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }));
    });
    expect(onEscape).not.toHaveBeenCalled();

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(onEscape).toHaveBeenCalledTimes(1);

    view.unmount();
  });

  it('does not call onEscape when active is false', () => {
    const onEscape = vi.fn();
    const view = mountHarness(false, onEscape);

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(onEscape).not.toHaveBeenCalled();

    view.unmount();
  });

  it('respects capture, preventDefault, and stopPropagation options', () => {
    const onEscape = vi.fn();
    const bubbleListener = vi.fn();
    window.addEventListener('keydown', bubbleListener);

    const view = mountHarness(true, onEscape, {
      capture: true,
      preventDefault: true,
      stopPropagation: true,
    });

    const event = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true, bubbles: true });
    act(() => {
      window.dispatchEvent(event);
    });

    expect(onEscape).toHaveBeenCalledTimes(1);
    expect(event.defaultPrevented).toBe(true);
    expect(bubbleListener).not.toHaveBeenCalled();

    view.unmount();
    window.removeEventListener('keydown', bubbleListener);
  });

  it('invokes updated callback across rerenders without re-registering listener', () => {
    const addSpy = vi.spyOn(window, 'addEventListener');
    const first = vi.fn();
    const second = vi.fn();

    const view = mountHarness(true, first);
    const initialCalls = addSpy.mock.calls.filter(([t]) => t === 'keydown').length;
    expect(initialCalls).toBe(1);

    view.rerender(true, second);
    expect(addSpy.mock.calls.filter(([t]) => t === 'keydown').length).toBe(1);

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);

    view.unmount();
  });

  it('removes listener when active flips to false and on unmount', () => {
    const removeSpy = vi.spyOn(window, 'removeEventListener');
    const onEscape = vi.fn();
    const view = mountHarness(true, onEscape);

    view.rerender(false, onEscape);
    expect(removeSpy.mock.calls.filter(([t]) => t === 'keydown').length).toBe(1);

    view.rerender(true, onEscape);
    view.unmount();
    expect(removeSpy.mock.calls.filter(([t]) => t === 'keydown').length).toBe(2);
  });
});
