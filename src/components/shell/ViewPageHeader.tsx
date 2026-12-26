import type { ReactNode } from 'react';
import { ArrowLeft } from 'lucide-react';

interface ViewPageHeaderProps {
  title: string;
  /** Replaces the default back button when provided. */
  headerLeft?: ReactNode;
  embedded?: boolean;
  onClose?: () => void;
  trailing?: ReactNode;
}

/** Shared title bar for full-page views such as Someday and Recurring. */
export function ViewPageHeader({
  title,
  headerLeft,
  embedded = false,
  onClose,
  trailing,
}: ViewPageHeaderProps) {
  const leading =
    headerLeft ??
    (!embedded && onClose ? (
      <button
        type="button"
        onClick={onClose}
        aria-label="Back"
        title="Back"
        className="shrink-0 w-9 h-9 sm:w-10 sm:h-10 compact-landscape:w-8 compact-landscape:h-8 flex items-center justify-center rounded-lg text-secondary hover:text-ink hover:bg-sidebar transition-colors cursor-pointer"
      >
        <ArrowLeft className="w-5 h-5" strokeWidth={2} />
      </button>
    ) : null);

  return (
    <header className="shrink-0 flex items-center justify-between gap-2 h-14 sm:h-16 compact-landscape:h-12 desktop:h-14 px-2.5 sm:px-5 bg-canvas desktop:bg-surface border-b border-line text-ink z-20">
      <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
        {leading}
        <h1 className="text-[20px] sm:text-[22px] compact-landscape:text-[18px] desktop:text-[18px] font-bold tracking-tight text-ink truncate">
          {title}
        </h1>
      </div>
      {trailing ? (
        <div className="shrink-0 flex items-center gap-1 sm:gap-2 min-w-0">{trailing}</div>
      ) : null}
    </header>
  );
}
