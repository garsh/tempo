import type { CSSProperties, ReactNode } from 'react';
import { Check, Plus, Trash2, X } from 'lucide-react';

function QuickAddSubmitButton({
  variant,
  isEditMode,
  canSubmit,
  isSubmitting,
  onSubmit,
}: {
  variant: 'drawer' | 'sheet';
  isEditMode: boolean;
  canSubmit: boolean;
  isSubmitting: boolean;
  onSubmit: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={isEditMode ? 'Save routine' : 'Create routine'}
      disabled={!canSubmit || isSubmitting}
      onClick={onSubmit}
      className={`${variant === 'sheet' ? 'shrink-0 ' : ''}inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl ${
        variant === 'sheet' ? 'text-[14px] sm:text-[15px]' : 'text-[14px]'
      } font-bold tracking-wide transition-all ${
        canSubmit && !isSubmitting
          ? `bg-accent hover:bg-accent-hover active:scale-95 text-white ${
              variant === 'sheet' ? 'shadow-md' : 'shadow-sm'
            } shadow-accent/25 cursor-pointer`
          : 'bg-zinc-200 dark:bg-zinc-700 text-zinc-400 dark:text-zinc-500 cursor-not-allowed'
      }`}
    >
      {isEditMode ? (
        <Check className="w-4 h-4 stroke-[3]" />
      ) : (
        <Plus className="w-4 h-4 stroke-[3]" />
      )}
      <span>{isEditMode ? 'Save' : 'Create'}</span>
    </button>
  );
}

function QuickAddIconDeleteButton({
  sizeClass,
  onDelete,
}: {
  sizeClass: string;
  onDelete: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onDelete}
      aria-label="Delete routine"
      className={`${sizeClass} flex items-center justify-center rounded-lg text-overdue hover:bg-red-500/10 transition-colors cursor-pointer`}
    >
      <Trash2 className="w-4 h-4" />
    </button>
  );
}

function QuickAddFormBody({
  titleWrapperClassName,
  titleFields,
  snoozeBanner,
  recurringMoveBanner,
  chipRowClassName,
  dateChip,
  repeatChip,
  chipTrailing,
  repeatPanel,
}: {
  titleWrapperClassName: string;
  titleFields: ReactNode;
  snoozeBanner: ReactNode;
  recurringMoveBanner: ReactNode;
  chipRowClassName: string;
  dateChip: ReactNode;
  repeatChip: ReactNode;
  chipTrailing?: ReactNode;
  repeatPanel: ReactNode;
}) {
  return (
    <>
      <div className={titleWrapperClassName}>{titleFields}</div>
      {snoozeBanner}
      {recurringMoveBanner}
      <div className={chipRowClassName}>
        {dateChip}
        {repeatChip}
        {chipTrailing}
      </div>
      {repeatPanel}
    </>
  );
}

