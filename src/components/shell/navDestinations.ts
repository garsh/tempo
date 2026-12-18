import { Calendar, Inbox, LayoutList, RefreshCw } from 'lucide-react';
import { DawnIcon } from '../ui/DawnIcon';

/** Destinations shown in both the desktop sidebar and the phone menu. Search stays separate. */
export const MAIN_NAV_DESTINATIONS = [
  { id: 'calendar', label: 'Calendar', shortcut: '1', Icon: Calendar },
  { id: 'soon', label: 'Soon', shortcut: '2', Icon: Inbox },
  { id: 'someday', label: 'Someday', shortcut: '3', Icon: DawnIcon },
  { id: 'recurring', label: 'Recurring', shortcut: '4', Icon: RefreshCw },
  { id: 'tasks', label: 'Custom', shortcut: '5', Icon: LayoutList },
] as const;
