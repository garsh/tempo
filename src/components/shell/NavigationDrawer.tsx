import { useRef, type RefObject } from 'react';
import {
  CalendarCheck,
  Download,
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
  if (attention === 'error') return 'bg-tt-overdue';
  if (attention === 'syncing') return 'bg-tt-blue animate-pulse';
  return 'bg-tt-icon-amber';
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
      className="relative shrink-0 w-9 h-9 sm:w-10 sm:h-10 compact-landscape:w-8 compact-landscape:h-8 flex items-center justify-center rounded-lg text-tt-text hover:bg-tt-sidebar transition-colors cursor-pointer"
    >
      <Menu className="w-5 h-5" strokeWidth={2} />
      {syncAttention && (
        <span
          data-testid="nav-sync-dot"
          aria-hidden="true"
          className={`absolute top-1.5 right-1.5 w-2 h-2 rounded-full ring-2 ring-tt-bg ${syncAttentionDotClass(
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
  onClose: () => void;
  onSelectTasks: () => void;
  onSelectRecurring: () => void;
  onSelectSearch: () => void;
  onSignIn?: () => void;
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
  onClose,
  onSelectTasks,
  onSelectRecurring,
  onSelectSearch,
  onSignIn,
  onUpdateApp,
  onOpenSettings,
}: NavigationDrawerProps) {
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const syncAttention = getSyncAttention(syncPhase, syncNeedsAuth);

  const navBtn = (active: boolean) =>
    `w-full flex items-center px-3.5 gap-3 h-12 rounded-xl text-[18px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-tt-blue cursor-pointer ${
      active
        ? 'bg-tt-blue-soft text-tt-blue dark:text-blue-300 font-semibold'
        : 'text-tt-text hover:bg-tt-hover font-medium'
    }`;

  const destinations: ReadonlyArray<{
    id: Exclude<DesktopNavItem, 'search'>;
    label: string;
    Icon: typeof CalendarCheck;
    onSelect: () => void;
  }> = [
    { id: 'tasks', label: 'Tasks', Icon: CalendarCheck, onSelect: onSelectTasks },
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
      className="tt-nav-drawer m-0 mr-auto h-dvh max-h-none w-[min(296px,84vw)] p-0 bg-tt-sidebar text-tt-text border-r border-tt-border shadow-2xl overflow-hidden"
    >
      <div className="h-full flex flex-col select-none">
        <div className="h-14 shrink-0 px-4 flex items-center justify-between gap-2 border-b border-tt-border/60">
          <div className="flex items-center gap-2.5 min-w-0">
            <TempoBrandIcon size={36} className="w-9 h-9 rounded-lg" />
            <span className="text-[22px] font-bold tracking-tight text-tt-text truncate">
              Tempo
            </span>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            aria-label="Close menu"
            className="w-9 h-9 flex items-center justify-center rounded-lg text-tt-secondary hover:text-tt-text hover:bg-tt-hover transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-tt-blue cursor-pointer"
          >
            <X className="w-5 h-5" strokeWidth={2} />
          </button>
        </div>

        <nav aria-label="Main navigation" className="flex-1 overflow-y-auto py-2 px-2.5 space-y-0.5">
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

          <div className="my-2 mx-1 h-px bg-tt-border/60" role="separator" />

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
          className="mt-auto border-t border-tt-border/60 py-2 px-2.5 space-y-0.5"
          style={{ paddingBottom: 'max(0.5rem, env(safe-area-inset-bottom))' }}
        >
          {!isSignedIn && onSignIn && (
            <button
              type="button"
              onClick={handleAction(onSignIn)}
              className={navBtn(false)}
            >
              <LogIn className="w-[22px] h-[22px] shrink-0 text-tt-secondary" strokeWidth={1.9} />
              <span className="flex-1 text-left truncate text-tt-secondary">Sign in</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleAction(onUpdateApp)}
            className={navBtn(false)}
          >
            <Download className="w-[22px] h-[22px] shrink-0 text-tt-secondary" strokeWidth={1.9} />
            <span className="flex-1 text-left truncate text-tt-secondary">Update App</span>
          </button>

          <button
            type="button"
            onClick={handleAction(onOpenSettings)}
            className={navBtn(false)}
          >
            <span className="relative shrink-0">
              <Settings className="w-[22px] h-[22px] text-tt-secondary" strokeWidth={1.9} />
              {syncAttention && (
                <span
                  aria-hidden="true"
                  className={`absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full ring-2 ring-tt-sidebar ${syncAttentionDotClass(
                    syncAttention
                  )}`}
                />
              )}
            </span>
            <span className="flex-1 text-left truncate text-tt-secondary">Settings</span>
          </button>
        </div>
      </div>
    </ModalDialog>
  );
}
