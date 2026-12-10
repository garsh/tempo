import { useRef, type RefObject } from 'react';
import {
  BellOff,
  Calendar,
  Cloud,
  CloudSync,
  Download,
  ListChecks,
  LogIn,
  Menu,
  RefreshCw,
  Search,
  Settings,
  X,
} from 'lucide-react';
import type { SyncStatusSnapshot } from '../../sync/autoSync';
import { ModalDialog } from '../ui/ModalDialog';
import type { DesktopNavItem } from './DesktopSidebar';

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

interface NavMenuButtonProps {
  buttonRef?: RefObject<HTMLButtonElement | null>;
  onClick: () => void;
  expanded: boolean;
  syncAttention?: NavSyncAttention;
}

/**
 * Upper-left hamburger trigger button for opening the non-desktop NavigationDrawer.
 */
export function NavMenuButton({
  buttonRef,
  onClick,
  expanded,
  syncAttention = null,
}: NavMenuButtonProps) {
  return (
    <button
      ref={buttonRef}
      type="button"
      onClick={onClick}
      aria-label="Open menu"
      title="Menu"
      aria-haspopup="dialog"
      aria-expanded={expanded}
      className="relative shrink-0 w-9 h-9 sm:w-10 sm:h-10 compact-landscape:w-8 compact-landscape:h-8 flex items-center justify-center rounded-lg text-ink hover:bg-sidebar transition-colors cursor-pointer"
    >
      <Menu className="w-5 h-5" strokeWidth={2} />
      {syncAttention && (
        <span
          data-testid="nav-sync-dot"
          aria-hidden="true"
          className={`absolute top-1.5 right-1.5 w-2 h-2 rounded-full ring-2 ring-canvas ${syncAttentionDotClass(
            syncAttention
          )}`}
        />
      )}
    </button>
  );
}

