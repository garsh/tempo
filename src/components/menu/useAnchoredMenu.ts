import { useLayoutEffect, useState, type RefObject } from 'react';
import { useEscapeKey } from '../../hooks/useEscapeKey';
import { readVirtualKeyboardInset, subscribeKeyboardInset } from '../../hooks/useKeyboardInset';

const MENU_MARGIN = 8;
const DEFAULT_MENU_WIDTH = 188;
const DEFAULT_MENU_HEIGHT = 44 * 3 + 19;
const GAP = 6;

export interface ViewportBox {
  width: number;
  height: number;
  offsetTop: number;
  offsetLeft: number;
}

/** Fixed-position coordinates for a choice menu, flipped above the anchor when the visible viewport is short. */
export function dateChoiceMenuPosition(
  anchor: Pick<DOMRect, 'top' | 'bottom' | 'left'> | null,
  viewport: ViewportBox,
  menuHeight: number = DEFAULT_MENU_HEIGHT,
  menuWidth: number = DEFAULT_MENU_WIDTH,
): { top: number; left: number } {
  if (!anchor) return { top: MENU_MARGIN, left: MENU_MARGIN };

  const visibleTop = viewport.offsetTop;
  const visibleLeft = viewport.offsetLeft;
  const visibleBottom = visibleTop + viewport.height;
  const visibleRight = visibleLeft + viewport.width;

  const spaceBelow = visibleBottom - anchor.bottom;
  const spaceAbove = anchor.top - visibleTop;
  let top = anchor.bottom + GAP;
  if (spaceBelow < menuHeight + MENU_MARGIN && spaceAbove > spaceBelow) {
    top = anchor.top - menuHeight - GAP;
  }
  top = Math.max(
    visibleTop + MENU_MARGIN,
    Math.min(top, visibleBottom - menuHeight - MENU_MARGIN),
  );

  const left = Math.max(
    visibleLeft + MENU_MARGIN,
    Math.min(anchor.left, visibleRight - menuWidth - MENU_MARGIN),
  );
  return { top, left };
}

function currentViewport(): ViewportBox {
  const vv = window.visualViewport;
  const baseHeight = vv?.height ?? window.innerHeight;
  const vkInset = readVirtualKeyboardInset();
  const height = vkInset > 0 ? Math.min(baseHeight, Math.max(0, window.innerHeight - vkInset)) : baseHeight;
  return {
    width: vv?.width ?? window.innerWidth,
    height,
    offsetTop: vv?.offsetTop ?? 0,
    offsetLeft: vv?.offsetLeft ?? 0,
  };
}

export function handleMenuArrowKeyDown(
  e: React.KeyboardEvent<HTMLDivElement>,
  container: HTMLDivElement | null,
) {
  if (!container) return;
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
  const items = Array.from(
    container.querySelectorAll<HTMLElement>('[role="menuitemradio"], [role="menuitemcheckbox"], [role="menuitem"]')
  ).filter((el) => !el.hasAttribute('disabled') && el.getAttribute('aria-disabled') !== 'true');
  if (items.length === 0) return;
  e.preventDefault();
  const curIdx = items.indexOf(document.activeElement as HTMLElement);
  let nextIdx = 0;
  if (e.key === 'ArrowDown') {
    nextIdx = curIdx >= 0 ? (curIdx + 1) % items.length : 0;
  } else if (e.key === 'ArrowUp') {
    nextIdx = curIdx >= 0 ? (curIdx - 1 + items.length) % items.length : items.length - 1;
  } else if (e.key === 'Home') {
    nextIdx = 0;
  } else if (e.key === 'End') {
    nextIdx = items.length - 1;
  }
  items[nextIdx]?.focus({ preventScroll: true });
}

interface UseAnchoredMenuOptions {
  open: boolean;
  anchorRef?: RefObject<HTMLElement | null>;
  anchorRect?: Pick<DOMRect, 'top' | 'bottom' | 'left'> | null;
  cardRef: RefObject<HTMLDivElement | null>;
  menuHeight: number;
  menuWidth: number;
  onClose: () => void;
}

/**
 * Shared positioning, Escape dismissal, and initial focus management for anchored choice menus.
 */
export function useAnchoredMenu({
  open,
  anchorRef,
  anchorRect,
  cardRef,
  menuHeight,
  menuWidth,
  onClose,
}: UseAnchoredMenuOptions): { top: number; left: number } {
  const [pos, setPos] = useState({ top: MENU_MARGIN, left: MENU_MARGIN });

  useLayoutEffect(() => {
    if (!open) return;
    const update = () => {
      const rect = anchorRect ?? anchorRef?.current?.getBoundingClientRect() ?? null;
      setPos(
        dateChoiceMenuPosition(
          rect,
          currentViewport(),
          menuHeight,
          menuWidth,
        )
      );
    };
    update();
    window.addEventListener('resize', update);
    const unsubscribeKeyboard = subscribeKeyboardInset(update);
    return () => {
      window.removeEventListener('resize', update);
      unsubscribeKeyboard();
    };
  }, [open, anchorRef, anchorRect, menuHeight, menuWidth]);

  useEscapeKey(open, onClose, {
    capture: true,
    preventDefault: true,
    stopPropagation: true,
  });

  useLayoutEffect(() => {
    if (open) {
      cardRef.current
        ?.querySelector<HTMLElement>(
          '[role="menuitemradio"]:not([disabled]):not([aria-disabled="true"]), [role="menuitemcheckbox"]:not([disabled]):not([aria-disabled="true"]), [role="menuitem"]:not([disabled]):not([aria-disabled="true"])'
        )
        ?.focus({ preventScroll: true });
    }
  }, [open, cardRef]);

  return pos;
}
