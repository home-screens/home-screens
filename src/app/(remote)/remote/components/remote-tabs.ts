import { Calendar, CircleCheck, Clock, ImageIcon, List, Server, UtensilsCrossed, type LucideIcon } from 'lucide-react';
import { NoteIcon } from '@/components/notes/NoteGlyph';

export interface RemoteTab {
  id: string;
  labelKey: string;
  icon: LucideIcon;
}

const CONTROL_TAB: RemoteTab = { id: 'control', labelKey: 'tabs.control', icon: Server };
const TIMERS_TAB: RemoteTab = { id: 'timers', labelKey: 'tabs.timers', icon: Clock };
const CHORES_TAB: RemoteTab = { id: 'chores', labelKey: 'tabs.chores', icon: CircleCheck };
const LISTS_TAB: RemoteTab = { id: 'lists', labelKey: 'tabs.lists', icon: List };
const CALENDAR_TAB: RemoteTab = { id: 'calendar', labelKey: 'tabs.calendar', icon: Calendar };
const NOTES_TAB: RemoteTab = { id: 'notes', labelKey: 'tabs.notes', icon: NoteIcon };
const MEALS_TAB: RemoteTab = { id: 'meals', labelKey: 'tabs.meals', icon: UtensilsCrossed };
const PHOTOS_TAB: RemoteTab = { id: 'photos', labelKey: 'tabs.photos', icon: ImageIcon };

// Every tab, always. Chores/Lists/Notes/Meals/Photos used to be hidden until
// the matching module existed, which made a fresh install look like those
// features were not included; Lists now works from the start, and the others
// open on a TabNotSetUp panel explaining the gap. Lists, Calendar, Notes and Meals sit together: the
// things the family types.
export const REMOTE_TABS: RemoteTab[] = [CONTROL_TAB, TIMERS_TAB, CHORES_TAB, LISTS_TAB, CALENDAR_TAB, NOTES_TAB, MEALS_TAB, PHOTOS_TAB];
