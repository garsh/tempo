import { Calendar, Inbox, LayoutList, RefreshCw } from 'lucide-react';
import { DawnIcon } from '../ui/DawnIcon';

/** Destinations shown in both the desktop sidebar and the phone menu. Search stays separate. */
export const MAIN_NAV_DESTINATIONS = [
  { id: 'tasks', label: 'Tasks', shortcut: '1', Icon: LayoutList },
  { id: 'calendar', label: 'Calendar', shortcut: '2', Icon: Calendar },
  { id: 'soon', label: 'Soon', shortcut: '3', Icon: Inbox },
  { id: 'someday', label: 'Someday', shortcut: '4', Icon: DawnIcon },
  { id: 'recurring', label: 'Recurring', shortcut: '5', Icon: RefreshCw },
] as const;
