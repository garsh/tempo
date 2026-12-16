import { useEffect, useState } from 'react';

const KEYBOARD_INSET_THRESHOLD_PX = 100;

interface VirtualKeyboardLike extends EventTarget {
  overlaysContent: boolean;
  boundingRect?: { height?: number };
}

function getVirtualKeyboard(): VirtualKeyboardLike | null {
  if (typeof navigator === 'undefined') return null;
  const vk = (navigator as Navigator & { virtualKeyboard?: VirtualKeyboardLike }).virtualKeyboard;
  return vk ?? null;
}

/**
 * Opt into VirtualKeyboard overlay mode (`overlaysContent = true`) so Chrome
 * on Android does not resize the viewport surface when the soft keyboard animates.
 */
export function enableVirtualKeyboardOverlay(): void {
  const vk = getVirtualKeyboard();
  if (vk) {
    vk.overlaysContent = true;
  }
}

/**
 * Read keyboard height in pixels from `navigator.virtualKeyboard.boundingRect`.
 * Ignores small deltas (<= 100px).
 */
export function readVirtualKeyboardInset(): number {
  const vk = getVirtualKeyboard();
  const h = Math.max(0, Math.round(vk?.boundingRect?.height ?? 0));
  return h > KEYBOARD_INSET_THRESHOLD_PX ? h : 0;
}

/**
 * Compute the height obscured by an open virtual keyboard from `window.visualViewport`
 * and `navigator.virtualKeyboard`. Ignores small deltas (<= 100px).
 */
export function readKeyboardInset(): number {
  let vvInset = 0;
  if (typeof window !== 'undefined') {
    const vv = window.visualViewport;
    if (vv) {
      const activeInset = Math.max(0, Math.round(window.innerHeight - (vv.height + vv.offsetTop)));
      if (activeInset > KEYBOARD_INSET_THRESHOLD_PX) vvInset = activeInset;
    }
  }
  return Math.max(vvInset, readVirtualKeyboardInset());
}

/**
 * Subscribe to virtual keyboard geometry changes via `window.visualViewport`
 * and `navigator.virtualKeyboard`.
 */
export function subscribeKeyboardInset(onChange: () => void): () => void {
  const vv = typeof window !== 'undefined' ? window.visualViewport : null;
  const vk = getVirtualKeyboard();

  if (vv) {
    vv.addEventListener('resize', onChange);
    vv.addEventListener('scroll', onChange);
  }
  if (vk) {
    vk.addEventListener('geometrychange', onChange);
  }

  return () => {
    if (vv) {
      vv.removeEventListener('resize', onChange);
      vv.removeEventListener('scroll', onChange);
    }
    if (vk) {
      vk.removeEventListener('geometrychange', onChange);
    }
  };
}

/**
 * Track the virtual keyboard height in pixels while `active` is true.
 */
export function useKeyboardInset(active: boolean): number {
  const [inset, setInset] = useState(0);

  if (!active && inset !== 0) {
    setInset(0);
  }

  useEffect(() => {
    if (!active || typeof window === 'undefined') return;

    const update = () => {
      setInset(readKeyboardInset());
    };

    update();
    return subscribeKeyboardInset(update);
  }, [active]);

  return active ? inset : 0;
}
