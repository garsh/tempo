import type { ActiveMainView } from '../calendar/calendarStorage';
import type { SyncStatusSnapshot } from '../../sync/autoSync';

export type NavDestinationId = ActiveMainView | 'search';

export type NavSyncAttention = 'error' | 'syncing' | 'auth' | null;

export function getSyncAttention(
  syncPhase: SyncStatusSnapshot['phase'],
  syncNeedsAuth = false
): NavSyncAttention {
  if (syncPhase === 'error') return 'error';
  if (syncPhase === 'syncing') return 'syncing';
  if (syncNeedsAuth) return 'auth';
  return null;
}

export function syncAttentionDotClass(attention: Exclude<NavSyncAttention, null>): string {
  if (attention === 'error') return 'bg-overdue';
  if (attention === 'syncing') return 'bg-accent animate-pulse';
  return 'bg-icon-amber';
}
