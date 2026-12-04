import { ChevronDown } from 'lucide-react';

interface TaskGroupHeaderProps {
  label: string;
  collapsed: boolean;
  onToggle: () => void;
  tone?: 'default' | 'overdue';
  sticky?: boolean;
  bgClassName?: string;
}

export function TaskGroupHeader({
  label,
  collapsed,
  onToggle,
  tone = 'default',
  sticky = true,
  bgClassName = 'bg-tt-bg desktop:bg-tt-surface',
}: TaskGroupHeaderProps) {
  return (
    <button
      type="button"
      aria-expanded={!collapsed}
      onClick={onToggle}
      className={`group w-full flex items-center justify-between gap-2 px-3 sm:px-4 py-2 text-left rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-tt-blue ${bgClassName} ${
        sticky ? 'sticky top-0 z-10' : ''
      } cursor-pointer`}
    >
      <span
        className={`min-w-0 text-[20px] desktop:text-[16px] font-bold ${
          tone === 'overdue' ? 'text-tt-overdue' : 'text-tt-text'
        }`}
      >
        {label}
      </span>
      <ChevronDown
        className={`w-4 h-4 shrink-0 text-tt-muted group-hover:text-tt-text transition-[transform,color] duration-200 motion-reduce:transition-none ${
          collapsed ? '' : 'rotate-180'
        }`}
        aria-hidden="true"
      />
    </button>
  );
}