export function QuickAddFrame({
  presentation,
  overlayDrawer,
  isEditMode,
  panel,
  expanded,
  keyboardInset,
  canSubmit,
  isSubmitting,
  showDelete,
  onClose,
  onDelete,
  onSubmit,
  renderTitleFields,
  snoozeBanner,
  recurringMoveBanner,
  dateChip,
  repeatChip,
  repeatPanel,
  choiceMenus,
}: {
  presentation: 'sheet' | 'drawer';
  overlayDrawer: boolean;
  isEditMode: boolean;
  panel: 'none' | 'repeat';
  expanded: boolean;
  keyboardInset: number;
  canSubmit: boolean;
  isSubmitting: boolean;
  showDelete: boolean;
  onClose: () => void;
  onDelete: () => void;
  onSubmit: () => void;
  renderTitleFields: (opts: {
    titleTextClass: string;
    notesWrapperClass: string;
    notesMinLines: string;
    notesRows: number;
  }) => ReactNode;
  snoozeBanner: ReactNode;
  recurringMoveBanner: ReactNode;
  dateChip: ReactNode;
  repeatChip: ReactNode;
  repeatPanel: ReactNode;
  choiceMenus: ReactNode;
}) {
  const heading = isEditMode ? 'Edit Routine' : 'New Routine';
  const dialogLabel = isEditMode ? 'Edit routine' : 'Add routine';

  if (presentation === 'drawer') {
    return (
      <>
        <aside
          data-testid="quick-add-sheet"
          data-presentation="drawer"
          role="dialog"
          aria-label={dialogLabel}
          className={`${
            overlayDrawer
              ? 'absolute inset-y-0 right-0 z-40 shadow-[-8px_0_28px_var(--shadow-color)] min-[1680px]:static min-[1680px]:shadow-none'
              : 'relative z-20 shrink-0'
          } w-[380px] xl:w-[420px] max-w-[calc(100%-24px)] h-full bg-elevated border-l border-line flex flex-col overflow-hidden`}
        >
          <div className="shrink-0 h-14 px-5 border-b border-line flex items-center justify-between gap-2">
            <span className="text-[14px] font-bold uppercase tracking-wider text-secondary">
              {heading}
            </span>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              title="Close (Esc)"
              className="w-8 h-8 flex items-center justify-center rounded-lg text-secondary hover:text-ink hover:bg-hover transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto scroll-stable">
            <QuickAddFormBody
              titleWrapperClassName="px-5 pt-4"
              titleFields={renderTitleFields({
                titleTextClass: 'text-[20px]',
                notesWrapperClass: 'py-1.5 text-[15px]',
                notesMinLines: '4lh',
                notesRows: 4,
              })}
              snoozeBanner={snoozeBanner}
              recurringMoveBanner={recurringMoveBanner}
              chipRowClassName="flex items-center gap-2 px-4 pt-2 pb-3 flex-wrap"
              dateChip={dateChip}
              repeatChip={repeatChip}
              repeatPanel={repeatPanel}
            />
          </div>

          <div className="shrink-0 px-5 py-3 border-t border-line bg-elevated flex items-center justify-between gap-2">
            {showDelete ? (
              <button
                type="button"
                onClick={onDelete}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[13px] font-semibold text-overdue hover:bg-red-500/10 transition-colors cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Delete</span>
              </button>
            ) : (
              <span className="text-[12px] text-muted">Ctrl+Enter to save</span>
            )}
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-2 rounded-xl text-[14px] font-semibold text-secondary hover:text-ink hover:bg-hover transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <QuickAddSubmitButton
                variant="drawer"
                isEditMode={isEditMode}
                canSubmit={canSubmit}
                isSubmitting={isSubmitting}
                onSubmit={onSubmit}
              />
            </div>
          </div>
        </aside>
        {choiceMenus}
      </>
    );
  }

  const shellClass = expanded
    ? 'fixed inset-0 z-[60] flex flex-col bg-elevated overflow-y-auto pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]'
    : 'relative w-full max-w-xl sm:max-w-2xl flex flex-col bg-elevated rounded-2xl sm:rounded-3xl border border-line/80 shadow-2xl overflow-y-auto';

  const dialogStyle: CSSProperties | undefined = expanded
    ? keyboardInset > 0
      ? { bottom: `${keyboardInset}px`, paddingBottom: '0px' }
      : undefined
    : {
        maxHeight:
          keyboardInset > 0
            ? `calc(100dvh - ${keyboardInset}px - max(24px, env(safe-area-inset-top)))`
            : 'calc(100dvh - max(16px, env(safe-area-inset-top)) - max(16px, env(safe-area-inset-bottom)))',
      };

  return (
    <div
      className={
        expanded
          ? 'fixed inset-0 z-[60]'
          : `fixed inset-0 z-[60] flex items-start justify-center p-2.5 sm:p-5 compact-landscape:p-2 ${
              panel !== 'none'
                ? 'pt-[max(8px,env(safe-area-inset-top))] sm:pt-6 compact-landscape:pt-2'
                : 'pt-[max(12px,env(safe-area-inset-top))] sm:pt-14 compact-landscape:pt-2'
            }`
      }
      data-testid="quick-add-sheet"
    >
      <button
        type="button"
        className="fixed inset-0 bg-scrim hover-pointer:backdrop-blur-[2px]"
        aria-label="Dismiss"
        onClick={onClose}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={dialogLabel}
        className={shellClass}
        style={dialogStyle}
        onClick={(e) => e.stopPropagation()}
      >
        {expanded ? (
          <div className="flex items-center h-14 px-3 border-b border-line">
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="w-10 h-10 flex items-center justify-center text-secondary hover:text-ink cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
            <span className="flex-1 text-[17px] font-bold text-ink">{heading}</span>
            {showDelete ? (
              <QuickAddIconDeleteButton sizeClass="w-10 h-10" onDelete={onDelete} />
            ) : null}
          </div>
        ) : (
          <div className="flex items-center justify-between px-4 sm:px-5 pt-1.5 pb-0.5">
            <span className="text-xs font-bold uppercase tracking-wider text-secondary">
              {heading}
            </span>
            <div className="flex items-center gap-0.5">
              {showDelete ? (
                <QuickAddIconDeleteButton sizeClass="w-9 h-9" onDelete={onDelete} />
              ) : null}
              <button
                type="button"
                onClick={onClose}
                aria-label="Close"
                className="w-9 h-9 -mr-1.5 flex items-center justify-center text-secondary hover:text-ink hover:bg-hover rounded-lg transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        <QuickAddFormBody
          titleWrapperClassName={`px-4 sm:px-5 ${expanded ? 'pt-4 flex-1' : 'pt-2'}`}
          titleFields={renderTitleFields({
            titleTextClass: 'text-[20px] sm:text-[22px]',
            notesWrapperClass: 'py-1 text-[15px] sm:text-[16px]',
            notesMinLines: expanded ? '6lh' : '1lh',
            notesRows: expanded ? 6 : 1,
          })}
          snoozeBanner={snoozeBanner}
          recurringMoveBanner={recurringMoveBanner}
          chipRowClassName="flex items-center gap-1.5 px-3 pt-1 pb-2 flex-nowrap min-w-0"
          dateChip={dateChip}
          repeatChip={repeatChip}
          chipTrailing={
            <>
              <div className="flex-1 min-w-1" />
              <QuickAddSubmitButton
                variant="sheet"
                isEditMode={isEditMode}
                canSubmit={canSubmit}
                isSubmitting={isSubmitting}
                onSubmit={onSubmit}
              />
            </>
          }
          repeatPanel={repeatPanel}
        />
      </div>
      {choiceMenus}
    </div>
  );
}
