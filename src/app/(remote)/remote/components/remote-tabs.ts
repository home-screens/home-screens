import { familyPageOffered, type FamilyPage, type ModuleManifest } from '@/lib/module-manifest';
import { Calendar, CircleCheck, Clock, ImageIcon, LayoutGrid, List, Server, Sun, UtensilsCrossed, type LucideIcon } from 'lucide-react';
import { NoteIcon } from '@/components/notes/NoteGlyph';

export interface RemoteTab {
  id: string;
  labelKey: string;
  icon: LucideIcon;
  /** On the phone's bottom bar itself. The others open from More. */
  onBar?: boolean;
}

/** The tab the remote opens on, and the one the bare address stands for. */
export const FIRST_TAB = 'today';

// Every tab, always. Chores/Lists/Notes/Meals/Photos used to be hidden until
// the matching module existed, which made a fresh install look like those
// features were not included; Lists now works from the start, and the others
// open on a TabNotSetUp panel explaining the gap.
/**
 * The remote's tabs in order. A phone's bottom bar has room for six, so it
 * shows Today, Control and the three a family opens most, and More, which
 * holds the rest and Settings. The wide window's side list has room for all nine.
 */
export const REMOTE_TABS: RemoteTab[] = [
  { id: 'today', labelKey: 'tabs.today', icon: Sun, onBar: true },
  { id: 'control', labelKey: 'tabs.control', icon: Server, onBar: true },
  { id: 'calendar', labelKey: 'tabs.calendar', icon: Calendar, onBar: true },
  { id: 'chores', labelKey: 'tabs.chores', icon: CircleCheck, onBar: true },
  { id: 'lists', labelKey: 'tabs.lists', icon: List, onBar: true },
  { id: 'meals', labelKey: 'tabs.meals', icon: UtensilsCrossed },
  { id: 'notes', labelKey: 'tabs.notes', icon: NoteIcon },
  { id: 'timers', labelKey: 'tabs.timers', icon: Clock },
  { id: 'photos', labelKey: 'tabs.photos', icon: ImageIcon },
];

/**
 * The tab an address opens on: the one `?tab=` names, Control for
 * `?settings=1` (back from typing the password for Settings, which is there),
 * and Today for anything else.
 */
export function tabForAddress(asked: { tab?: string | string[]; settings?: string | string[] }): string {
  if (asked.settings !== undefined) return 'control';
  return typeof asked.tab === 'string' && REMOTE_TABS.some((tab) => tab.id === asked.tab) ? asked.tab : FIRST_TAB;
}

/**
 * `?tab=tomorrow` is Today on its other day: what a tap on an evening
 * summary opens (`SCHEDULE_TABS`). A notification can name a tab and nothing
 * more, so the day is a tab's name there.
 */
export const TOMORROW_TAB = 'tomorrow';
export const opensOnTomorrow = (asked: { tab?: string | string[] }): boolean => asked.tab === TOMORROW_TAB;

/**
 * Whether a tab is on this hub at all. A family page whose wall modules are
 * all left out by the hub's modules file (`module-manifest.ts`) has no tab;
 * every other tab is always there.
 */
export function tabOffered(manifest: ModuleManifest | null, tabId: string): boolean {
  return !(tabId in FAMILY_TAB_PAGES) || familyPageOffered(manifest, FAMILY_TAB_PAGES[tabId]!);
}
const FAMILY_TAB_PAGES: Record<string, FamilyPage> = { chores: 'chores', meals: 'meals', notes: 'notes', lists: 'lists' };

export const BAR_TABS: readonly RemoteTab[] = REMOTE_TABS.filter((tab) => tab.onBar);
/** What More holds, in the order its sheet draws them. */
export const MORE_TABS: readonly RemoteTab[] = REMOTE_TABS.filter((tab) => !tab.onBar);
export const MORE_ICON: LucideIcon = LayoutGrid;
