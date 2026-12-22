import { ChevronDown } from 'lucide-react';

interface TaskGroupHeaderProps {
  label: string;
  count?: number;
  collapsed: boolean;
  onToggle: () => void;
  tone?: 'default' | 'overdue';
  sticky?: boolean;
  bgClassName?: string;
}

export function TaskGroupHeader({
  label,
  count,
  collapsed,
  onToggle,
  tone = 'default',
  sticky = true,
  bgClassName = 'bg-canvas desktop:bg-surface',
}: TaskGroupHeaderProps) {
  const showCountPill = collapsed && count !== undefined;

  return (
    <button
      type="button"
      aria-expanded={!collapsed}
      aria-label={showCountPill ? `${label} (${count})` : undefined}
      onClick={onToggle}
      className={`group w-full flex items-center justify-between gap-2 px-3 sm:px-4 py-2 text-left rounded-lg border transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent ${
        collapsed ? 'bg-elevated desktop:bg-field border-line' : `${bgClassName} border-transparent`
      } ${sticky ? 'sticky top-0 z-10' : ''} cursor-pointer`}
    >
      <span className="min-w-0 flex items-center gap-2">
        <span
          className={`min-w-0 truncate text-[20px] desktop:text-[16px] font-bold ${
            tone === 'overdue' ? 'text-overdue' : 'text-ink'
          }`}
        >
          {label}
        </span>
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
        className={`w-4 h-4 shrink-0 ${
          collapsed ? 'text-secondary' : 'text-muted rotate-180'
        } group-hover:text-ink transition-[transform,color] duration-200 motion-reduce:transition-none`}
        aria-hidden="true"
      />
    </button>
  );
}
