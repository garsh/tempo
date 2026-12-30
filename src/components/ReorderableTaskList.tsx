import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Task } from '../types/task';
import { useLatest } from '../hooks/useLatest';
import { moveItemToSlot } from './reorderHelpers';

const LONG_PRESS_MS = 350;
const MOVE_SLOP_PX = 8;
const SETTLE_MS = 165;
const PENDING_ORDER_TIMEOUT_MS = 1500;

function rowKey(task: Task): string {
  return task.dueAt ? `${task.id}:${task.dueAt}` : task.id;
}

export interface RowDragProps {
  reorderEnabled: boolean;
  isDragging: boolean;
  isSettling: boolean;
  isDragActive: boolean;
  dragOffsetY: number;
  shiftY: number;
  /** Attaches the row element. Named without a `Ref` suffix so it is not treated as a ref object. */
  attachRow: (el: HTMLDivElement | null) => void;
  onRowPointerDown: (e: React.PointerEvent<HTMLDivElement>) => void;
  onRowClickCapture: (e: React.MouseEvent<HTMLDivElement>) => void;
  onRowContextMenu: (e: React.MouseEvent<HTMLDivElement>) => void;
}

interface ReorderableTaskListProps {
  tasks: Task[];
  enabled: boolean;
  onReorder: (orderedIds: string[]) => void;
  onDragActiveChange?: (active: boolean) => void;
  renderRow: (task: Task, dragProps: RowDragProps) => React.ReactNode;
}

interface RowSnapshot {
  id: string;
  top: number;
  height: number;
  midpoint: number;
}

interface DragState {
  taskId: string;
  fromIndex: number;
  targetIndex: number;
  offsetY: number;
  settling: boolean;
  draggedHeight: number;
  indicatorTop: number | null;
  orderKeys: string[];
}

interface PendingPress {
  taskId: string;
  pointerId: number;
  startX: number;
  startY: number;
  timerId: number;
}

interface ActiveDrag {
  taskId: string;
  pointerId: number;
  fromIndex: number;
  startY: number;
  targetIndex: number;
  offsetY: number;
  draggedHeight: number;
  containerTop: number;
  snapshots: RowSnapshot[];
  orderKeys: string[];
}

function computeDestOffsetY(
  snapshots: RowSnapshot[],
  fromIndex: number,
  insertAt: number
): number {
  if (insertAt === fromIndex) return 0;
  let sum = 0;
  if (insertAt > fromIndex) {
    for (let k = fromIndex + 1; k <= insertAt; k++) {
      sum += snapshots[k]?.height ?? 0;
    }
    return sum;
  }
  for (let k = insertAt; k < fromIndex; k++) {
    sum += snapshots[k]?.height ?? 0;
  }
  return -sum;
}

function DropIndicator({ top }: { top: number }) {
  return (
    <div
      aria-hidden
      data-testid="drop-indicator"
      style={{ top }}
      className="absolute left-3 right-3 sm:left-4 sm:right-4 -translate-y-1/2 h-0.5 bg-accent rounded-full pointer-events-none z-10"
    >
      <span className="absolute -left-1 -top-[3px] w-2 h-2 rounded-full bg-accent" />
    </div>
  );
}

/**
 * Renders a list of tasks that can be reordered by dragging.
 * Pressing a row always requires a long press so vertical drags can scroll or pull
 * and horizontal drags can swipe. Desktop mouse dragging on the grip handle starts immediately.
 * A short press that does not move stays a tap.
 */
