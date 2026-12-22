import { useId, type ReactNode } from 'react';
import { ArrowLeft, ChevronDown, ChevronRight, RefreshCw } from 'lucide-react';
import type { Task } from '../../types/task';
import type { SyncStatusSnapshot } from '../../sync/autoSync';
import { sanitizePhotoUrl, type GoogleAccount } from '../../sync/googleAccount';

export interface SettingsPageProps {
  isOpen: boolean;
  initialPage?: SettingsPageId;
  onClose: () => void;
  tasks: Task[];
  syncStatus: SyncStatusSnapshot;
  onSyncStatusChange: () => void;
  diagnosticsContext?: Record<string, unknown>;
  suppressEscape?: boolean;
}

export type SettingsPageId = 'root' | 'account' | 'general' | 'backup' | 'advanced' | 'shortcuts';

export type Status = { type: 'success' | 'error'; message: string } | null;

const SETTINGS_ACTION_BTN =
  'w-full min-h-[48px] desktop:min-h-[42px] px-4 py-2.5 rounded-xl text-[17px] desktop:text-[15px] font-medium flex items-center justify-center gap-2 border transition-colors cursor-pointer';
export const SETTINGS_NEUTRAL_BTN = `${SETTINGS_ACTION_BTN} bg-canvas hover:bg-hover active:bg-hover dark:bg-white/[0.06] dark:hover:bg-white/[0.1] border-line text-ink`;
export const SETTINGS_DANGER_BTN = `${SETTINGS_ACTION_BTN} bg-overdue/10 hover:bg-overdue/15 active:bg-overdue/20 border-overdue/30 text-overdue`;
export const SETTINGS_MUTED_BTN = `${SETTINGS_ACTION_BTN} bg-canvas/60 dark:bg-white/[0.03] border-line/80 text-muted`;

export function Avatar({ account, size }: { account: GoogleAccount | null; size: number }) {
  const clipId = useId();
  const photoUrl = sanitizePhotoUrl(account?.photoUrl);
  if (photoUrl) {
    return (
      <img
        src={photoUrl}
        alt=""
        width={size}
        height={size}
        referrerPolicy="no-referrer"
        className="rounded-full shrink-0 object-cover"
        style={{ width: size, height: size }}
      />
    );
  }
  return (
    <svg width={size} height={size} viewBox="0 0 34 34" aria-hidden className="shrink-0">
      <defs>
        <clipPath id={clipId}>
          <circle cx="17" cy="17" r="17" />
        </clipPath>
      </defs>
      <circle cx="17" cy="17" r="17" fill="#ededed" />
      <g clipPath={`url(#${clipId})`} fill="#d6d6d6">
        <circle cx="17" cy="13.2" r="6" />
        <ellipse cx="17" cy="31" rx="11.5" ry="8.5" />
      </g>
    </svg>
  );
}

/** Page header: ← + bold title. */
export function SettingsHeader({ title, onBack, backLabel = 'Back' }: { title: string; onBack: () => void; backLabel?: string }) {
  return (
    <header className="shrink-0 flex items-center h-[72px] pt-[9px] pl-[14px] pr-4">
      <button type="button" onClick={onBack} aria-label={backLabel} className="w-[44px] h-[44px] -ml-[4px] flex items-center justify-center text-ink cursor-pointer">
        <ArrowLeft className="w-6 h-6" strokeWidth={1.9} />
      </button>
      <h1 className="ml-[16px] text-[21px] font-bold text-ink truncate">{title}</h1>
    </header>
  );
}

export function SectionLabel({ children }: { children: ReactNode }) {
  return (
    <div className="px-4 pt-1 pb-2 text-[17px] desktop:text-[15px] font-semibold text-ink">
      {children}
    </div>
  );
}

export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={`mx-4 mb-4 rounded-[12px] bg-elevated overflow-hidden ${className}`}>{children}</div>;
}

