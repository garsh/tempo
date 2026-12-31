import { useState, type ReactNode } from 'react';
import { AlertCircle, CheckCircle2, Keyboard, Wrench, X } from 'lucide-react';
import { useEscapeKey } from '../../hooks/useEscapeKey';
import { useLayoutMode } from '../../hooks/useLayoutMode';
import {
  usePrefs,
  type Hemisphere,
  type NewTaskDefaultDate,
  type NewTaskPosition,
  type ThemePref,
  type WeekStart,
} from '../../prefs/prefs';
import { KEYBOARD_SHORTCUTS } from '../dialogs/keyboardShortcuts';
import { AccountPage } from './AccountPage';
import { AdvancedPage } from './AdvancedPage';
import { BackupPage } from './BackupPage';
import { AccountIcon, ExportIcon, GeneralIcon } from './settingsIcons';
import {
  Card,
  NavRow,
  SectionLabel,
  SelectRow,
  SettingsHeader,
  type SettingsPageId,
  type SettingsPageProps,
  type Status,
} from './settingsUi';

export type { SettingsPageId };

const TITLES: Record<SettingsPageId, string> = {
  root: 'Settings',
  account: 'Account',
  general: 'Preferences',
  backup: 'Backup',
  advanced: 'Advanced',
  shortcuts: 'Keyboard shortcuts',
};

/**
 * Mount fresh per open (App keys it) so the page stack + banner reset each time.
 * Full-page drilldown on phones, centered two-pane panel on split/desktop viewports.
 */
