import { TempoBrandIcon } from './TempoBrandIcon';
import {
  SharedFooterUtilityItems,
  SharedMainNavItems,
  type NavShellProps,
} from './navShared';

interface DesktopSidebarProps extends NavShellProps {
  wide: boolean;
  onOpenShortcuts: () => void;
}

/**
 * Persistent left navigation rail/sidebar for desktop viewports (>= 1024px & tall).
 * Collapses to an icon rail on 1024–1279px and expands with labels + shortcut hints at 1280px+.
 */
export function DesktopSidebar({ wide, onOpenShortcuts, ...navProps }: DesktopSidebarProps) {
  const variant = wide ? 'sidebar' : 'rail';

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

      {/* Main Navigation */}
      <nav aria-label="Main navigation" className="flex-1 overflow-y-auto py-2 space-y-0.5 px-2">
        <SharedMainNavItems
          {...navProps}
          variant={variant}
          unsnoozeTestId="sidebar-unsnooze-all"
        />
      </nav>

      {/* Footer Utilities */}
      <div className="mt-auto border-t border-line/60 py-2 space-y-0.5 px-2">
        <SharedFooterUtilityItems
          {...navProps}
          variant={variant}
          onOpenShortcuts={onOpenShortcuts}
          unsnoozeTestId="sidebar-unsnooze-all"
        />
      </div>
    </aside>
  );
}
