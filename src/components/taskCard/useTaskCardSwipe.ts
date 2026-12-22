import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useLatest } from '../../hooks/useLatest';

export const SWIPE_EASE = 'transform 200ms cubic-bezier(0.16, 1, 0.3, 1)';
const MOUSE_CLICK_MOVE_SLOP_PX = 4;
const TOUCH_CLICK_MOVE_SLOP_PX = 8;

/** Change Date + Snooze + Skip + Delete. Sized for 4 sm buttons (40px) plus padding and gaps. */
export const SWIPE_DRAWER_WIDTH_WITH_SNOOZE = 208;
/** Date + Skip + Delete. Sized for the sm button (40px) plus padding and gaps. */
export const SWIPE_DRAWER_WIDTH_WITH_SKIP = 160;
/** Date + Delete. Non-recurring rows do not reserve a Skip slot. */
export const SWIPE_DRAWER_WIDTH_WITHOUT_SKIP = 112;

/**
 * SwipeCoordinator manages mutual exclusion of open swipe drawers across task cards.
 * Decouples swipe UI state from the application root so that opening or closing a card
 * does not trigger a full React re-render of App.tsx or neighboring cards.
 */
export class SwipeCoordinator {
  private activeTaskId: string | null = null;
  private readonly listeners = new Map<string, (activeId: string | null) => void>();

  public register(taskId: string, onActiveChange: (activeId: string | null) => void): () => void {
    this.listeners.set(taskId, onActiveChange);
    return () => {
      this.listeners.delete(taskId);
      if (this.activeTaskId === taskId) {
        this.activeTaskId = null;
      }
    };
  }

  public notifyOpened(taskId: string): void {
    this.activeTaskId = taskId;
    for (const [id, callback] of this.listeners.entries()) {
      if (id !== taskId) {
        callback(taskId);
      }
    }
  }

  public notifyClosed(taskId: string): void {
    if (this.activeTaskId === taskId) {
      this.activeTaskId = null;
      for (const callback of this.listeners.values()) {
        callback(null);
      }
    }
  }

  public getActiveTaskId(): string | null {
    return this.activeTaskId;
  }
}

export const globalSwipeCoordinator = new SwipeCoordinator();

interface UseTaskCardSwipeParams {
  cardInstanceId: string;
  taskId: string;
  drawerWidth: number;
  isDragging: boolean;
  isSwipedOpen?: boolean;
  onSwipeChange?: (taskId: string, isOpen: boolean) => void;
  onRowPointerDown?: (e: React.PointerEvent<HTMLDivElement>) => void;
}