export function SettingsPage(props: SettingsPageProps) {
  const { isOpen, initialPage = 'root', onClose, suppressEscape = false } = props;
  const layout = useLayoutMode();
  const isTwoPane = layout.isSplit;
  const [page, setPage] = useState<SettingsPageId>(initialPage);
  const [status, setStatus] = useState<Status>(null);
  const [hasChildDialog, setHasChildDialog] = useState(false);

  const activePage: SettingsPageId = isTwoPane && page === 'root' ? 'general' : page;
  const [seenActivePage, setSeenActivePage] = useState(activePage);
  if (seenActivePage !== activePage) {
    setSeenActivePage(activePage);
    setHasChildDialog(false);
  }

  useEscapeKey(
    isOpen && !suppressEscape && !hasChildDialog,
    () => {
      if (isTwoPane || page === 'root' || page === initialPage) onClose();
      else setPage('root');
    },
    { capture: true, stopPropagation: true }
  );

  if (!isOpen) return null;

  const go = (p: SettingsPageId) => {
    setStatus(null);
    setPage(p);
  };
  const back = () => (page === 'root' || page === initialPage ? onClose() : go('root'));

  let body: ReactNode;
  switch (activePage) {
    case 'root':
      body = <RootPage go={go} />;
      break;
    case 'account':
      body = (
        <AccountPage
          {...props}
          setStatus={setStatus}
          onChildDialogChange={setHasChildDialog}
          suppressLastErrorBanner={status?.type === 'error'}
        />
      );
      break;
    case 'general':
      body = <PreferencesSections showHeading={!isTwoPane} />;
      break;
    case 'backup':
      body = <BackupPage {...props} setStatus={setStatus} onChildDialogChange={setHasChildDialog} />;
      break;
    case 'advanced':
      body = <AdvancedPage {...props} setStatus={setStatus} onChildDialogChange={setHasChildDialog} />;
      break;
    case 'shortcuts':
      body = <ShortcutsPage />;
      break;
  }

  const statusBanner = status && (
    <div
      role="status"
      className={`mx-4 mb-4 p-3 rounded-xl flex items-start gap-2.5 text-[13px] ${
        status.type === 'success' ? 'bg-success/10 text-success-text' : 'bg-overdue/10 text-overdue'
      }`}
    >
      {status.type === 'success' ? (
        <CheckCircle2 className="w-4 h-4 shrink-0 mt-px" />
      ) : (
        <AlertCircle className="w-4 h-4 shrink-0 mt-px" />
      )}
      <span className="flex-1">{status.message}</span>
    </div>
  );

  if (isTwoPane) {
    const navItems: ReadonlyArray<{ id: Exclude<SettingsPageId, 'root'>; icon: ReactNode; label: string }> = [
      { id: 'general', icon: <GeneralIcon />, label: 'Preferences' },
      { id: 'account', icon: <AccountIcon />, label: 'Account' },
      { id: 'backup', icon: <ExportIcon />, label: 'Backup' },
      { id: 'advanced', icon: <Wrench className="w-5 h-5 text-icon-amber" />, label: 'Advanced' },
      { id: 'shortcuts', icon: <Keyboard className="w-5 h-5 text-accent" />, label: 'Keyboard shortcuts' },
    ];

    return (
      <div
        className="fixed inset-0 z-[55] bg-scrim flex items-center justify-center p-4 compact-landscape:p-0"
        onClick={(e) => e.target === e.currentTarget && onClose()}
        data-testid="settings-page"
        data-settings-page={activePage}
        data-settings-layout="two-pane"
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-label={TITLES[activePage]}
          className="w-full max-w-[820px] h-[min(680px,86dvh)] rounded-2xl shadow-2xl border border-line bg-canvas flex flex-col overflow-hidden compact-landscape:max-w-none compact-landscape:h-full compact-landscape:rounded-none compact-landscape:border-0 compact-landscape:pt-[env(safe-area-inset-top)] safe-x"
        >
          <header className="shrink-0 h-14 compact-landscape:h-12 px-5 border-b border-line bg-surface flex items-center justify-between">
            <h1 className="text-[19px] font-bold text-ink">Settings</h1>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close settings"
              className="w-9 h-9 flex items-center justify-center rounded-lg text-secondary hover:text-ink hover:bg-hover transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </header>

          <div className="flex-1 min-h-0 flex overflow-hidden">
            <nav
              aria-label="Settings categories"
              className="w-[220px] compact-landscape:w-[190px] shrink-0 border-r border-line bg-sidebar overflow-y-auto p-2.5 space-y-1"
            >
              {navItems.map((item) => {
                const selected = activePage === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => go(item.id)}
                    aria-current={selected ? 'page' : undefined}
                    className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-[14px] text-left transition-colors cursor-pointer ${
                      selected
                        ? 'bg-accent-soft text-accent dark:text-blue-300 font-semibold'
                        : 'text-ink hover:bg-hover font-medium'
                    }`}
                  >
                    <span className="w-5 h-5 shrink-0 flex items-center justify-center">{item.icon}</span>
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </nav>

            <div
              className="flex-1 min-w-0 overflow-y-auto scroll-stable py-4 compact-landscape:py-2.5"
              style={{ paddingBottom: 'max(24px, env(safe-area-inset-bottom))' }}
            >
              {statusBanner}
              {body}
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className="fixed inset-0 z-[55] bg-canvas flex flex-col"
      onClick={(e) => e.target === e.currentTarget && onClose()}
      data-testid="settings-page"
      data-settings-page={activePage}
      data-settings-layout="drilldown"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={TITLES[activePage]}
        className="h-full w-full bg-canvas flex flex-col overflow-hidden"
        style={{ paddingTop: 'env(safe-area-inset-top)' }}
      >
        <SettingsHeader title={TITLES[activePage]} onBack={back} backLabel={activePage === 'root' ? 'Close settings' : 'Back'} />
        <div className="flex-1 min-h-0 overflow-y-auto pb-6" style={{ paddingBottom: 'max(24px, env(safe-area-inset-bottom))' }}>
          {statusBanner}
          {body}
        </div>
      </div>
    </div>
  );
}

function RootPage({ go }: { go: (p: SettingsPageId) => void }) {
  return (
    <>
      <PreferencesSections />
      <Card>
        <NavRow icon={<AccountIcon />} label="Account" onClick={() => go('account')} />
      </Card>
      <Card>
        <NavRow icon={<ExportIcon />} label="Backup" onClick={() => go('backup')} />
      </Card>
      <Card>
        <NavRow icon={<Wrench className="w-5 h-5 text-icon-amber" />} label="Advanced" onClick={() => go('advanced')} />
      </Card>
      <Card>
        <NavRow icon={<Keyboard className="w-5 h-5 text-accent" />} label="Keyboard shortcuts" onClick={() => go('shortcuts')} />
      </Card>
    </>
  );
}

const THEME_OPTIONS: ReadonlyArray<{ value: ThemePref; label: string }> = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];

const NEW_TASK_POSITION_OPTIONS: ReadonlyArray<{ value: NewTaskPosition; label: string }> = [
  { value: 'bottom', label: 'Bottom' },
  { value: 'top', label: 'Top' },
];

const NEW_TASK_DEFAULT_DATE_OPTIONS: ReadonlyArray<{ value: NewTaskDefaultDate; label: string }> = [
  { value: 'dated', label: 'Selected day' },
  { value: 'undated', label: 'Soon' },
];

const WEEK_START_OPTIONS: ReadonlyArray<{ value: `${WeekStart}`; label: string }> = [
  { value: '0', label: 'Sunday' },
  { value: '1', label: 'Monday' },
  { value: '6', label: 'Saturday' },
];

const HEMISPHERE_OPTIONS: ReadonlyArray<{ value: Hemisphere; label: string }> = [
  { value: 'north', label: 'Northern' },
  { value: 'south', label: 'Southern' },
];

function PreferencesSections({ showHeading = true }: { showHeading?: boolean } = {}) {
  const [prefs, update] = usePrefs();
  return (
    <>
      {showHeading && <SectionLabel>Preferences</SectionLabel>}
      <Card className="divide-y divide-line/50">
        <SelectRow
          label="Theme"
          value={prefs.theme}
          options={THEME_OPTIONS}
          onChange={(theme) => update({ theme })}
        />
        <SelectRow
          label="New task placement"
          value={prefs.newTaskPosition}
          options={NEW_TASK_POSITION_OPTIONS}
          onChange={(newTaskPosition) => update({ newTaskPosition })}
        />
        <SelectRow
          label="New task date (Custom)"
          value={prefs.newTaskDefaultDate}
          options={NEW_TASK_DEFAULT_DATE_OPTIONS}
          onChange={(newTaskDefaultDate) => update({ newTaskDefaultDate })}
        />
        <SelectRow
          label="Week starts on"
          value={String(prefs.weekStart) as `${WeekStart}`}
          options={WEEK_START_OPTIONS}
          onChange={(v) => update({ weekStart: Number(v) as WeekStart })}
        />
        <SelectRow
          label="Hemisphere (for seasons)"
          value={prefs.hemisphere}
          options={HEMISPHERE_OPTIONS}
          onChange={(hemisphere) => update({ hemisphere })}
        />
      </Card>
    </>
  );
}

function ShortcutsPage() {
  return (
    <Card className="divide-y divide-line/50">
      <p className="px-4 py-3.5 text-[18px] desktop:text-[15px] leading-relaxed text-secondary">
        Shortcuts work while viewing your tasks (when no dialog or Settings is open and you aren&apos;t typing in a
        field). Press{' '}
        <kbd className="kbd-key min-w-[24px] h-[24px] px-2 mx-0.5 align-middle text-[13px] desktop:text-[12px]">
          ?
        </kbd>{' '}
        to open this list anytime.
      </p>
      <ul className="divide-y divide-line/50">
        {KEYBOARD_SHORTCUTS.map(([keys, description]) => (
          <li key={description} className="min-h-[50px] flex items-center justify-between gap-3 pl-4 pr-[18px]">
            <span className="text-[17px] desktop:text-[15px] text-ink">{description}</span>
            <span className="shrink-0 inline-flex items-center gap-1.5">
              {keys.map((key) => (
                <kbd key={key} className="kbd-key min-w-[30px] h-[28px] px-2.5 text-[13px] desktop:text-[12px]">
                  {key}
                </kbd>
              ))}
            </span>
          </li>
        ))}
      </ul>
    </Card>
  );
}
