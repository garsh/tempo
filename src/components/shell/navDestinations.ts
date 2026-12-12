import { Calendar, Cloud, ListChecks, RefreshCw } from 'lucide-react';

/** Destinations shown in both the desktop sidebar and the phone menu. Search stays separate. */
export const MAIN_NAV_DESTINATIONS = [
  { id: 'calendar', label: 'Calendar', shortcut: '1', Icon: Calendar },
  { id: 'soon', label: 'Soon', shortcut: '2', Icon: ListChecks },
  { id: 'someday', label: 'Someday', shortcut: '3', Icon: Cloud },
  { id: 'recurring', label: 'Recurring', shortcut: '4', Icon: RefreshCw },
] as const;
