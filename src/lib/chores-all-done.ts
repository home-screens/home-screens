/** "Everybody is done": who has finished today, and whether the family's phones were told yet. */
import { buildCompletionSet, tallyChores } from './chore-assignments';
import { readCompletions } from './chore-completion-data';
import { readChoreData } from './chore-data';
import { withFamilyData } from './family-api';
import { readFamilyData } from './family-data';
import { createJsonStore } from './json-store';

/** In a file, so a restart in the evening does not say it a second time. */
const store = createJsonStore<{ allDoneOn: string | null }>({ path: 'data/phone-news.json', defaultValue: { allDoneOn: null } });

/** The names of everybody who had chores on `date`, or null while any is still to do or nobody had one. */
export async function everybodyDone(date: string): Promise<string[] | null> {
  const [family, { chores }, { completions }] = await withFamilyData(() => Promise.all([readFamilyData(), readChoreData(), readCompletions()]));
  const people = tallyChores(family.members, chores, date, buildCompletionSet(completions), family.groups ?? []);
  if (people.length === 0 || people.some(({ done, owed }) => done < owed)) return null;
  return people.map(({ member }) => member.name);
}

/** True for the first caller on `date` and nobody after, however often a chore is unticked and ticked again. */
export async function claimAllDone(date: string): Promise<boolean> {
  let first = false;
  await store.updateAtomic((said) => {
    first = said.allDoneOn !== date;
    return first ? { allDoneOn: date } : said;
  });
  return first;
}

/** Nobody heard it after all, so it may be said again on `date`. */
export async function giveBackAllDone(date: string): Promise<void> {
  await store.updateAtomic((said) => (said.allDoneOn === date ? { allDoneOn: null } : said));
}
