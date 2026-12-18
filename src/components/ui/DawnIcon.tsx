import type { SVGProps } from 'react';

export interface DawnIconProps extends SVGProps<SVGSVGElement> {
  size?: number | string;
}

/**
 * Lucide-matched rising sun ("Dawn") icon used for the Someday horizon.
 */
export function DawnIcon({
  size = 24,
  strokeWidth = 2,
  width,
  height,
  ...props
}: DawnIconProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={width ?? size}
      height={height ?? size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      <path d="M12 4.5V7" />
      <path d="m5.2 8.2 1.4 1.4" />
      <path d="m18.8 8.2-1.4 1.4" />
      <path d="M2 15h2" />
      <path d="M20 15h2" />
      <path d="M16 15a4 4 0 0 0-8 0" />
      <path d="M2 19h20" />
    </svg>
  );
}
