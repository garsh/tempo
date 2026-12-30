import { useCallback, useEffect, useRef, type RefObject } from 'react';
import { useLatest } from '../../hooks/useLatest';
import { shiftMonthView, shiftWeek, type CalendarSwipeEvent } from './calendarNav';

interface UseCalendarHorizontalSwipeParams {
  containerRef: RefObject<HTMLDivElement | null>;
  trackRef: RefObject<HTMLDivElement | null>;
  pullingRef: RefObject<boolean>;
  effectiveExpanded: boolean;
  year: number;
  monthIndex: number;
  selectedDateStr: string | null;
  todayDate: Date;
  onSwipeLeft?: () => void;
  onSwipeRight?: () => void;
  onSelectDate: (dateStr: string) => void;
  onMonthChange: (year: number, monthIndex: number) => void;
  onSwipeProgress?: (event: CalendarSwipeEvent) => void;
}

export function useCalendarHorizontalSwipe({
  containerRef,
  trackRef,
  pullingRef,
  effectiveExpanded,
  year,
  monthIndex,
  selectedDateStr,
  todayDate,
  onSwipeLeft,
  onSwipeRight,
  onSelectDate,
  onMonthChange,
  onSwipeProgress,
}: UseCalendarHorizontalSwipeParams) {
  const currentDragOffsetRef = useRef(0);
  const justSwipedRef = useRef(false);
  const isSnappingRef = useRef(false);
  const snapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const justSwipedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onSwipeProgressRef = useLatest(onSwipeProgress);

  const pointerStartXRef = useRef(0);
  const pointerStartYRef = useRef(0);
  const pointerStartTimeRef = useRef(0);
  const pointerDirectionRef = useRef<'none' | 'horizontal' | 'vertical'>('none');
  const pointerCleanupRef = useRef<(() => void) | null>(null);

  const stopWindowSwipeTracking = useCallback(() => {
    const cleanup = pointerCleanupRef.current;
    if (cleanup) {
      pointerCleanupRef.current = null;
      cleanup();
    }
  }, []);

  useEffect(() => stopWindowSwipeTracking, [stopWindowSwipeTracking]);

  const applyHorizontalDrag = useCallback(
    (dx: number) => {
      currentDragOffsetRef.current = dx;
      if (trackRef.current) {
        trackRef.current.style.transition = 'none';
        trackRef.current.style.transform = `translateX(${dx}px)`;
      }
      const width = containerRef.current?.offsetWidth || 360;
      const cb = onSwipeProgressRef.current;
      cb?.({
        phase: 'drag',
        progress: Math.max(-1, Math.min(1, dx / width)),
      });
    },
    [containerRef, trackRef, onSwipeProgressRef]
  );

  const resetHorizontalTrack = useCallback(
    (notifyReset: boolean) => {
      currentDragOffsetRef.current = 0;
      if (trackRef.current) {
        trackRef.current.style.transition = 'none';
        trackRef.current.style.transform = 'translateX(0px)';
      }
      if (notifyReset) {
        const cb = onSwipeProgressRef.current;
        cb?.({ phase: 'reset' });
      }
    },
    [trackRef, onSwipeProgressRef]
  );

  const finishSwipe = useCallback(
    (dx: number, dt: number) => {
      const width = containerRef.current?.offsetWidth || 360;
      const velocity = dx / dt;
      let target: -1 | 0 | 1 = 0;

      if (dx <= -width * 0.18 || velocity < -0.3) {
        target = 1;
      } else if (dx >= width * 0.18 || velocity > 0.3) {
        target = -1;
      }

      justSwipedRef.current = true;
      isSnappingRef.current = true;

      const targetOffset = target === 1 ? -width : target === -1 ? width : 0;
      currentDragOffsetRef.current = targetOffset;
      if (trackRef.current) {
        trackRef.current.style.transition = 'transform 350ms cubic-bezier(0.25, 1, 0.5, 1)';
        trackRef.current.style.transform = `translateX(${targetOffset}px)`;
      }

      const SNAP_DURATION = 350;
      const cb = onSwipeProgressRef.current;
      cb?.({ phase: 'snap', target, durationMs: SNAP_DURATION });

      if (snapTimerRef.current) clearTimeout(snapTimerRef.current);
      snapTimerRef.current = setTimeout(() => {
        snapTimerRef.current = null;
        let monthWillChange = false;
        if (target !== 0) {
          const customHandler = target === 1 ? onSwipeLeft : onSwipeRight;
          if (customHandler) {
            customHandler();
          } else {
            const shifted = effectiveExpanded
              ? shiftMonthView(year, monthIndex, selectedDateStr, target, todayDate)
              : shiftWeek(selectedDateStr, target, todayDate);
            onSelectDate(shifted.dateStr);
            if (shifted.year !== year || shifted.monthIndex !== monthIndex) {
              monthWillChange = true;
              onMonthChange(shifted.year, shifted.monthIndex);
            } else if (effectiveExpanded) {
              onMonthChange(shifted.year, shifted.monthIndex);
            }
          }
        }

        isSnappingRef.current = false;
        resetHorizontalTrack(!monthWillChange);

        if (justSwipedTimerRef.current) clearTimeout(justSwipedTimerRef.current);
        justSwipedTimerRef.current = setTimeout(() => {
          justSwipedTimerRef.current = null;
          justSwipedRef.current = false;
        }, 100);
      }, SNAP_DURATION);
    },
    [
      containerRef,
      trackRef,
      effectiveExpanded,
      year,
      monthIndex,
      selectedDateStr,
      todayDate,
      onSwipeLeft,
      onSwipeRight,
      onSelectDate,
      onMonthChange,
      resetHorizontalTrack,
      onSwipeProgressRef,
    ]
  );

  const notifySwipeReset = useCallback(() => {
    const cb = onSwipeProgressRef.current;
    cb?.({ phase: 'reset' });
  }, [onSwipeProgressRef]);

  useEffect(() => {
    return () => {
      if (justSwipedTimerRef.current) {
        clearTimeout(justSwipedTimerRef.current);
        justSwipedTimerRef.current = null;
      }
      if (snapTimerRef.current) {
        clearTimeout(snapTimerRef.current);
        snapTimerRef.current = null;
        notifySwipeReset();
      }
    };
  }, [notifySwipeReset]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    let startX = 0;
    let startY = 0;
    let startTime = 0;
    let direction: 'none' | 'horizontal' | 'vertical' = 'none';

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1 || isSnappingRef.current) return;
      const t = e.touches[0];
      startX = t.clientX;
      startY = t.clientY;
      startTime = Date.now();
      direction = 'none';
    };

    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length !== 1 || isSnappingRef.current || pullingRef.current) return;

      const t = e.touches[0];
      const dx = t.clientX - startX;
      const dy = t.clientY - startY;

      if (direction === 'none') {
        if (Math.abs(dx) > 6 && Math.abs(dx) > Math.abs(dy)) {
          direction = 'horizontal';
        } else if (Math.abs(dy) > 6 && Math.abs(dy) > Math.abs(dx)) {
          direction = 'vertical';
        }
      }

      if (direction === 'horizontal') {
        if (e.cancelable) e.preventDefault();
        applyHorizontalDrag(dx);
      }
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (direction !== 'horizontal') {
        if (direction === 'none') resetHorizontalTrack(false);
        return;
      }
      direction = 'none';
      if (e.changedTouches[0]) {
        const dx = e.changedTouches[0].clientX - startX;
        const dt = Math.max(1, Date.now() - startTime);
        finishSwipe(dx, dt);
      }
    };

    const onTouchCancel = () => {
      direction = 'none';
      resetHorizontalTrack(true);
    };

    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('touchend', onTouchEnd, { passive: true });
    el.addEventListener('touchcancel', onTouchCancel, { passive: true });

    return () => {
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', onTouchEnd);
      el.removeEventListener('touchcancel', onTouchCancel);
    };
  }, [containerRef, pullingRef, finishSwipe, applyHorizontalDrag, resetHorizontalTrack]);

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.pointerType === 'touch' || isSnappingRef.current || e.button !== 0) return;
    stopWindowSwipeTracking();
    pointerStartXRef.current = e.clientX;
    pointerStartYRef.current = e.clientY;
    pointerStartTimeRef.current = Date.now();
    pointerDirectionRef.current = 'none';
    if (typeof window === 'undefined') return;

    const onWinMove = (ev: PointerEvent) => {
      if (
        ev.pointerType === 'touch' ||
        isSnappingRef.current ||
        pointerDirectionRef.current === 'vertical'
      ) {
        return;
      }
      if ((ev.buttons & 1) === 0) {
        stopWindowSwipeTracking();
        if (pointerDirectionRef.current === 'horizontal') {
          resetHorizontalTrack(true);
        }
        pointerDirectionRef.current = 'none';
        return;
      }
      const dx = ev.clientX - pointerStartXRef.current;
      const dy = ev.clientY - pointerStartYRef.current;

      if (pointerDirectionRef.current === 'none') {
        if (Math.abs(dx) > 6 && Math.abs(dx) > Math.abs(dy)) {
          pointerDirectionRef.current = 'horizontal';
        } else if (Math.abs(dy) > 6) {
          pointerDirectionRef.current = 'vertical';
        }
      }

      if (pointerDirectionRef.current === 'horizontal') {
        applyHorizontalDrag(dx);
      }
    };

    const onWinUp = (ev: PointerEvent) => {
      if (ev.pointerType === 'touch') return;
      stopWindowSwipeTracking();
      if (pointerDirectionRef.current === 'horizontal') {
        const dx = ev.clientX - pointerStartXRef.current;
        const dt = Math.max(1, Date.now() - pointerStartTimeRef.current);
        finishSwipe(dx, dt);
      }
      pointerDirectionRef.current = 'none';
    };

    const onWinCancel = () => {
      stopWindowSwipeTracking();
      if (pointerDirectionRef.current === 'horizontal') {
        resetHorizontalTrack(true);
      }
      pointerDirectionRef.current = 'none';
    };

    window.addEventListener('pointermove', onWinMove);
    window.addEventListener('pointerup', onWinUp);
    window.addEventListener('pointercancel', onWinCancel);
    window.addEventListener('blur', onWinCancel);
    pointerCleanupRef.current = () => {
      window.removeEventListener('pointermove', onWinMove);
      window.removeEventListener('pointerup', onWinUp);
      window.removeEventListener('pointercancel', onWinCancel);
      window.removeEventListener('blur', onWinCancel);
    };
  };

  const cancelPendingSwipe = useCallback(() => {
    stopWindowSwipeTracking();
    if (snapTimerRef.current) {
      clearTimeout(snapTimerRef.current);
      snapTimerRef.current = null;
    }
    if (justSwipedTimerRef.current) {
      clearTimeout(justSwipedTimerRef.current);
      justSwipedTimerRef.current = null;
    }
    isSnappingRef.current = false;
    justSwipedRef.current = false;
    currentDragOffsetRef.current = 0;
    pointerDirectionRef.current = 'none';
    resetHorizontalTrack(true);
  }, [resetHorizontalTrack, stopWindowSwipeTracking]);

  return {
    justSwipedRef,
    isSnappingRef,
    onPointerDown,
    cancelPendingSwipe,
  };
}
