import { useCallback, useEffect, useRef, useState } from 'react';
import type { ActiveMainView } from '../components/calendar/calendarStorage';
import { findTaskElementById, scrollTaskElementIntoView } from '../domain/scrollTaskIntoView';
import type { Task } from '../types/task';

interface UseScrollNewTaskIntoViewParams {
  allTasks: Task[];
  activeView: ActiveMainView;
  showDated: boolean;
  showRecurring: boolean;
  showUndated: boolean;
  isSearchOpen: boolean;
  calSelectedDate: string | null;
  collapsedGroups: Record<string, boolean>;
}

/**
 * Scroll a newly created task row into view once Dexie's live query delivers it
 * and the active view finishes rendering it.
 */
export function useScrollNewTaskIntoView({
  allTasks,
  activeView,
  showDated,
  showRecurring,
  showUndated,
  isSearchOpen,
  calSelectedDate,
  collapsedGroups,
}: UseScrollNewTaskIntoViewParams) {
  const pendingScrollTaskIdRef = useRef<string | null>(null);
  const [scrollAttempt, setScrollAttempt] = useState(0);

  const handleAfterCreateTask = useCallback((saved: Task) => {
    pendingScrollTaskIdRef.current = saved.id;
    setScrollAttempt((attempt) => attempt + 1);
  }, []);

  useEffect(() => {
    const pendingScrollTaskId = pendingScrollTaskIdRef.current;
    if (!pendingScrollTaskId) return;
    if (!allTasks.some((t) => t.id === pendingScrollTaskId)) return;
    pendingScrollTaskIdRef.current = null;
    const taskEl = findTaskElementById(pendingScrollTaskId);
    if (taskEl) {
      scrollTaskElementIntoView(taskEl);
    }
  }, [
    scrollAttempt,
    allTasks,
    activeView,
    showDated,
    showRecurring,
    showUndated,
    isSearchOpen,
    calSelectedDate,
    collapsedGroups,
  ]);

  return { handleAfterCreateTask };
}