export function useTaskCardSwipe({
  cardInstanceId,
  taskId,
  drawerWidth,
  isDragging,
  isSwipedOpen,
  onSwipeChange,
  onRowPointerDown,
}: UseTaskCardSwipeParams) {
  const drawerWidthRef = useLatest(drawerWidth);

  const [swipeOffset, setSwipeOffset] = useState(0);
  const [isOpen, setIsOpen] = useState(false);
  const isOpenRef = useRef(false);
  const currentOffsetRef = useRef(0);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const drawerRef = useRef<HTMLDivElement | null>(null);
  const touchStartRef = useRef<{
    x: number;
    y: number;
    initialOffset: number;
    didMove: boolean;
  } | null>(null);
  const mouseStartRef = useRef<{
    pointerId: number;
    pointerType: string;
    x: number;
    y: number;
    initialOffset: number;
    swipeState: 'undecided' | 'horizontal' | 'cancelled';
    didMove: boolean;
  } | null>(null);
  const swipeDirectionRef = useRef<'horizontal' | 'vertical' | null>(null);
  const mouseCleanupRef = useRef<(() => void) | null>(null);
  const suppressClickRef = useRef(false);
  const suppressClickTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onSwipeChangeRef = useRef(onSwipeChange);

  useEffect(() => {
    onSwipeChangeRef.current = onSwipeChange;
  });

  const clearClickSuppression = useCallback(() => {
    if (suppressClickTimerRef.current !== null) {
      clearTimeout(suppressClickTimerRef.current);
      suppressClickTimerRef.current = null;
    }
    suppressClickRef.current = false;
  }, []);

  const suppressNextClick = useCallback(() => {
    if (suppressClickTimerRef.current !== null) {
      clearTimeout(suppressClickTimerRef.current);
    }
    suppressClickRef.current = true;
    suppressClickTimerRef.current = setTimeout(() => {
      suppressClickRef.current = false;
      suppressClickTimerRef.current = null;
    }, 220);
  }, []);

  const stopMouseSwipeTracking = () => {
    const cleanup = mouseCleanupRef.current;
    if (cleanup) {
      mouseCleanupRef.current = null;
      cleanup();
    }
  };

  useEffect(
    () => () => {
      stopMouseSwipeTracking();
      clearClickSuppression();
    },
    [clearClickSuppression]
  );

  const setDrawerVisibility = (visible: boolean, interactive: boolean) => {
    if (!drawerRef.current) return;
    drawerRef.current.style.visibility = visible ? 'visible' : 'hidden';
    drawerRef.current.style.pointerEvents = interactive ? 'auto' : 'none';
  };

  const placeDrawer = (offset: number, animate: boolean) => {
    const drawer = drawerRef.current;
    if (!drawer) return;
    drawer.style.transition = animate ? SWIPE_EASE : 'none';
    drawer.style.transform = `translateX(${drawerWidthRef.current + offset}px)`;
  };

  const openSwipe = () => {
    const width = drawerWidthRef.current;
    isOpenRef.current = true;
    currentOffsetRef.current = -width;
    placeDrawer(-width, true);
    setDrawerVisibility(true, true);
    setIsOpen(true);
    setSwipeOffset(-width);
    globalSwipeCoordinator.notifyOpened(cardInstanceId);
    onSwipeChangeRef.current?.(taskId, true);
  };

  const closeSwipe = () => {
    const wasOpen = isOpenRef.current;
    isOpenRef.current = false;
    currentOffsetRef.current = 0;
    placeDrawer(0, true);
    setDrawerVisibility(false, false);
    setIsOpen(false);
    setSwipeOffset(0);
    if (wasOpen) {
      globalSwipeCoordinator.notifyClosed(cardInstanceId);
      onSwipeChangeRef.current?.(taskId, false);
    }
  };

  const openSwipeRef = useRef(openSwipe);
  const closeSwipeRef = useRef(closeSwipe);
  useLayoutEffect(() => {
    openSwipeRef.current = openSwipe;
    closeSwipeRef.current = closeSwipe;
  });

  useEffect(() => {
    return globalSwipeCoordinator.register(cardInstanceId, (activeId) => {
      if (activeId !== cardInstanceId && isOpenRef.current) {
        closeSwipeRef.current();
      }
    });
  }, [cardInstanceId]);

  useEffect(() => {
    if (isSwipedOpen !== undefined) {
      if (isSwipedOpen && !isOpenRef.current) {
        openSwipeRef.current();
      } else if (!isSwipedOpen && isOpenRef.current) {
        closeSwipeRef.current();
      }
    }
  }, [isSwipedOpen]);

  const applySwipeOffset = (initialOffset: number, dx: number) => {
    const width = drawerWidthRef.current;
    const next = Math.min(0, Math.max(-width - 25, initialOffset + dx));
    currentOffsetRef.current = next;
    placeDrawer(next, false);
    setDrawerVisibility(next < 0, false);
  };

  const commitSwipe = (wasHorizontal: boolean) => {
    if (wasHorizontal) {
      suppressNextClick();

      if (currentOffsetRef.current < -drawerWidthRef.current * 0.35) {
        openSwipe();
      } else {
        closeSwipe();
      }
    } else if (!isOpenRef.current) {
      setDrawerVisibility(false, false);
    }
  };

  const commitSwipeRef = useRef(commitSwipe);
  const applySwipeOffsetRef = useRef(applySwipeOffset);
  const placeDrawerRef = useRef(placeDrawer);
  useLayoutEffect(() => {
    commitSwipeRef.current = commitSwipe;
    applySwipeOffsetRef.current = applySwipeOffset;
    placeDrawerRef.current = placeDrawer;
  });

  useEffect(() => {
    const el = bodyRef.current;
    if (isDragging) {
      touchStartRef.current = null;
      mouseStartRef.current = null;
      stopMouseSwipeTracking();
      swipeDirectionRef.current = null;
      if (isOpenRef.current) {
        closeSwipeRef.current();
      } else {
        setDrawerVisibility(false, false);
      }
      return;
    }
    if (!el) return;

    const handleTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      clearClickSuppression();
      const touch = e.touches[0];
      touchStartRef.current = {
        x: touch.clientX,
        y: touch.clientY,
        initialOffset: isOpenRef.current ? -drawerWidthRef.current : 0,
        didMove: false,
      };
      swipeDirectionRef.current = null;
    };

    const handleTouchMove = (e: TouchEvent) => {
      const start = touchStartRef.current;
      if (!start || e.touches.length !== 1) return;
      const touch = e.touches[0];
      const dx = touch.clientX - start.x;
      const dy = touch.clientY - start.y;

      if (!start.didMove && Math.hypot(dx, dy) > TOUCH_CLICK_MOVE_SLOP_PX) {
        start.didMove = true;
      }

      if (swipeDirectionRef.current === null) {
        if (Math.abs(dy) > Math.abs(dx) && Math.abs(dy) > 7) {
          swipeDirectionRef.current = 'vertical';
        } else if (Math.abs(dx) > Math.abs(dy) && Math.abs(dx) > 7) {
          swipeDirectionRef.current = 'horizontal';
        }
      }

      if (swipeDirectionRef.current === 'horizontal') {
        applySwipeOffsetRef.current(start.initialOffset, dx);
      }
    };

    const handleTouchEnd = (e: TouchEvent) => {
      const start = touchStartRef.current;
      const dir = swipeDirectionRef.current;
      const touch = e.changedTouches?.[0];
      const moved =
        Boolean(start?.didMove) ||
        (start != null &&
          touch != null &&
          Math.hypot(touch.clientX - start.x, touch.clientY - start.y) > TOUCH_CLICK_MOVE_SLOP_PX);
      touchStartRef.current = null;
      swipeDirectionRef.current = null;
      if (moved) {
        suppressNextClick();
      }
      commitSwipeRef.current(dir === 'horizontal');
    };

    el.addEventListener('touchstart', handleTouchStart, { passive: true });
    el.addEventListener('touchmove', handleTouchMove, { passive: true });
    el.addEventListener('touchend', handleTouchEnd, { passive: true });
    el.addEventListener('touchcancel', handleTouchEnd, { passive: true });

    return () => {
      el.removeEventListener('touchstart', handleTouchStart);
      el.removeEventListener('touchmove', handleTouchMove);
      el.removeEventListener('touchend', handleTouchEnd);
      el.removeEventListener('touchcancel', handleTouchEnd);
      touchStartRef.current = null;
      swipeDirectionRef.current = null;
      if (!isOpenRef.current) {
        setDrawerVisibility(false, false);
        if (currentOffsetRef.current !== 0) {
          currentOffsetRef.current = 0;
          placeDrawerRef.current(0, false);
        }
      }
    };
  }, [isDragging, taskId, drawerWidthRef, clearClickSuppression, suppressNextClick]);

  const handleRowPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    onRowPointerDown?.(e);
    if ((e.pointerType === 'mouse' || e.pointerType === 'pen') && e.button === 0 && !isDragging) {
      if ((e.target as HTMLElement).closest('button, input, a, [data-drag-handle="true"]')) return;
      clearClickSuppression();
      stopMouseSwipeTracking();
      const cardEl = e.currentTarget;
      mouseStartRef.current = {
        pointerId: e.pointerId,
        pointerType: e.pointerType,
        x: e.clientX,
        y: e.clientY,
        initialOffset: isOpenRef.current ? -drawerWidthRef.current : 0,
        swipeState: 'undecided',
        didMove: false,
      };
      if (typeof window === 'undefined') return;

      const markMovedIfNeeded = (
        ev: PointerEvent,
        state: NonNullable<typeof mouseStartRef.current>
      ) => {
        if (state.didMove) return;
        const dist = Math.hypot(ev.clientX - state.x, ev.clientY - state.y);
        if (
          dist > MOUSE_CLICK_MOVE_SLOP_PX ||
          (ev.target instanceof Node && !cardEl.contains(ev.target))
        ) {
          state.didMove = true;
        }
      };

      const onCardLeave = (ev: PointerEvent) => {
        const state = mouseStartRef.current;
        if (!state || ev.pointerId !== state.pointerId || ev.pointerType !== state.pointerType) {
          return;
        }
        state.didMove = true;
      };

      const onWinMove = (ev: PointerEvent) => {
        const state = mouseStartRef.current;
        if (!state || ev.pointerId !== state.pointerId || ev.pointerType !== state.pointerType) {
          return;
        }
        markMovedIfNeeded(ev, state);
        if (ev.pointerType === 'mouse' && (ev.buttons & 1) === 0) {
          stopMouseSwipeTracking();
          mouseStartRef.current = null;
          if (state.didMove) {
            suppressNextClick();
          }
          commitSwipeRef.current(state.swipeState === 'horizontal');
          return;
        }
        const dx = ev.clientX - state.x;
        const dy = ev.clientY - state.y;
        if (state.swipeState === 'undecided') {
          if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) {
            state.swipeState = 'cancelled';
          } else if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy)) {
            state.swipeState = 'horizontal';
          }
        }
        if (state.swipeState === 'horizontal') {
          applySwipeOffsetRef.current(state.initialOffset, dx);
        }
      };

      const onWinUp = (ev: PointerEvent) => {
        const state = mouseStartRef.current;
        if (!state || ev.pointerId !== state.pointerId || ev.pointerType !== state.pointerType) {
          return;
        }
        markMovedIfNeeded(ev, state);
        stopMouseSwipeTracking();
        mouseStartRef.current = null;
        if (state.didMove) {
          suppressNextClick();
        }
        commitSwipeRef.current(state.swipeState === 'horizontal');
      };

      const onWinCancel = (ev: Event) => {
        const state = mouseStartRef.current;
        if (ev.type === 'pointercancel') {
          const pe = ev as PointerEvent;
          if (!state || pe.pointerId !== state.pointerId || pe.pointerType !== state.pointerType) {
            return;
          }
        }
        stopMouseSwipeTracking();
        if (!state) return;
        const wasOpened = state.initialOffset !== 0;
        mouseStartRef.current = null;
        if (state.didMove) {
          suppressNextClick();
        }
        if (wasOpened) {
          openSwipeRef.current();
        } else {
          closeSwipeRef.current();
        }
      };

      cardEl.addEventListener('pointerleave', onCardLeave);
      window.addEventListener('pointermove', onWinMove);
      window.addEventListener('pointerup', onWinUp);
      window.addEventListener('pointercancel', onWinCancel);
      window.addEventListener('blur', onWinCancel);
      mouseCleanupRef.current = () => {
        cardEl.removeEventListener('pointerleave', onCardLeave);
        window.removeEventListener('pointermove', onWinMove);
        window.removeEventListener('pointerup', onWinUp);
        window.removeEventListener('pointercancel', onWinCancel);
        window.removeEventListener('blur', onWinCancel);
      };
    }
  };

  return {
    bodyRef,
    drawerRef,
    isOpen,
    swipeOffset,
    suppressClickRef,
    closeSwipe,
    handleRowPointerDown,
  };
}
