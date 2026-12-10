import {
  BellOff,
  Calendar,
  Cloud,
  CloudSync,
  Download,
  Keyboard,
  ListChecks,
  LogIn,
  Plus,
  RefreshCw,
  Search,
  Settings,
} from 'lucide-react';
import type { SyncStatusSnapshot } from '../../sync/autoSync';
import { getSyncAttention, syncAttentionDotClass, TempoBrandIcon } from './NavigationDrawer';

export type DesktopNavItem = 'calendar' | 'soon' | 'someday' | 'recurring' | 'search';

interface DesktopSidebarProps {
  wide: boolean;
  activeNav: DesktopNavItem;
  syncPhase: SyncStatusSnapshot['phase'];
  syncNeedsAuth?: boolean;
  isSignedIn?: boolean;
  snoozedCount?: number;
  onSelectCalendar: () => void;
  onSelectSoon: () => void;
  onSelectSomeday: () => void;
  onSelectRecurring: () => void;
  onSelectSearch: () => void;
  onNewTask: () => void;
  onSignIn?: () => void;
  onOpenShortcuts: () => void;
  onUnsnoozeAll?: () => void;
  onSyncNow?: () => void;
  onUpdateApp: () => void;
  onOpenSettings: () => void;
}

/**
 * Persistent left navigation rail/sidebar for desktop viewports (>= 1024px & tall).
 * Collapses to an icon rail on 1024–1279px and expands with labels + shortcut hints at 1280px+.
 */
