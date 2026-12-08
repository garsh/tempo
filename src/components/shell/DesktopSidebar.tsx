import {
  CalendarCheck,
  Download,
  Keyboard,
  LogIn,
  Plus,
  RefreshCw,
  Search,
  Settings,
} from 'lucide-react';
import type { SyncStatusSnapshot } from '../../sync/autoSync';
import { getSyncAttention, syncAttentionDotClass } from './NavigationDrawer';

export type DesktopNavItem = 'tasks' | 'recurring' | 'search';

interface DesktopSidebarProps {
  wide: boolean;
  activeNav: DesktopNavItem;
  syncPhase: SyncStatusSnapshot['phase'];
  syncNeedsAuth?: boolean;
  isSignedIn?: boolean;
  onSelectTasks: () => void;
  onSelectRecurring: () => void;
  onSelectSearch: () => void;
  onNewTask: () => void;
  onSignIn?: () => void;
  onOpenShortcuts: () => void;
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
  onSelectTasks,
  onSelectRecurring,
  onSelectSearch,
  onNewTask,
  onSignIn,
  onOpenShortcuts,
  onUpdateApp,
  onOpenSettings,
}: DesktopSidebarProps) {
  const syncAttention = getSyncAttention(syncPhase, syncNeedsAuth);
  const navBtn = (active: boolean) =>
    `relative w-full flex items-center ${
      wide ? 'justify-start px-3 gap-2.5 h-9' : 'justify-center px-0 h-10'
    } rounded-xl text-[14px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-tt-blue cursor-pointer ${
      active
        ? 'bg-tt-blue-soft text-tt-blue dark:text-blue-300 font-semibold'
        : 'text-tt-text hover:bg-tt-hover font-medium'
    }`;

  return (
    <aside
      data-testid="desktop-sidebar"
      aria-label="Sidebar"
      className={`shrink-0 h-full bg-tt-sidebar border-r border-tt-border flex flex-col select-none ${
        wide ? 'w-[208px] 2xl:w-[224px]' : 'w-16'
      }`}
    >
      {/* Brand header */}
      <div
        className={`h-14 shrink-0 flex items-center border-b border-tt-border/60 ${
          wide ? 'px-4 gap-2.5' : 'justify-center'
        }`}
      >
        <span
          aria-hidden="true"
          className="w-7 h-7 rounded-lg bg-tt-blue text-white flex items-center justify-center font-bold text-sm shadow-xs shrink-0"
        >
          T
        </span>
        {wide && (
          <span className="text-[16px] font-bold tracking-tight text-tt-text truncate">
            Tempo
          </span>
        )}
      </div>

      {/* Primary CTA */}
      <div className={wide ? 'px-3 pt-3 pb-2' : 'px-2 pt-3 pb-2 flex justify-center'}>
        <button
          type="button"
          onClick={onNewTask}
          aria-label="New task"
          title="New task (N)"
          className={`flex items-center justify-center rounded-xl bg-tt-blue hover:bg-tt-blue-hover active:scale-[0.98] text-white font-semibold shadow-sm shadow-tt-blue/25 transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-tt-blue focus-visible:ring-offset-2 focus-visible:ring-offset-tt-sidebar cursor-pointer ${
            wide ? 'w-full h-9 px-3 gap-2 text-[14px]' : 'w-10 h-10'
          }`}
        >
          <Plus className="w-4 h-4 shrink-0" strokeWidth={2.4} />
          {wide && (
            <>
              <span className="flex-1 text-left">New Task</span>
              <kbd className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-white/15 text-white/90">
                N
              </kbd>
            </>
          )}
        </button>
      </div>

      {/* Main Navigation */}
      <nav
        aria-label="Main navigation"
        className={`flex-1 overflow-y-auto py-1 space-y-0.5 ${wide ? 'px-2.5' : 'px-2'}`}
      >
        <button
          type="button"
          onClick={onSelectTasks}
          aria-label={wide ? undefined : 'Tasks'}
          aria-current={activeNav === 'tasks' ? 'page' : undefined}
          title={wide ? undefined : 'Tasks (1)'}
          className={navBtn(activeNav === 'tasks')}
        >
          <CalendarCheck className="w-[18px] h-[18px] shrink-0" strokeWidth={2} />
          {wide && <span className="flex-1 text-left truncate">Tasks</span>}
        </button>

        <button
          type="button"
          onClick={onSelectRecurring}
          aria-label={wide ? undefined : 'Recurring'}
          aria-current={activeNav === 'recurring' ? 'page' : undefined}
          title={wide ? undefined : 'Recurring (2)'}
          className={navBtn(activeNav === 'recurring')}
        >
          <RefreshCw className="w-[18px] h-[18px] shrink-0" strokeWidth={2} />
          {wide && <span className="flex-1 text-left truncate">Recurring</span>}
        </button>

        <div className="my-2 mx-1 h-px bg-tt-border/60" role="separator" />

        <button
          type="button"
          onClick={onSelectSearch}
          aria-label={wide ? undefined : 'Search'}
          aria-current={activeNav === 'search' ? 'page' : undefined}
          title={wide ? undefined : 'Search (/)'}
          className={navBtn(activeNav === 'search')}
        >
          <Search className="w-[18px] h-[18px] shrink-0" strokeWidth={2} />
          {wide && (
            <>
              <span className="flex-1 text-left truncate">Search</span>
              <kbd className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-tt-hover text-tt-secondary">
                /
              </kbd>
            </>
          )}
        </button>
      </nav>

      {/* Footer Utilities */}
      <div className={`mt-auto border-t border-tt-border/60 py-2 space-y-0.5 ${wide ? 'px-2.5' : 'px-2'}`}>
        {!isSignedIn && onSignIn && (
          <button
            type="button"
            onClick={onSignIn}
            aria-label={wide ? undefined : 'Sign in'}
            title={wide ? undefined : 'Sign in'}
            className={navBtn(false)}
          >
            <LogIn className="w-[18px] h-[18px] shrink-0 text-tt-secondary" strokeWidth={1.9} />
            {wide && <span className="flex-1 text-left truncate text-tt-secondary">Sign in</span>}
          </button>
        )}

        <button
          type="button"
          onClick={onOpenShortcuts}
          aria-label={wide ? undefined : 'Shortcuts'}
          title={wide ? undefined : 'Keyboard shortcuts (?)'}
          className={navBtn(false)}
        >
          <Keyboard className="w-[18px] h-[18px] shrink-0 text-tt-secondary" strokeWidth={1.9} />
          {wide && (
            <>
              <span className="flex-1 text-left truncate text-tt-secondary">Shortcuts</span>
              <kbd className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-tt-hover text-tt-secondary">
                ?
              </kbd>
            </>
          )}
        </button>

        <button
          type="button"
          onClick={onUpdateApp}
          aria-label={wide ? undefined : 'Update App'}
          title={wide ? undefined : 'Update App'}
          className={navBtn(false)}
        >
          <Download className="w-[18px] h-[18px] shrink-0 text-tt-secondary" strokeWidth={1.9} />
          {wide && <span className="flex-1 text-left truncate text-tt-secondary">Update App</span>}
        </button>

        <button
          type="button"
          onClick={onOpenSettings}
          aria-label={wide ? undefined : 'Settings'}
          title={wide ? undefined : 'Settings'}
          className={navBtn(false)}
        >
          <span className="relative shrink-0">
            <Settings className="w-[18px] h-[18px] text-tt-secondary" strokeWidth={1.9} />
            {syncAttention && (
              <span
                aria-hidden="true"
                className={`absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full ring-2 ring-tt-sidebar ${syncAttentionDotClass(
                  syncAttention
                )}`}
              />
            )}
          </span>
          {wide && <span className="flex-1 text-left truncate text-tt-secondary">Settings</span>}
        </button>
      </div>
    </aside>
  );
}
