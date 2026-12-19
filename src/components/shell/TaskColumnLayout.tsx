import type { ReactNode } from 'react';

export interface TaskColumnLayoutProps {
  children?: ReactNode;
  hasPrimaryContent: boolean;
  completed: ReactNode;
  className?: string;
}

/**
 * Pure-flexbox vertical layout for a task scroll column with `pt-2 pb-20`
 * (0.5rem top padding, 5rem bottom padding for FAB clearance).
 *
 * When a trailing Completed section is present:
 * - Normally starts at 50% of the scroll column's height (`H / 2`).
 * - Shifts higher when Completed is taller than the bottom half (avoiding scroll).
 * - Starts immediately below primary tasks when they exceed the top half.
 *
 * Basis offsets compensate for the scroll container's asymmetric padding:
 * - With primary content (`gap-2` = 0.5rem): `5rem - (0.5rem + 0.5rem) = 4rem`.
 * - Without primary content (no gap): `5rem - 0.5rem = 4.5rem`.
 */
export function TaskColumnLayout({
  children,
  hasPrimaryContent,
  completed,
  className,
}: TaskColumnLayoutProps) {
  if (!completed) {
    return <div className={className ? `${className} space-y-2` : 'space-y-2'}>{children}</div>;
  }

  if (!hasPrimaryContent) {
    const containerClass = className ? `min-h-full flex flex-col ${className}` : 'min-h-full flex flex-col';
    return (
      <div data-completed-split="true" className={containerClass}>
        <div data-completed-upper="true" aria-hidden="true" className="flex-[1_1_4.5rem]" />
        <div data-completed-lower="true" className="flex-[1_0_0px] min-w-0">
          {completed}
        </div>
      </div>
    );
  }

  const containerClass = className
    ? `min-h-full flex flex-col gap-2 ${className}`
    : 'min-h-full flex flex-col gap-2';

  return (
    <div data-completed-split="true" className={containerClass}>
      <div data-completed-upper="true" className="flex-[1_1_4rem] min-w-0 space-y-2">
        {children}
      </div>
      <div data-completed-lower="true" className="flex-[1_0_0px] min-w-0">
        {completed}
      </div>
    </div>
  );
}
