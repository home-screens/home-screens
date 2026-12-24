import type { ChoreCompletion, ChoreDefinition } from '@/types/config';
import type { BonusItem } from './chore-bonus';

/**
 * What finished chores paid.
 *
 * A finished entry keeps the tickets it paid (`paid`), because a chore can be
 * worth something else tomorrow and be gone the day after. An un-tick takes
 * back exactly that, and the ticket history and every total add up exactly
 * that, so they always agree with the balance.
 *
 * Entries saved before that was recorded paid whatever the chore was worth.
 * They read as the chore's value now, and are given their own amount the
 * moment that value changes or the chore goes (`stampChoreHistory`).
 */

type PaidChore = Pick<ChoreDefinition, 'id' | 'points'>;

/** The tickets one entry paid: nothing for a "not today", null when the entry does not say and its chore is gone. */
export function completionTickets(completion: ChoreCompletion, chore: Pick<ChoreDefinition, 'points'> | undefined): number | null {
  if (completion.status) return 0;
  return completion.paid ?? (chore ? chore.points ?? 0 : null);
}

/**
 * What finishing `chore` on `date` paid this person, for the line that says
 * so. A chore put back and done again the same day has two entries, and the
 * line is about the newer one. The chore's own value until there is an entry.
 */
export function ticketsPaidOn(
  chore: PaidChore,
  memberId: string,
  date: string,
  completions: readonly ChoreCompletion[],
): number {
  const entry = [...completions].reverse().find((c) => c.choreId === chore.id && c.memberId === memberId && c.date === date && !c.status);
  return entry?.paid ?? chore.points;
}

/**
 * The value a chore's line prints when it can stand for several people: what
 * it paid once each of them has finished it, and what it is worth now while
 * somebody still has it to do. `paid` has one entry a person, undefined for
 * one who is not done. A price change halfway through can leave people paid
 * different amounts; no one of them is the line's, so it says the value now.
 */
export function lineTickets(points: number, paid: readonly (number | undefined)[]): number {
  const first = paid[0];
  return first !== undefined && paid.every((p) => p === first) ? first : points;
}

/** `lineTickets` for a bonus chore, which can have been finished on an earlier day this week: undefined while it is still open to someone. */
export function bonusTicketsPaid(
  { chore, grab, eligibleIds, doneOn }: Pick<BonusItem, 'chore' | 'grab' | 'eligibleIds' | 'doneOn'>,
  completions: readonly ChoreCompletion[],
): number | undefined {
  if (grab) return grab.status === 'done' ? ticketsPaidOn(chore, grab.memberId, grab.date, completions) : undefined;
  if (!eligibleIds.every((id) => doneOn[id] !== undefined)) return undefined;
  return lineTickets(chore.points, eligibleIds.map((id) => ticketsPaidOn(chore, id, doneOn[id], completions)));
}

/** Every ticket `memberId` earned from chores on `dates`, regular and bonus alike. */
export function ticketsEarned(
  chores: readonly PaidChore[],
  memberId: string,
  dates: readonly string[],
  completions: readonly ChoreCompletion[],
): number {
  const byId = new Map(chores.map((c) => [c.id, c]));
  const days = new Set(dates);
  let earned = 0;
  for (const c of completions) {
    if (c.memberId === memberId && days.has(c.date)) earned += completionTickets(c, byId.get(c.choreId)) ?? 0;
  }
  return earned;
}

/**
 * The entries as they must stand when the chore list changes from `before` to
 * `after`: one that does not say what it paid, for a chore that is now worth
 * something else or is gone, gets the value the chore had until now. Hands
 * back the very `completions` it was given when there is nothing to write down.
 */
function stampPaidTickets(
  completions: ChoreCompletion[],
  before: readonly PaidChore[],
  after: readonly PaidChore[],
): ChoreCompletion[] {
  const next = new Map(after.map((c) => [c.id, c.points ?? 0]));
  const changed = new Map(before.filter((c) => next.get(c.id) !== (c.points ?? 0)).map((c) => [c.id, c.points ?? 0]));
  const due = (c: ChoreCompletion | null) => !!c && !c.status && c.paid === undefined && changed.has(c.choreId);
  if (!completions.some(due)) return completions;
  return completions.map((c) => (due(c) ? { ...c, paid: changed.get(c.choreId) } : c));
}

/**
 * `stampPaidTickets` for the two saved files: the history as it must stand
 * when the chore file goes from `before` to `after`. Whatever takes a chore
 * off the list or changes its value (a save, a person removed, a restore)
 * runs its history through this and commits both together. The very history it
 * was given when there is nothing to write down.
 */
export function stampChoreHistory<T extends { completions?: unknown }>(
  history: T,
  before: { chores?: unknown },
  after: { chores?: unknown },
): T {
  if (!Array.isArray(history.completions) || !Array.isArray(before.chores) || !Array.isArray(after.chores)) return history;
  // A file edited by hand or half written can hold a row that is no chore, or
  // no entry. Writing down amounts never stops the change it goes along with.
  const rows = (list: unknown[]) => list.filter((row): row is PaidChore => !!row && typeof row === 'object');
  const completions = stampPaidTickets(history.completions, rows(before.chores), rows(after.chores));
  return completions === history.completions ? history : { ...history, completions };
}