export function DesktopSidebar({
  wide,
  activeNav,
  syncPhase,
  syncNeedsAuth = false,
  isSignedIn = true,
  snoozedCount = 0,
  onSelectCalendar,
  onSelectSoon,
  onSelectSomeday,
  onSelectRecurring,
  onSelectSearch,
  onNewTask,
  onSignIn,
  onOpenShortcuts,
  onUnsnoozeAll,
  onSyncNow,
  onUpdateApp,
  onOpenSettings,
}: DesktopSidebarProps) {
  const syncAttention = getSyncAttention(syncPhase, syncNeedsAuth);
  const showSyncNow = isSignedIn && Boolean(onSyncNow);
  const isSyncing = syncAttention === 'syncing';
  const showSyncNowDot = showSyncNow && isSyncing;
  const settingsSyncAttention = showSyncNowDot ? null : syncAttention;
  const navBtn = (active: boolean) =>
    `relative w-full flex items-center ${
      wide ? 'justify-start px-2.5 gap-2.5 h-11' : 'justify-center px-0 h-11'
    } rounded-xl text-[16px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent cursor-pointer ${
      active
        ? 'bg-accent-soft text-accent dark:text-blue-300 font-semibold'
        : 'text-ink hover:bg-hover font-medium'
    }`;
  const keycapClass = (active: boolean) =>
    `kbd-key ${active ? 'kbd-key-active ' : ''}min-w-[26px] h-[25px] px-2 text-[13px]`;

  return (
    <aside
      data-testid="desktop-sidebar"
      aria-label="Sidebar"
      className={`shrink-0 h-full bg-sidebar border-r border-line flex flex-col select-none ${
        wide ? 'w-[192px] 2xl:w-[200px]' : 'w-16'
      }`}
    >
      {/* Brand header */}
      <div
        className={`h-14 shrink-0 flex items-center border-b border-line/60 ${
          wide ? 'px-3 gap-2.5' : 'justify-center'
        }`}
      >
        <TempoBrandIcon size={32} className="w-8 h-8 rounded-[7px]" />
        {wide && (
          <span className="text-[20px] font-bold tracking-tight text-ink truncate">
            Tempo
          </span>
        )}
      </div>

      {/* Primary CTA */}
      <div className={`px-2 pt-3 pb-2${wide ? '' : ' flex justify-center'}`}>
        <button
          type="button"
          onClick={onNewTask}
          aria-label="New task"
          aria-keyshortcuts="n"
          title="New task (N)"
          className={`flex items-center justify-center rounded-xl bg-accent hover:bg-accent-hover active:scale-[0.98] text-white font-semibold shadow-sm shadow-accent/25 transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-sidebar cursor-pointer ${
            wide ? 'w-full h-11 px-3 gap-2 text-[16px]' : 'w-10 h-10'
          }`}
        >
          <Plus className="w-[18px] h-[18px] shrink-0" strokeWidth={2.4} />
          {wide && (
            <>
              <span className="flex-1 text-left">New Task</span>
              <kbd aria-hidden="true" className="kbd-key kbd-key-accent min-w-[26px] h-[25px] px-2 text-[13px]">
                N
              </kbd>
            </>
          )}
        </button>
      </div>

      {/* Main Navigation */}
      <nav
        aria-label="Main navigation"
        className="flex-1 overflow-y-auto py-1 space-y-0.5 px-2"
      >
        <button
          type="button"
          onClick={onSelectCalendar}
          aria-label={wide ? undefined : 'Calendar'}
          aria-current={activeNav === 'calendar' ? 'page' : undefined}
          aria-keyshortcuts="1"
          title={wide ? undefined : 'Calendar (1)'}
          className={navBtn(activeNav === 'calendar')}
        >
          <Calendar className="w-5 h-5 shrink-0" strokeWidth={2} />
          {wide && (
            <>
              <span className="flex-1 text-left truncate">Calendar</span>
              <kbd aria-hidden="true" className={keycapClass(activeNav === 'calendar')}>
                1
              </kbd>
            </>
          )}
        </button>

        <button
          type="button"
          onClick={onSelectSoon}
          aria-label={wide ? undefined : 'Soon'}
          aria-current={activeNav === 'soon' ? 'page' : undefined}
          aria-keyshortcuts="2"
          title={wide ? undefined : 'Soon (2)'}
          className={navBtn(activeNav === 'soon')}
        >
          <ListChecks className="w-5 h-5 shrink-0" strokeWidth={2} />
          {wide && (
            <>
              <span className="flex-1 text-left truncate">Soon</span>
              <kbd aria-hidden="true" className={keycapClass(activeNav === 'soon')}>
                2
              </kbd>
            </>
          )}
        </button>

        <button
          type="button"
          onClick={onSelectSomeday}
          aria-label={wide ? undefined : 'Someday'}
          aria-current={activeNav === 'someday' ? 'page' : undefined}
          aria-keyshortcuts="3"
          title={wide ? undefined : 'Someday (3)'}
          className={navBtn(activeNav === 'someday')}
        >
          <Cloud className="w-5 h-5 shrink-0" strokeWidth={2} />
          {wide && (
            <>
              <span className="flex-1 text-left truncate">Someday</span>
              <kbd aria-hidden="true" className={keycapClass(activeNav === 'someday')}>
                3
              </kbd>
            </>
          )}
        </button>

        <button
          type="button"
          onClick={onSelectRecurring}
          aria-label={wide ? undefined : 'Recurring'}
          aria-current={activeNav === 'recurring' ? 'page' : undefined}
          aria-keyshortcuts="4"
          title={wide ? undefined : 'Recurring (4)'}
          className={navBtn(activeNav === 'recurring')}
        >
          <RefreshCw className="w-5 h-5 shrink-0" strokeWidth={2} />
          {wide && (
            <>
              <span className="flex-1 text-left truncate">Recurring</span>
              <kbd aria-hidden="true" className={keycapClass(activeNav === 'recurring')}>
                4
              </kbd>
            </>
          )}
        </button>

        <div className="my-2 mx-1 h-px bg-line/60" role="separator" />

        <button
          type="button"
          onClick={onSelectSearch}
          aria-label={wide ? undefined : 'Search'}
          aria-current={activeNav === 'search' ? 'page' : undefined}
          aria-keyshortcuts="/"
          title={wide ? undefined : 'Search (/)'}
          className={navBtn(activeNav === 'search')}
        >
          <Search className="w-5 h-5 shrink-0" strokeWidth={2} />
          {wide && (
            <>
              <span className="flex-1 text-left truncate">Search</span>
              <kbd aria-hidden="true" className={keycapClass(activeNav === 'search')}>
                /
              </kbd>
            </>
          )}
        </button>
      </nav>

      {/* Footer Utilities */}
      <div className="mt-auto border-t border-line/60 py-2 space-y-0.5 px-2">
        {!isSignedIn && onSignIn && (
          <button
            type="button"
            onClick={onSignIn}
            aria-label={wide ? undefined : 'Sign in'}
            title={wide ? undefined : 'Sign in'}
            className={navBtn(false)}
          >
            <LogIn className="w-5 h-5 shrink-0 text-secondary" strokeWidth={1.9} />
            {wide && <span className="flex-1 text-left truncate text-secondary">Sign in</span>}
          </button>
        )}

        <button
          type="button"
          onClick={onOpenShortcuts}
          aria-label={wide ? undefined : 'Shortcuts'}
          aria-keyshortcuts="?"
          title={wide ? undefined : 'Keyboard shortcuts (?)'}
          className={navBtn(false)}
        >
          <Keyboard className="w-5 h-5 shrink-0 text-secondary" strokeWidth={1.9} />
          {wide && (
            <>
              <span className="flex-1 text-left truncate text-secondary">Shortcuts</span>
              <kbd aria-hidden="true" className={keycapClass(false)}>
                ?
              </kbd>
            </>
          )}
        </button>

        {snoozedCount > 0 && onUnsnoozeAll && (
          <button
            type="button"
            data-testid="sidebar-unsnooze-all"
            onClick={onUnsnoozeAll}
            aria-label={wide ? undefined : `Unsnooze all (${snoozedCount})`}
            title={wide ? undefined : `Unsnooze all (${snoozedCount})`}
            className={navBtn(false)}
          >
            <span className="relative shrink-0">
              <BellOff className="w-5 h-5 text-indigo-500" strokeWidth={1.9} />
              {!wide && (
                <span
                  aria-hidden="true"
                  className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full ring-2 ring-sidebar bg-indigo-500"
                />
              )}
            </span>
            {wide && (
              <span className="flex-1 text-left truncate text-ink">
                Unsnooze all ({snoozedCount})
              </span>
            )}
          </button>
        )}

        {isSignedIn && onSyncNow && (
          <button
            type="button"
            disabled={isSyncing}
            aria-busy={isSyncing || undefined}
            onClick={onSyncNow}
            aria-label={wide ? undefined : 'Sync Now'}
            title={wide ? undefined : isSyncing ? 'Syncing…' : 'Sync Now'}
            className={`${navBtn(false)} disabled:cursor-default disabled:hover:bg-transparent`}
          >
            <span className="relative shrink-0">
              <CloudSync className="w-5 h-5 text-secondary" strokeWidth={1.9} />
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
            {wide && <span className="flex-1 text-left truncate text-secondary">Sync Now</span>}
          </button>
        )}

        <button
          type="button"
          onClick={onUpdateApp}
          aria-label={wide ? undefined : 'Update App'}
          title={wide ? undefined : 'Update App'}
          className={navBtn(false)}
        >
          <Download className="w-5 h-5 shrink-0 text-secondary" strokeWidth={1.9} />
          {wide && <span className="flex-1 text-left truncate text-secondary">Update App</span>}
        </button>

        <button
          type="button"
          onClick={onOpenSettings}
          aria-label={wide ? undefined : 'Settings'}
          title={wide ? undefined : 'Settings'}
          className={navBtn(false)}
        >
          <span className="relative shrink-0">
            <Settings className="w-5 h-5 text-secondary" strokeWidth={1.9} />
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
          {wide && <span className="flex-1 text-left truncate text-secondary">Settings</span>}
        </button>
      </div>
    </aside>
  );
}
