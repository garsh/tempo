/**
 * Shared Tempo app icon badge matching the PWA/favicon artwork.
 */
export function TempoBrandIcon({
  size = 32,
  className = 'w-8 h-8 rounded-[7px]',
}: {
  size?: number;
  className?: string;
}) {
  return (
    <img
      src="/tempo-icon.svg"
      alt=""
      aria-hidden="true"
      width={size}
      height={size}
      draggable={false}
      className={`shadow-xs ring-1 ring-black/5 dark:ring-white/15 shrink-0 ${className}`}
    />
  );
}
