import {
  BellOff,
  Calendar,
  CloudSync,
  Download,
  Inbox,
  Keyboard,
  LayoutList,
  LogIn,
  RefreshCw,
  Search,
  Settings,
} from 'lucide-react';
import type { ActiveMainView } from '../calendar/calendarStorage';
import type { SyncStatusSnapshot } from '../../sync/autoSync';
import { DawnIcon } from '../ui/DawnIcon';

export type NavDestinationId = ActiveMainView | 'search';

/** Destinations shown in both the desktop sidebar and the phone menu. Search stays separate. */
export const MAIN_NAV_DESTINATIONS = [
  { id: 'calendar', label: 'Calendar', shortcut: '1', Icon: Calendar },
  { id: 'soon', label: 'Soon', shortcut: '2', Icon: Inbox },
  { id: 'someday', label: 'Someday', shortcut: '3', Icon: DawnIcon },
  { id: 'recurring', label: 'Recurring', shortcut: '4', Icon: RefreshCw },
  { id: 'custom', label: 'Custom', shortcut: '5', Icon: LayoutList },
] as const;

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

/**
 * Shared Tempo app icon badge matching the PWA/favicon artwork.
 */
export function TempoBrandIcon({
  size = 32,
  className = 'w-8 h-8 rounded-[7px]',
}: {
  size?: number;
  className?: string;
}) {
  return (
    <img
      src="/tempo-icon.svg"
      alt=""
      aria-hidden="true"
      width={size}
      height={size}
      draggable={false}
      className={`shadow-xs ring-1 ring-black/5 dark:ring-white/15 shrink-0 ${className}`}
    />
  );
}

export interface NavShellProps {
  activeNav: NavDestinationId;
  syncPhase: SyncStatusSnapshot['phase'];
  syncNeedsAuth?: boolean;
  isSignedIn?: boolean;
  snoozedCount?: number;
  onSelectCustom?: () => void;
  onSelectCalendar: () => void;
  onSelectSoon: () => void;
  onSelectSomeday: () => void;
  onSelectRecurring: () => void;
  onSelectSearch: () => void;
  onSignIn?: () => void;
  onUnsnoozeAll?: () => void;
  onSyncNow?: () => void;
  onUpdateApp: () => void;
  onOpenSettings: () => void;
}

function getNavSyncState(
  syncPhase: SyncStatusSnapshot['phase'],
  syncNeedsAuth: boolean,
  isSignedIn: boolean,
  hasSyncNow: boolean
) {
  const syncAttention = getSyncAttention(syncPhase, syncNeedsAuth);
  const showSyncNow = isSignedIn && hasSyncNow;
  const isSyncing = syncAttention === 'syncing';
  const showSyncNowDot = showSyncNow && isSyncing;
  const settingsSyncAttention = showSyncNowDot ? null : syncAttention;
  return { syncAttention, showSyncNow, isSyncing, showSyncNowDot, settingsSyncAttention };
}

function getDestinationHandlers(
  props: Pick<
    NavShellProps,
    'onSelectCustom' | 'onSelectCalendar' | 'onSelectSoon' | 'onSelectSomeday' | 'onSelectRecurring'
  >
): Record<ActiveMainView, () => void> {
  return {
    custom: () => props.onSelectCustom?.(),
    calendar: props.onSelectCalendar,
    soon: props.onSelectSoon,
    someday: props.onSelectSomeday,
    recurring: props.onSelectRecurring,
  };
}

interface SharedNavItemsProps extends NavShellProps {
  variant: 'rail' | 'sidebar' | 'drawer';
  onOpenShortcuts?: () => void;
  wrapAction?: (fn: () => void) => () => void;
  unsnoozeTestId: string;
}

