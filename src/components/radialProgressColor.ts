import type { WindowProgress } from '../domain/recurrence';

export function ringColorForProgress(progress: WindowProgress): string {
  switch (progress.stage) {
    case 'before_min':
    case 'snoozed':
      return 'var(--progress-muted)';
    case 'not_done_yet':
      return 'var(--progress-amber)';
    case 'in_window':
      return 'var(--progress-green)';
    case 'at_or_past_max':
      if (progress.overdueIntensity >= 0.35) return 'var(--progress-overdue)';
      if (progress.overdueIntensity > 0) return 'var(--progress-orange)';
      return 'var(--progress-amber)';
    case 'stopped':
    default:
      return 'var(--progress-muted)';
  }
}
