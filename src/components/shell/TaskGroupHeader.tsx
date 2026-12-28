import { ChevronDown } from 'lucide-react';

interface TaskGroupHeaderProps {
  label: string;
  count?: number;
  collapsed?: boolean;
  onToggle?: () => void;
  collapsible?: boolean;
  tone?: 'default' | 'overdue';
  sticky?: boolean;
  bgClassName?: string;
}

export function TaskGroupHeader({
  label,
  count,
  collapsed = false,
  onToggle,
  collapsible = true,
  tone = 'default',
  sticky = true,
  bgClassName = 'bg-canvas desktop:bg-surface',
}: TaskGroupHeaderProps) {
  const isCollapsible = collapsible && Boolean(onToggle);
  const showCountPill = isCollapsible && collapsed && count !== undefined;
  const labelTextClass = `min-w-0 truncate text-[20px] desktop:text-[16px] font-bold ${
    tone === 'overdue' ? 'text-overdue' : 'text-ink'
  }`;

  if (!isCollapsible) {
    return (
      <div
        className={`w-full flex items-center justify-between gap-2 px-3 sm:px-4 py-2 text-left rounded-lg border ${bgClassName} border-transparent ${
          sticky ? 'sticky top-0 z-10' : ''
        }`}
      >
        <span className="min-w-0 flex items-center gap-2">
          <span className={labelTextClass}>{label}</span>
        </span>
      </div>
    );
  }

  return (
    <div
      className={`relative w-full ${
        collapsed
          ? ''
          : `flex items-center justify-between gap-2 px-3 sm:px-4 py-2 text-left rounded-lg border ${bgClassName} border-transparent`
      } ${sticky ? 'sticky top-0 z-10' : ''}`}
    >
      {!collapsed && (
        <>
          <span aria-hidden="true" className="min-w-0 flex items-center gap-2 pointer-events-none">
            <span className={labelTextClass}>{label}</span>
          </span>
          <span aria-hidden="true" className="w-4 h-4 shrink-0 pointer-events-none" />
        </>
      )}
      {/* Keep the toggle button mounted across expanded/collapsed states to preserve focus. */}
      <button
        key="toggle"
        type="button"
        aria-expanded={!collapsed}
        aria-label={showCountPill ? `${label} (${count})` : undefined}
        onClick={onToggle}
        className={
          collapsed
            ? 'group w-full flex items-center justify-between gap-2 px-3 sm:px-4 py-2 text-left rounded-lg border transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent bg-elevated desktop:bg-field border-line cursor-pointer'
            : 'group absolute inset-y-0 right-0 left-[45px] sm:left-[49px] desktop:left-[47px] flex items-center justify-end pr-3 sm:pr-4 rounded-lg cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent'
        }
      >
        {collapsed ? (
          <>
            <span className="min-w-0 flex items-center gap-2">
              <span className={labelTextClass}>{label}</span>
              {showCountPill && (
                <span
                  data-testid="task-group-count"
                  className={`shrink-0 inline-flex items-center justify-center min-w-[1.75rem] desktop:min-w-[1.625rem] h-7 desktop:h-6 px-2.5 desktop:px-2 rounded-full text-[15px] desktop:text-[14px] font-bold tabular-nums leading-none text-white ${
                    tone === 'overdue'
                      ? 'bg-overdue dark:bg-red-600'
                      : count > 0
                        ? 'bg-accent-hover dark:bg-accent'
                        : 'bg-secondary dark:bg-zinc-600'
                  }`}
                >
                  {count}
                </span>
              )}
            </span>
            <ChevronDown
              className="w-4 h-4 shrink-0 text-secondary group-hover:text-ink transition-[transform,color] duration-200 motion-reduce:transition-none"
              aria-hidden="true"
            />
          </>
        ) : (
          <>
            <span className="sr-only">{label}</span>
            <ChevronDown
              className="w-4 h-4 shrink-0 text-muted rotate-180 group-hover:text-ink transition-[transform,color] duration-200 motion-reduce:transition-none"
              aria-hidden="true"
            />
          </>
        )}
      </button>
    </div>
  );
}
