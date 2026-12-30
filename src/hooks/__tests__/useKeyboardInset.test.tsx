// @vitest-environment happy-dom
import { act, useEffect, type MutableRefObject } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  enableVirtualKeyboardOverlay,
  readKeyboardInset,
  readVirtualKeyboardInset,
  useKeyboardInset,
} from '../useKeyboardInset';

function createFakeVisualViewport(height: number, offsetTop = 0) {
  const target = new EventTarget();
  return Object.assign(target, { height, offsetTop });
}

function createFakeVirtualKeyboard(height: number) {
  const target = new EventTarget();
  return Object.assign(target, {
    overlaysContent: false,
    boundingRect: { height },
  });
}

describe('useKeyboardInset', () => {
  const origInnerHeight = window.innerHeight;
  const origVvDesc = Object.getOwnPropertyDescriptor(window, 'visualViewport');
  const origVkDesc = Object.getOwnPropertyDescriptor(navigator, 'virtualKeyboard');

  afterEach(() => {
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: origInnerHeight });
    if (origVvDesc) {
      Object.defineProperty(window, 'visualViewport', origVvDesc);
    } else {
      delete (window as { visualViewport?: unknown }).visualViewport;
    }
    if (origVkDesc) {
      Object.defineProperty(navigator, 'virtualKeyboard', origVkDesc);
    } else {
      delete (navigator as { virtualKeyboard?: unknown }).virtualKeyboard;
    }
    document.body.replaceChildren();
  });

  it('enables VirtualKeyboard overlay mode and applies the 100px inset threshold', () => {
    const vv = createFakeVisualViewport(750);
    const vk = createFakeVirtualKeyboard(90);
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 });
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: vv });
    Object.defineProperty(navigator, 'virtualKeyboard', { configurable: true, value: vk });

    enableVirtualKeyboardOverlay();
    expect(vk.overlaysContent).toBe(true);
    expect(readVirtualKeyboardInset()).toBe(0);
    expect(readKeyboardInset()).toBe(0);

    vv.height = 550;
    expect(readKeyboardInset()).toBe(250);

    vk.boundingRect = { height: 320 };
    expect(readVirtualKeyboardInset()).toBe(320);
    expect(readKeyboardInset()).toBe(320);
  });

  it('subscribes to resize/geometrychange, resets when inactive, and cleans up on unmount', () => {
    const vv = createFakeVisualViewport(800);
    const vk = createFakeVirtualKeyboard(0);
    const vvRemoveSpy = vi.spyOn(vv, 'removeEventListener');
    const vkRemoveSpy = vi.spyOn(vk, 'removeEventListener');
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 });
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: vv });
    Object.defineProperty(navigator, 'virtualKeyboard', { configurable: true, value: vk });

    const valueRef: { current: number } = { current: -1 };
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root: Root = createRoot(container);

    function Harness({ active }: { active: boolean }) {
      const inset = useKeyboardInset(active);
      useEffect(() => {
        valueRef.current = inset;
      });
      return null;
    }

    act(() => {
      root.render(<Harness active={true} />);
    });
    expect((valueRef as MutableRefObject<number>).current).toBe(0);

    act(() => {
      vv.height = 520;
      vv.dispatchEvent(new Event('resize'));
    });
    expect(valueRef.current).toBe(280);

    act(() => {
      vk.boundingRect = { height: 340 };
      vk.dispatchEvent(new Event('geometrychange'));
    });
    expect(valueRef.current).toBe(340);

    act(() => {
      root.render(<Harness active={false} />);
    });
    expect(valueRef.current).toBe(0);
    expect(vvRemoveSpy).toHaveBeenCalledWith('resize', expect.any(Function));
    expect(vkRemoveSpy).toHaveBeenCalledWith('geometrychange', expect.any(Function));

    act(() => root.unmount());
    container.remove();
  });
});