function getVariantStyles(variant: SharedNavItemsProps['variant']) {
  const showLabels = variant !== 'rail';
  const showShortcuts = variant === 'sidebar';
  const iconClass = variant === 'drawer' ? 'w-[22px] h-[22px]' : 'w-5 h-5';
  const navBtn = (active: boolean) => {
    const sizing =
      variant === 'drawer'
        ? 'px-3 gap-2.5 h-12 text-[18px]'
        : variant === 'sidebar'
          ? 'relative justify-start px-2.5 gap-2.5 h-11 text-[16px]'
          : 'relative justify-center px-0 h-11 text-[16px]';
    const state = active
      ? 'bg-accent-soft text-accent dark:text-blue-300 font-semibold'
      : 'text-ink hover:bg-hover font-medium';
    return `w-full flex items-center ${sizing} rounded-xl transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent cursor-pointer ${state}`;
  };
  const keycapClass = (active: boolean) =>
    `kbd-key ${active ? 'kbd-key-active ' : ''}min-w-[26px] h-[25px] px-2 text-[13px]`;
  return { showLabels, showShortcuts, iconClass, navBtn, keycapClass };
}

export function SharedMainNavItems(props: SharedNavItemsProps) {
  const { variant, activeNav, onSelectSearch, wrapAction } = props;
  const { showLabels, showShortcuts, iconClass, navBtn, keycapClass } = getVariantStyles(variant);
  const destinationHandlers = getDestinationHandlers(props);
  const run = (fn: () => void) => (wrapAction ? wrapAction(fn) : fn);

  return (
    <>
      {MAIN_NAV_DESTINATIONS.map(({ id, label, shortcut, Icon }) => {
        const active = activeNav === id;
        return (
          <button
            key={id}
            type="button"
            onClick={run(destinationHandlers[id])}
            aria-label={showLabels ? undefined : label}
            aria-current={active ? 'page' : undefined}
            aria-keyshortcuts={variant === 'drawer' ? undefined : shortcut}
            title={showLabels ? undefined : `${label} (${shortcut})`}
            className={navBtn(active)}
          >
            <Icon className={`${iconClass} shrink-0`} strokeWidth={2} />
            {showLabels && (
              <>
                <span className="flex-1 text-left truncate">{label}</span>
                {showShortcuts && (
                  <kbd aria-hidden="true" className={keycapClass(active)}>
                    {shortcut}
                  </kbd>
                )}
              </>
            )}
          </button>
        );
      })}

      <div className="my-2 mx-1 h-px bg-line/60" role="separator" />

      <button
        type="button"
        onClick={run(onSelectSearch)}
        aria-label={showLabels ? undefined : 'Search'}
        aria-current={activeNav === 'search' ? 'page' : undefined}
        aria-keyshortcuts={variant === 'drawer' ? undefined : '/'}
        title={showLabels ? undefined : 'Search (/)'}
        className={navBtn(activeNav === 'search')}
      >
        <Search className={`${iconClass} shrink-0`} strokeWidth={2} />
        {showLabels && (
          <>
            <span className="flex-1 text-left truncate">Search</span>
            {showShortcuts && (
              <kbd aria-hidden="true" className={keycapClass(activeNav === 'search')}>
                /
              </kbd>
            )}
          </>
        )}
      </button>
    </>
  );
}