const rowBase = 'w-full min-h-[50px] flex items-center pl-[16px] pr-[18px] gap-[12px] text-left';

/** Row with icon + label + optional value + chevron. Renders as a button (or <a> with href). */
export function NavRow({
  icon,
  label,
  value,
  onClick,
  href,
  chevron = true,
}: {
  icon?: ReactNode;
  label: ReactNode;
  value?: ReactNode;
  onClick?: () => void;
  href?: string;
  chevron?: boolean;
}) {
  const inner = (
    <>
      {icon && <span className="w-5 h-5 shrink-0 flex items-center justify-center">{icon}</span>}
      <span className="flex-1 min-w-0 truncate text-[18px] desktop:text-[15px] text-ink">{label}</span>
      {value != null && <span className="shrink-0 text-[14px] desktop:text-[13px] text-secondary truncate max-w-[45%]">{value}</span>}
      {chevron && <ChevronRight className="w-4 h-4 shrink-0 text-chevron -mr-[2px]" strokeWidth={2} />}
    </>
  );
  if (href) {
    return (
      <a href={href} target="_blank" rel="noreferrer" className={`${rowBase} active:bg-hover hover:bg-hover`}>
        {inner}
      </a>
    );
  }
  return (
    <button type="button" onClick={onClick} className={`${rowBase} active:bg-hover hover:bg-hover cursor-pointer`}>
      {inner}
    </button>
  );
}

export function SelectRow<T extends string>({
  icon,
  label,
  sub,
  value,
  options,
  onChange,
}: {
  icon?: ReactNode;
  label: string;
  sub?: string;
  value: T;
  options: ReadonlyArray<{ value: T; label: string }>;
  onChange: (value: T) => void;
}) {
  const id = useId();
  const subId = useId();
  return (
    <div className="w-full min-h-[56px] desktop:min-h-[52px] flex items-center justify-between px-4 py-2.5 gap-3 text-left">
      {icon && <span className="w-5 h-5 shrink-0 flex items-center justify-center">{icon}</span>}
      <div className="flex-1 min-w-0">
        <label htmlFor={id} className="block text-[18px] desktop:text-[15px] leading-snug text-ink cursor-pointer">
          {label}
        </label>
        {sub && (
          <span id={subId} className="block text-[14px] desktop:text-[13px] text-secondary leading-snug mt-0.5">
            {sub}
          </span>
        )}
      </div>
      <div className="relative shrink-0 max-w-[68%]">
        <select
          id={id}
          name={id}
          value={value}
          aria-describedby={sub ? subId : undefined}
          onChange={(e) => onChange(e.target.value as T)}
          className="appearance-none w-full min-h-[48px] desktop:min-h-[42px] pl-3.5 pr-9 py-2.5 desktop:py-2 rounded-xl bg-canvas hover:bg-hover active:bg-hover dark:bg-white/[0.06] dark:hover:bg-white/[0.1] border border-line text-[17px] desktop:text-[15px] text-ink font-medium cursor-pointer focus-visible:outline-2 focus-visible:outline-accent focus-visible:outline-offset-2 transition-colors"
        >
          {options.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
        <ChevronDown
          className="w-[18px] h-[18px] desktop:w-4 desktop:h-4 text-secondary pointer-events-none absolute right-3 top-1/2 -translate-y-1/2"
          strokeWidth={2}
          aria-hidden="true"
        />
      </div>
    </div>
  );
}

export function BusyStatusBanner({ busyLabel }: { busyLabel: string | null }) {
  if (!busyLabel) return null;
  return (
    <div
      role="status"
      className="mx-4 mb-4 p-3 rounded-xl flex items-center gap-2.5 text-[13px] bg-accent/10 text-accent"
    >
      <RefreshCw className="w-4 h-4 shrink-0 animate-spin" />
      <span className="flex-1">{busyLabel}</span>
    </div>
  );
}