interface NavigationDrawerProps {
  open: boolean;
  activeNav: DesktopNavItem;
  syncPhase: SyncStatusSnapshot['phase'];
  syncNeedsAuth?: boolean;
  isSignedIn?: boolean;
  snoozedCount?: number;
  onClose: () => void;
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

/**
 * Non-desktop slide-over navigation drawer mirroring DesktopSidebar 1:1.
 */
export function NavigationDrawer({
  open,
  activeNav,
  syncPhase,
  syncNeedsAuth = false,
  isSignedIn = true,
  snoozedCount = 0,
  onClose,
  onSelectCalendar,
  onSelectSoon,
  onSelectSomeday,
  onSelectRecurring,
  onSelectSearch,
  onSignIn,
  onUnsnoozeAll,
  onSyncNow,
  onUpdateApp,
  onOpenSettings,
}: NavigationDrawerProps) {
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const syncAttention = getSyncAttention(syncPhase, syncNeedsAuth);
  const showSyncNow = isSignedIn && Boolean(onSyncNow);
  const isSyncing = syncAttention === 'syncing';
  const showSyncNowDot = showSyncNow && isSyncing;
  const settingsSyncAttention = showSyncNowDot ? null : syncAttention;

  const navBtn = (active: boolean) =>
    `w-full flex items-center px-3 gap-2.5 h-12 rounded-xl text-[18px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent cursor-pointer ${
      active
        ? 'bg-accent-soft text-accent dark:text-blue-300 font-semibold'
        : 'text-ink hover:bg-hover font-medium'
    }`;

  const destinations: ReadonlyArray<{
    id: Exclude<DesktopNavItem, 'search'>;
    label: string;
    Icon: typeof Calendar;
    onSelect: () => void;
  }> = [
    { id: 'calendar', label: 'Calendar', Icon: Calendar, onSelect: onSelectCalendar },
    { id: 'soon', label: 'Soon', Icon: ListChecks, onSelect: onSelectSoon },
    { id: 'someday', label: 'Someday', Icon: Cloud, onSelect: onSelectSomeday },
    { id: 'recurring', label: 'Recurring', Icon: RefreshCw, onSelect: onSelectRecurring },
  ];

  const handleAction = (fn: () => void) => () => {
    onClose();
    fn();
  };

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      ariaLabel="Navigation menu"
      testId="navigation-drawer"
      initialFocusRef={closeBtnRef}
      className="nav-drawer m-0 mr-auto h-dvh max-h-none w-[min(228px,72vw)] p-0 bg-sidebar text-ink border-r border-line shadow-2xl overflow-hidden"
    >
      <div className="h-full flex flex-col select-none">
        <div className="h-14 shrink-0 px-3.5 flex items-center justify-between gap-2 border-b border-line/60">
          <div className="flex items-center gap-2.5 min-w-0">
            <TempoBrandIcon size={36} className="w-9 h-9 rounded-lg" />
            <span className="text-[22px] font-bold tracking-tight text-ink truncate">
              Tempo
            </span>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            aria-label="Close menu"
            className="w-9 h-9 flex items-center justify-center rounded-lg text-secondary hover:text-ink hover:bg-hover transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent cursor-pointer"
          >
            <X className="w-5 h-5" strokeWidth={2} />
          </button>
        </div>

        <nav aria-label="Main navigation" className="flex-1 overflow-y-auto py-2 px-2 space-y-0.5">
          {destinations.map(({ id, label, Icon, onSelect }) => (
            <button
              key={id}
              type="button"
              onClick={handleAction(onSelect)}
              aria-current={activeNav === id ? 'page' : undefined}
              className={navBtn(activeNav === id)}
            >
              <Icon className="w-[22px] h-[22px] shrink-0" strokeWidth={2} />
              <span className="flex-1 text-left truncate">{label}</span>
            </button>
          ))}

          <div className="my-2 mx-1 h-px bg-line/60" role="separator" />

          <button
            type="button"
            onClick={handleAction(onSelectSearch)}
            aria-current={activeNav === 'search' ? 'page' : undefined}
            className={navBtn(activeNav === 'search')}
          >
            <Search className="w-[22px] h-[22px] shrink-0" strokeWidth={2} />
            <span className="flex-1 text-left truncate">Search</span>
          </button>
        </nav>

        <div
          className="mt-auto border-t border-line/60 py-2 px-2 space-y-0.5"
          style={{ paddingBottom: 'max(0.5rem, env(safe-area-inset-bottom))' }}
        >
          {!isSignedIn && onSignIn && (
            <button
              type="button"
              onClick={handleAction(onSignIn)}
              className={navBtn(false)}
            >
              <LogIn className="w-[22px] h-[22px] shrink-0 text-secondary" strokeWidth={1.9} />
              <span className="flex-1 text-left truncate text-secondary">Sign in</span>
            </button>
          )}

          {snoozedCount > 0 && onUnsnoozeAll && (
            <button
              type="button"
              data-testid="drawer-unsnooze-all"
              onClick={handleAction(onUnsnoozeAll)}
              className={navBtn(false)}
            >
              <BellOff className="w-[22px] h-[22px] shrink-0 text-indigo-500" strokeWidth={1.9} />
              <span className="flex-1 text-left truncate text-ink">
                Unsnooze all ({snoozedCount})
              </span>
            </button>
          )}

          {isSignedIn && onSyncNow && (
            <button
              type="button"
              disabled={isSyncing}
              aria-busy={isSyncing || undefined}
              onClick={handleAction(onSyncNow)}
              className={`${navBtn(false)} disabled:cursor-default disabled:hover:bg-transparent`}
            >
              <span className="relative shrink-0">
                <CloudSync className="w-[22px] h-[22px] text-secondary" strokeWidth={1.9} />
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
              <span className="flex-1 text-left truncate text-secondary">Sync Now</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleAction(onUpdateApp)}
            className={navBtn(false)}
          >
            <Download className="w-[22px] h-[22px] shrink-0 text-secondary" strokeWidth={1.9} />
            <span className="flex-1 text-left truncate text-secondary">Update App</span>
          </button>

          <button
            type="button"
            onClick={handleAction(onOpenSettings)}
            className={navBtn(false)}
          >
            <span className="relative shrink-0">
              <Settings className="w-[22px] h-[22px] text-secondary" strokeWidth={1.9} />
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
            <span className="flex-1 text-left truncate text-secondary">Settings</span>
          </button>
        </div>
      </div>
    </ModalDialog>
  );
}
