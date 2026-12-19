import { Calendar, CircleCheck, Clock, ImageIcon, List, Server, UtensilsCrossed, type LucideIcon } from 'lucide-react';
import { NoteIcon } from '@/components/notes/NoteGlyph';

export interface RemoteTab {
  id: string;
  labelKey: string;
  icon: LucideIcon;
}

// Every tab, always. Chores/Lists/Notes/Meals/Photos used to be hidden until
// the matching module existed, which made a fresh install look like those
// features were not included; Lists now works from the start, and the others
// open on a TabNotSetUp panel explaining the gap. Lists, Calendar, Notes and Meals sit together: the
// things the family types.
/** The remote's tabs in order, for the phone's bottom bar and the wide window's side list. */
export const REMOTE_TABS: RemoteTab[] = [
  { id: 'control', labelKey: 'tabs.control', icon: Server },
  { id: 'timers', labelKey: 'tabs.timers', icon: Clock },
  { id: 'chores', labelKey: 'tabs.chores', icon: CircleCheck },
  { id: 'lists', labelKey: 'tabs.lists', icon: List },
  { id: 'calendar', labelKey: 'tabs.calendar', icon: Calendar },
  { id: 'notes', labelKey: 'tabs.notes', icon: NoteIcon },
  { id: 'meals', labelKey: 'tabs.meals', icon: UtensilsCrossed },
  { id: 'photos', labelKey: 'tabs.photos', icon: ImageIcon },
];
