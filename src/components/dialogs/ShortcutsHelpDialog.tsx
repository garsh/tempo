import { useId, useRef } from 'react';
import { Keyboard, X } from 'lucide-react';
import { ModalDialog } from '../ui/ModalDialog';

interface ShortcutsHelpDialogProps {
  open: boolean;
  onClose: () => void;
}

export const KEYBOARD_SHORTCUTS: readonly [readonly string[], string][] = [
  [['n'], 'New task'],
  [['/'], 'Search tasks'],
  [['1'], 'Calendar'],
  [['2'], 'Soon'],
  [['3'], 'Someday'],
  [['4'], 'Recurring'],
  [['t'], 'Jump to Today'],
  [['[', ']'], 'Previous / Next period'],
  [['Esc'], 'Close modals'],
  [['?'], 'This help'],
];

/**
 * Keyboard shortcuts reference modal.
 */
export function ShortcutsHelpDialog({ open, onClose }: ShortcutsHelpDialogProps) {
  const headingId = useId();
  const closeBtnRef = useRef<HTMLButtonElement>(null);

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      ariaLabelledBy={headingId}
      initialFocusRef={closeBtnRef}
      className="m-auto p-0 w-[min(calc(100dvw-2rem),28rem)] max-w-none max-h-[calc(100dvh-1.5rem)] overflow-y-auto bg-elevated border border-line rounded-3xl shadow-2xl text-ink"
    >
      <div className="p-6 compact-landscape:p-4">
        <div className="flex items-center justify-between mb-4">
          <h3 id={headingId} className="text-xl desktop:text-lg font-bold text-ink inline-flex items-center gap-2">
            <Keyboard className="w-5 h-5 text-accent" />
            Shortcuts
          </h3>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            aria-label="Close shortcuts"
            className="p-1.5 rounded-lg text-secondary hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        <ul className="divide-y divide-line/50 text-[17px] desktop:text-[15px] text-ink">
          {KEYBOARD_SHORTCUTS.map(([keys, desc]) => (
            <li key={desc} className="py-2.5 flex items-center justify-between gap-4">
              <span className="text-ink">{desc}</span>
              <span className="shrink-0 inline-flex items-center gap-1.5">
                {keys.map((key) => (
                  <kbd key={key} className="kbd-key min-w-[30px] h-[30px] px-2.5 text-[14px] desktop:text-[13px]">
                    {key}
                  </kbd>
                ))}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </ModalDialog>
  );
}