export function ReorderableTaskList({
  tasks,
  enabled,
  onReorder,
  onDragActiveChange,
  renderRow,
}: ReorderableTaskListProps) {
  const [dragState, setDragState] = useState<DragState | null>(null);
  const [pendingOrderIds, setPendingOrderIds] = useState<string[] | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const rowRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const pendingRef = useRef<PendingPress | null>(null);
  const activeRef = useRef<ActiveDrag | null>(null);
  const settleTimerRef = useRef<number | null>(null);
  const suppressClickRef = useRef(false);
  const suppressClickTimerRef = useRef<number | null>(null);
  const attachDragTouchRef = useRef<() => void>(() => {});
  const detachDragTouchRef = useRef<() => void>(() => {});
  const attachPointerListenersRef = useRef<() => void>(() => {});
  const detachPointerListenersRef = useRef<() => void>(() => {});

  const tasksRef = useRef(tasks);
  const enabledRef = useLatest(enabled);
  const onReorderRef = useRef(onReorder);
  const onDragActiveChangeRef = useRef(onDragActiveChange);
  const [rowCallbacks] = useState(
    () =>
      new Map<
        string,
        {
          attachRow: (el: HTMLDivElement | null) => void;
          onRowPointerDown: (e: React.PointerEvent<HTMLDivElement>) => void;
        }
      >(),
  );

  useEffect(() => {
    onReorderRef.current = onReorder;
    onDragActiveChangeRef.current = onDragActiveChange;
  });

  // Clear optimistic pending order once `tasks` reflects the new order or the item set changes
  if (pendingOrderIds) {
    const sameOrder =
      tasks.length === pendingOrderIds.length &&
      tasks.every((t, i) => rowKey(t) === pendingOrderIds[i]);
    const pendingSet = new Set(pendingOrderIds);
    const sameKeys =
      tasks.length === pendingOrderIds.length &&
      tasks.every((t) => pendingSet.has(rowKey(t)));
    if (sameOrder || !sameKeys) setPendingOrderIds(null);
  }

  useEffect(() => {
    if (!pendingOrderIds) return;
    const timer = window.setTimeout(() => {
      setPendingOrderIds(null);
    }, PENDING_ORDER_TIMEOUT_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [pendingOrderIds]);

  const displayTasks = useMemo(() => {
    const activeOrderIds = dragState?.orderKeys ?? pendingOrderIds;
    if (!activeOrderIds) return tasks;
    const byKey = new Map(tasks.map((t) => [rowKey(t), t]));
    const ordered: Task[] = [];
    for (const key of activeOrderIds) {
      const t = byKey.get(key);
      if (t) {
        ordered.push(t);
        byKey.delete(key);
      }
    }
    for (const t of byKey.values()) ordered.push(t);
    return ordered;
  }, [tasks, pendingOrderIds, dragState?.orderKeys]);

  useEffect(() => {
    tasksRef.current = displayTasks;
  }, [displayTasks]);

  useLayoutEffect(() => {
    const active = activeRef.current;
    if (!active) return;
    const draggedEl = rowRefs.current.get(active.taskId);
    if (draggedEl) {
      draggedEl.style.transform = `translateY(${active.offsetY}px)`;
      draggedEl.style.transition = 'none';
    }
  }, [dragState]);

  const clearSuppressClickTimer = useCallback(() => {
    if (suppressClickTimerRef.current !== null) {
      window.clearTimeout(suppressClickTimerRef.current);
      suppressClickTimerRef.current = null;
    }
  }, []);

  const clearPending = useCallback(() => {
    const p = pendingRef.current;
    if (p) {
      window.clearTimeout(p.timerId);
      pendingRef.current = null;
    }
  }, []);

  const cleanupDragImmediate = useCallback(() => {
    detachDragTouchRef.current();
    detachPointerListenersRef.current();
    clearPending();
    if (settleTimerRef.current !== null) {
      window.clearTimeout(settleTimerRef.current);
      settleTimerRef.current = null;
    }
    if (activeRef.current) {
      const draggedEl = rowRefs.current.get(activeRef.current.taskId);
      if (draggedEl) {
        draggedEl.style.transform = '';
        draggedEl.style.transition = '';
      }
      activeRef.current = null;
      setDragState(null);
      onDragActiveChangeRef.current?.(false);
    }
    clearSuppressClickTimer();
    suppressClickTimerRef.current = window.setTimeout(() => {
      suppressClickTimerRef.current = null;
      suppressClickRef.current = false;
    }, 150);
  }, [clearPending, clearSuppressClickTimer]);

  useEffect(() => {
    return () => {
      clearPending();
      clearSuppressClickTimer();
      if (settleTimerRef.current !== null) {
        window.clearTimeout(settleTimerRef.current);
      }
      if (activeRef.current) {
        activeRef.current = null;
        onDragActiveChangeRef.current?.(false);
      }
    };
  }, [clearPending, clearSuppressClickTimer]);

  useEffect(() => {
    const computeTargetIndex = (clientY: number, snapshots: RowSnapshot[]): number => {
      for (let i = 0; i < snapshots.length; i++) {
        if (clientY < snapshots[i].midpoint) {
          return i;
        }
      }
      return snapshots.length;
    };

    const computeIndicatorTop = (active: ActiveDrag, targetIndex: number): number | null => {
      const insertAt = targetIndex > active.fromIndex ? targetIndex - 1 : targetIndex;
      if (insertAt === active.fromIndex) return null;
      const destOffsetY = computeDestOffsetY(active.snapshots, active.fromIndex, insertAt);
      const fromSnap = active.snapshots[active.fromIndex];
      if (!fromSnap) return null;
      return fromSnap.top - active.containerTop + destOffsetY + active.draggedHeight / 2;
    };

    const onPointerMove = (e: PointerEvent) => {
      const p = pendingRef.current;
      if (p && e.pointerId === p.pointerId) {
        const dx = e.clientX - p.startX;
        const dy = e.clientY - p.startY;
        if (Math.hypot(dx, dy) <= MOVE_SLOP_PX) return;

        // Moving past slop before the long press fires cancels pending reorder
        // so vertical drags can scroll/pull and horizontal drags can swipe.
        clearPending();
        if (!activeRef.current) detachPointerListeners();
      }

      const active = activeRef.current;
      if (!active || e.pointerId !== active.pointerId) return;

      const offsetY = e.clientY - active.startY;
      const fromSnap = active.snapshots[active.fromIndex];
      const probeY =
        fromSnap && fromSnap.height > 0
          ? offsetY < 0
            ? fromSnap.top + offsetY
            : offsetY > 0
              ? fromSnap.top + fromSnap.height + offsetY
              : fromSnap.midpoint
          : e.clientY;
      const targetIndex = computeTargetIndex(probeY, active.snapshots);
      const prevTargetIndex = active.targetIndex;
      active.offsetY = offsetY;
      active.targetIndex = targetIndex;
      const draggedEl = rowRefs.current.get(active.taskId);
      if (draggedEl) {
        draggedEl.style.transform = `translateY(${offsetY}px)`;
        draggedEl.style.transition = 'none';
      }
      if (targetIndex !== prevTargetIndex) {
        setDragState({
          taskId: active.taskId,
          fromIndex: active.fromIndex,
          targetIndex,
          offsetY,
          settling: false,
          draggedHeight: active.draggedHeight,
          indicatorTop: computeIndicatorTop(active, targetIndex),
          orderKeys: active.orderKeys,
        });
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (activeRef.current && e.cancelable) e.preventDefault();
    };
    let dragTouchAttached = false;
    const attachDragTouch = () => {
      if (dragTouchAttached) return;
      dragTouchAttached = true;
      window.addEventListener('touchmove', onTouchMove, { passive: false });
    };
    const detachDragTouch = () => {
      if (!dragTouchAttached) return;
      dragTouchAttached = false;
      window.removeEventListener('touchmove', onTouchMove);
    };
    attachDragTouchRef.current = attachDragTouch;
    detachDragTouchRef.current = detachDragTouch;

    const onPointerUp = (e: PointerEvent) => {
      const p = pendingRef.current;
      if (p && e.pointerId === p.pointerId) {
        clearPending();
        detachPointerListeners();
        return;
      }

      const active = activeRef.current;
      if (!active || e.pointerId !== active.pointerId) return;

      detachDragTouch();
      detachPointerListeners();
      activeRef.current = null;
      const { taskId, fromIndex, targetIndex, draggedHeight, snapshots } = active;
      const insertAt = targetIndex > fromIndex ? targetIndex - 1 : targetIndex;
      const destOffsetY = computeDestOffsetY(snapshots, fromIndex, insertAt);
      const list = tasksRef.current;
      const reordered = moveItemToSlot(list, fromIndex, targetIndex);
      const reorderedIds = reordered !== list ? reordered.map((t) => t.id) : null;
      const reorderedKeys = reordered !== list ? reordered.map(rowKey) : null;

      if (reorderedKeys) {
        setPendingOrderIds(reorderedKeys);
      }
      if (reorderedIds) {
        onReorderRef.current(reorderedIds);
      }

      const draggedEl = rowRefs.current.get(taskId);
      if (draggedEl) {
        draggedEl.style.transition = 'transform 160ms cubic-bezier(0.2, 0, 0, 1), opacity 160ms ease';
        draggedEl.style.transform = `translateY(${destOffsetY}px)`;
      }

      // Smoothly drop the dragged item into the now-empty slot before clearing transforms
      setDragState({
        taskId,
        fromIndex,
        targetIndex,
        offsetY: destOffsetY,
        settling: true,
        draggedHeight,
        indicatorTop: null,
        orderKeys: active.orderKeys,
      });

      settleTimerRef.current = window.setTimeout(() => {
        settleTimerRef.current = null;
        const settledEl = rowRefs.current.get(taskId);
        if (settledEl) {
          settledEl.style.transform = '';
          settledEl.style.transition = '';
        }
        setDragState(null);
        onDragActiveChangeRef.current?.(false);
        clearSuppressClickTimer();
        suppressClickTimerRef.current = window.setTimeout(() => {
          suppressClickTimerRef.current = null;
          suppressClickRef.current = false;
        }, 50);
      }, SETTLE_MS);
    };

    const onPointerCancel = (e: PointerEvent) => {
      const p = pendingRef.current;
      if (p && e.pointerId === p.pointerId) {
        clearPending();
        detachPointerListeners();
        return;
      }
      if (activeRef.current && e.pointerId === activeRef.current.pointerId) {
        cleanupDragImmediate();
      }
    };

    const onSelectStart = (e: Event) => {
      if (pendingRef.current || activeRef.current) {
        e.preventDefault();
      }
    };

    let pointerListenersAttached = false;
    const attachPointerListeners = () => {
      if (pointerListenersAttached) return;
      pointerListenersAttached = true;
      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerUp);
      window.addEventListener('pointercancel', onPointerCancel);
      document.addEventListener('selectstart', onSelectStart);
    };
    const detachPointerListeners = () => {
      if (!pointerListenersAttached) return;
      pointerListenersAttached = false;
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerCancel);
      document.removeEventListener('selectstart', onSelectStart);
    };
    attachPointerListenersRef.current = attachPointerListeners;
    detachPointerListenersRef.current = detachPointerListeners;

    return () => {
      detachDragTouch();
      detachPointerListeners();
      attachDragTouchRef.current = () => {};
      detachDragTouchRef.current = () => {};
      attachPointerListenersRef.current = () => {};
      detachPointerListenersRef.current = () => {};
    };
  }, [clearPending, clearSuppressClickTimer, cleanupDragImmediate]);

  const beginDrag = useCallback(
    (taskId: string, pointerId: number, startY: number, vibrate: boolean) => {
      const list = tasksRef.current;
      const fromIndex = list.findIndex((t) => rowKey(t) === taskId);
      const orderKeys = list.map(rowKey);
      if (fromIndex === -1) return;

      const containerTop = containerRef.current?.getBoundingClientRect().top ?? 0;
      const snapshots: RowSnapshot[] = list.map((t) => {
        const key = rowKey(t);
        const rect = rowRefs.current.get(key)?.getBoundingClientRect();
        const top = rect?.top ?? 0;
        const height = rect?.height ?? 0;
        return { id: key, top, height, midpoint: top + height / 2 };
      });
      const draggedHeight = snapshots[fromIndex]?.height ?? 0;

      clearSuppressClickTimer();
      suppressClickRef.current = true;
      if (typeof window !== 'undefined') {
        window.getSelection?.()?.removeAllRanges?.();
      }
      if (vibrate && typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(15);
      }

      const nextActive: ActiveDrag = {
        taskId,
        pointerId,
        fromIndex,
        startY,
        targetIndex: fromIndex,
        offsetY: 0,
        draggedHeight,
        containerTop,
        snapshots,
        orderKeys,
      };
      activeRef.current = nextActive;
      attachPointerListenersRef.current();
      attachDragTouchRef.current();
      onDragActiveChangeRef.current?.(true);
      setDragState({
        taskId,
        fromIndex,
        targetIndex: fromIndex,
        offsetY: 0,
        settling: false,
        draggedHeight,
        indicatorTop: null,
        orderKeys,
      });
    },
    [clearSuppressClickTimer]
  );
  const handleRowPointerDown = useCallback(
    (taskId: string, e: React.PointerEvent<HTMLDivElement>) => {
      if (!enabledRef.current || tasksRef.current.length < 2 || settleTimerRef.current !== null) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if ((e.target as HTMLElement).closest('button, input, a')) return;

      clearPending();
      const pointerId = e.pointerId;
      const startX = e.clientX;
      const startY = e.clientY;
      const isDragHandle = Boolean((e.target as HTMLElement).closest('[data-drag-handle="true"]'));

      if (isDragHandle && e.pointerType === 'mouse') {
        e.preventDefault();
        beginDrag(taskId, pointerId, startY, false);
        return;
      }

      // Pressing a row always requires a long press so vertical drags can scroll/pull
      // and horizontal drags can swipe.
      const timerId = window.setTimeout(() => {
        const current = pendingRef.current;
        if (!current || current.taskId !== taskId || current.pointerId !== pointerId) return;
        pendingRef.current = null;
        beginDrag(taskId, pointerId, startY, true);
      }, LONG_PRESS_MS);

      pendingRef.current = { taskId, pointerId, startX, startY, timerId };
      attachPointerListenersRef.current();
    },
    [beginDrag, clearPending, enabledRef]
  );

  const handleRowClickCapture = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    if (suppressClickRef.current || activeRef.current) {
      e.preventDefault();
      e.stopPropagation();
    }
  }, []);

  const handleRowContextMenu = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    const pointerType = (e.nativeEvent as { pointerType?: string }).pointerType;
    if (
      pendingRef.current ||
      suppressClickRef.current ||
      activeRef.current ||
      (enabledRef.current && tasksRef.current.length >= 2 && pointerType === 'touch')
    ) {
      e.preventDefault();
    }
  }, [enabledRef]);

  const registerRow = useCallback((id: string, el: HTMLDivElement | null) => {
    if (el) rowRefs.current.set(id, el);
    else rowRefs.current.delete(id);
  }, []);

  const getRowCallbacks = (key: string) => {
    let entry = rowCallbacks.get(key);
    if (!entry) {
      entry = {
        attachRow: (el: HTMLDivElement | null) => registerRow(key, el),
        onRowPointerDown: (e: React.PointerEvent<HTMLDivElement>) => handleRowPointerDown(key, e),
      };
      rowCallbacks.set(key, entry);
    }
    return entry;
  };

  useEffect(() => {
    const activeKeys = new Set(displayTasks.map(rowKey));
    for (const k of rowCallbacks.keys()) {
      if (!activeKeys.has(k)) rowCallbacks.delete(k);
    }
  }, [displayTasks, rowCallbacks]);

  const canReorder = enabled && tasks.length >= 2;
  const isDragActive = dragState !== null;
  const insertAt = dragState
    ? dragState.targetIndex > dragState.fromIndex
      ? dragState.targetIndex - 1
      : dragState.targetIndex
    : -1;

  return (
    <div ref={containerRef} className={isDragActive ? 'relative select-none' : 'relative'}>
      {dragState?.indicatorTop != null && <DropIndicator top={dragState.indicatorTop} />}
      {/* These closures are the row's ref callback and pointer handler. */}
      {/* oxlint-disable-next-line react/refs */}
      {displayTasks.map((task, idx) => {
        const key = rowKey(task);
        const isDragging = dragState?.taskId === key;
        let shiftY = 0;
        if (dragState && !isDragging) {
          if (dragState.fromIndex < insertAt && idx > dragState.fromIndex && idx <= insertAt) {
            shiftY = -dragState.draggedHeight;
          } else if (
            insertAt < dragState.fromIndex &&
            idx >= insertAt &&
            idx < dragState.fromIndex
          ) {
            shiftY = dragState.draggedHeight;
          }
        }
        const { attachRow, onRowPointerDown } = getRowCallbacks(key);
        return renderRow(task, {
          reorderEnabled: canReorder,
          isDragging,
          isSettling: isDragging && dragState.settling,
          isDragActive,
          dragOffsetY: isDragging ? dragState.offsetY : 0,
          shiftY,
          attachRow,
          onRowPointerDown,
          onRowClickCapture: handleRowClickCapture,
          onRowContextMenu: handleRowContextMenu,
        });
      })}
    </div>
  );
}
