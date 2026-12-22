import { formatDate } from '../../domain/dateUtils';
import {
  readLocalStorage,
  writeLocalStorage,
  type ReadableStorage,
  type WritableStorage,
} from '../../domain/storage';

export const CALENDAR_EXPANDED_STORAGE_KEY = 'tempo_calendar_expanded';

export function readStoredCalendarExpanded(storage?: ReadableStorage): boolean {
  const raw = readLocalStorage(CALENDAR_EXPANDED_STORAGE_KEY, storage);
  if (raw === 'month' || raw === 'true' || raw === '1') return true;
  if (raw === 'week' || raw === 'false' || raw === '0') return false;
  return false;
}

export function saveStoredCalendarExpanded(expanded: boolean, storage?: WritableStorage): void {
  writeLocalStorage(CALENDAR_EXPANDED_STORAGE_KEY, expanded ? 'month' : 'week', storage);
}

export type ActiveMainView = 'custom' | 'calendar' | 'soon' | 'someday' | 'recurring';

export const ACTIVE_VIEW_STORAGE_KEY = 'tempo_active_view';
export const ACTIVE_VIEW_TASKS_MIGRATED_KEY = 'tempo_active_view_tasks_v1';

export function readStoredActiveView(
  storage?: ReadableStorage & Partial<WritableStorage>
): ActiveMainView {
  const raw = readLocalStorage(ACTIVE_VIEW_STORAGE_KEY, storage);
  if (raw === 'recurring') return 'recurring';
  if (raw === 'soon') return 'soon';
  if (raw === 'someday') return 'someday';
  if (raw === 'custom' || raw === 'tasks') return 'custom';
  if (raw === 'calendar') {
    const migrated = readLocalStorage(ACTIVE_VIEW_TASKS_MIGRATED_KEY, storage) === '1';
    if (!migrated) {
      const writable =
        storage && typeof storage.setItem === 'function'
          ? (storage as WritableStorage)
          : undefined;
      if (!storage || writable) {
        writeLocalStorage(ACTIVE_VIEW_TASKS_MIGRATED_KEY, '1', writable);
        writeLocalStorage(ACTIVE_VIEW_STORAGE_KEY, 'custom', writable);
      }
      return 'custom';
    }
    return 'calendar';
  }
  return 'custom';
}

export function saveStoredActiveView(view: ActiveMainView, storage?: WritableStorage): void {
  writeLocalStorage(ACTIVE_VIEW_TASKS_MIGRATED_KEY, '1', storage);
  writeLocalStorage(ACTIVE_VIEW_STORAGE_KEY, view, storage);
}

export const CALENDAR_SELECTED_DATE_STORAGE_KEY = 'tempo_calendar_selected_date';
export const CALENDAR_SELECTED_TODAY_SENTINEL = 'today';

function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  if (y < 100) return false;
  const dt = new Date(y, m - 1, d);
  return !Number.isNaN(dt.getTime()) && formatDate(dt) === value;
}

export function readStoredCalendarSelectedDate(
  todayKey: string,
  storage?: ReadableStorage
): string {
  const raw = readLocalStorage(CALENDAR_SELECTED_DATE_STORAGE_KEY, storage);
  if (!raw || raw === CALENDAR_SELECTED_TODAY_SENTINEL) return todayKey;
  if (isValidIsoDate(raw)) return raw;
  return todayKey;
}

export function saveStoredCalendarSelectedDate(
  selectedDateStr: string | null | undefined,
  todayKey: string,
  storage?: WritableStorage
): void {
  const value =
    !selectedDateStr || selectedDateStr === todayKey || !isValidIsoDate(selectedDateStr)
      ? CALENDAR_SELECTED_TODAY_SENTINEL
      : selectedDateStr;
  writeLocalStorage(CALENDAR_SELECTED_DATE_STORAGE_KEY, value, storage);
}

export const CALENDAR_COMPLETED_COLLAPSED_STORAGE_KEY = 'tempo_calendar_completed_collapsed';

export function readStoredCalendarCompletedCollapsed(storage?: ReadableStorage): boolean {
  const raw = readLocalStorage(CALENDAR_COMPLETED_COLLAPSED_STORAGE_KEY, storage);
  if (raw === 'true' || raw === '1') return true;
  if (raw === 'false' || raw === '0') return false;
  return false;
}

export function saveStoredCalendarCompletedCollapsed(
  collapsed: boolean,
  storage?: WritableStorage
): void {
  writeLocalStorage(
    CALENDAR_COMPLETED_COLLAPSED_STORAGE_KEY,
    collapsed ? 'true' : 'false',
    storage
  );
}

export const CALENDAR_COLLAPSED_SECTIONS_STORAGE_KEY = 'tempo_calendar_collapsed_sections';

export type PersistedCalendarSectionKey =
  | 'cal-overdue'
  | 'cal-day'
  | 'cal-undated-periodic'
  | 'cal-undated-onetime';

const PERSISTED_CALENDAR_SECTION_KEYS: readonly PersistedCalendarSectionKey[] = [
  'cal-overdue',
  'cal-day',
  'cal-undated-periodic',
  'cal-undated-onetime',
];

export function readStoredCalendarCollapsedSections(
  storage?: ReadableStorage
): Partial<Record<PersistedCalendarSectionKey, boolean>> {
  const raw = readLocalStorage(CALENDAR_COLLAPSED_SECTIONS_STORAGE_KEY, storage);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return {};
    const record = parsed as Record<string, unknown>;
    const result: Partial<Record<PersistedCalendarSectionKey, boolean>> = {};
    for (const key of PERSISTED_CALENDAR_SECTION_KEYS) {
      if (record[key] === true) {
        result[key] = true;
      }
    }
    return result;
  } catch {
    return {};
  }
}

export function saveStoredCalendarCollapsedSections(
  collapsed: Record<string, boolean>,
  storage?: WritableStorage
): void {
  const payload: Partial<Record<PersistedCalendarSectionKey, boolean>> = {};
  for (const key of PERSISTED_CALENDAR_SECTION_KEYS) {
    if (collapsed[key]) {
      payload[key] = true;
    }
  }
  writeLocalStorage(CALENDAR_COLLAPSED_SECTIONS_STORAGE_KEY, JSON.stringify(payload), storage);
}
