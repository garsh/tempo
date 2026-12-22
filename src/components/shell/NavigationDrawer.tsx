import { useRef, type RefObject } from 'react';
import { Menu, X } from 'lucide-react';
import { ModalDialog } from '../ui/ModalDialog';
import { TempoBrandIcon } from './TempoBrandIcon';
import {
  SharedFooterUtilityItems,
  SharedMainNavItems,
  type NavShellProps,
} from './navShared';
import { syncAttentionDotClass, type NavSyncAttention } from './syncAttention';

export { TempoBrandIcon } from './TempoBrandIcon';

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

interface NavigationDrawerProps extends NavShellProps {
  open: boolean;
  onClose: () => void;
}

/**
 * Non-desktop slide-over navigation drawer mirroring DesktopSidebar.
 */
export function NavigationDrawer({ open, onClose, ...navProps }: NavigationDrawerProps) {
  const closeBtnRef = useRef<HTMLButtonElement>(null);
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
          <SharedMainNavItems
            {...navProps}
            variant="drawer"
            wrapAction={handleAction}
            unsnoozeTestId="drawer-unsnooze-all"
          />
        </nav>

        <div
          className="mt-auto border-t border-line/60 py-2 px-2 space-y-0.5"
          style={{ paddingBottom: 'max(0.5rem, env(safe-area-inset-bottom))' }}
        >
          <SharedFooterUtilityItems
            {...navProps}
            variant="drawer"
            wrapAction={handleAction}
            unsnoozeTestId="drawer-unsnooze-all"
          />
        </div>
      </div>
    </ModalDialog>
  );
}
