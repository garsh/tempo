export const loadQuickAddSheet = () =>
  import('./QuickAddSheet').then((m) => ({ default: m.QuickAddSheet }));