export function SharedFooterUtilityItems(props: SharedNavItemsProps) {
  const {
    variant,
    syncPhase,
    syncNeedsAuth = false,
    isSignedIn = true,
    snoozedCount = 0,
    onSignIn,
    onOpenShortcuts,
    onUnsnoozeAll,
    onSyncNow,
    onUpdateApp,
    onOpenSettings,
    wrapAction,
    unsnoozeTestId,
  } = props;
  const { showLabels, showShortcuts, iconClass, navBtn, keycapClass } = getVariantStyles(variant);
  const { showSyncNow, isSyncing, showSyncNowDot, settingsSyncAttention } = getNavSyncState(
    syncPhase,
    syncNeedsAuth,
    isSignedIn,
    Boolean(onSyncNow)
  );
  const run = (fn: () => void) => (wrapAction ? wrapAction(fn) : fn);

  return (
    <>
      {!isSignedIn && onSignIn && (
        <button
          type="button"
          onClick={run(onSignIn)}
          aria-label={showLabels ? undefined : 'Sign in'}
          title={showLabels ? undefined : 'Sign in'}
          className={navBtn(false)}
        >
          <LogIn className={`${iconClass} shrink-0 text-secondary`} strokeWidth={1.9} />
          {showLabels && <span className="flex-1 text-left truncate text-secondary">Sign in</span>}
        </button>
      )}

      {onOpenShortcuts && (
        <button
          type="button"
          onClick={run(onOpenShortcuts)}
          aria-label={showLabels ? undefined : 'Shortcuts'}
          aria-keyshortcuts="?"
          title={showLabels ? undefined : 'Keyboard shortcuts (?)'}
          className={navBtn(false)}
        >
          <Keyboard className={`${iconClass} shrink-0 text-secondary`} strokeWidth={1.9} />
          {showLabels && (
            <>
              <span className="flex-1 text-left truncate text-secondary">Shortcuts</span>
              {showShortcuts && (
                <kbd aria-hidden="true" className={keycapClass(false)}>
                  ?
                </kbd>
              )}
            </>
          )}
        </button>
      )}

      {snoozedCount > 0 && onUnsnoozeAll && (
        <button
          type="button"
          data-testid={unsnoozeTestId}
          onClick={run(onUnsnoozeAll)}
          aria-label={showLabels ? undefined : `Unsnooze all (${snoozedCount})`}
          title={showLabels ? undefined : `Unsnooze all (${snoozedCount})`}
          className={navBtn(false)}
        >
          <span className="relative shrink-0">
            <BellOff className={`${iconClass} text-indigo-500`} strokeWidth={1.9} />
            {!showLabels && (
              <span
                aria-hidden="true"
                className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full ring-2 ring-sidebar bg-indigo-500"
              />
            )}
          </span>
          {showLabels && (
            <span className="flex-1 text-left truncate text-ink">
              Unsnooze all ({snoozedCount})
            </span>
          )}
        </button>
      )}

      {showSyncNow && onSyncNow && (
        <button
          type="button"
          disabled={isSyncing}
          aria-busy={isSyncing || undefined}
          onClick={run(onSyncNow)}
          aria-label={showLabels ? undefined : 'Sync Now'}
          title={showLabels ? undefined : isSyncing ? 'Syncing…' : 'Sync Now'}
          className={`${navBtn(false)} disabled:cursor-default disabled:hover:bg-transparent`}
        >
          <span className="relative shrink-0">
            <CloudSync className={`${iconClass} text-secondary`} strokeWidth={1.9} />
            {showSyncNowDot && (
              <span
                data-testid="sync-now-dot"
                aria-hidden="true"
                className={`absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full ring-2 ring-sidebar ${syncAttentionDotClass(
                  'syncing'
                )}`}
              />
            )}
          </span>
          {showLabels && <span className="flex-1 text-left truncate text-secondary">Sync Now</span>}
        </button>
      )}

      <button
        type="button"
        onClick={run(onUpdateApp)}
        aria-label={showLabels ? undefined : 'Update App'}
        title={showLabels ? undefined : 'Update App'}
        className={navBtn(false)}
      >
        <Download className={`${iconClass} shrink-0 text-secondary`} strokeWidth={1.9} />
        {showLabels && <span className="flex-1 text-left truncate text-secondary">Update App</span>}
      </button>

      <button
        type="button"
        onClick={run(onOpenSettings)}
        aria-label={showLabels ? undefined : 'Settings'}
        title={showLabels ? undefined : 'Settings'}
        className={navBtn(false)}
      >
        <span className="relative shrink-0">
          <Settings className={`${iconClass} text-secondary`} strokeWidth={1.9} />
          {settingsSyncAttention && (
            <span
              data-testid="settings-sync-dot"
              aria-hidden="true"
              className={`absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full ring-2 ring-sidebar ${syncAttentionDotClass(
                settingsSyncAttention
              )}`}
            />
          )}
        </span>
        {showLabels && <span className="flex-1 text-left truncate text-secondary">Settings</span>}
      </button>
    </>
  );
}
