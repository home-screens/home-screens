import type { RewardAdjustment, RewardRedemption } from './reward-data';
import type { ChoreCompletion, ChoreDefinition } from '@/types/config';
import { completionTickets } from './chore-tickets';
import { sortRedemptionsNewestFirst } from './reward-rules';
import { waitingRequests, type RewardRequest } from './reward-requests';
import { isoDateInTZ } from './timezone';
import { isoDaysBetween } from './iso-date';

/**
 * How a family's redemptions are read back on the wall: split by how long ago
 * they happened, and summed up for the totals tiles. The card chart, the three
 * full-screen history views and the store's own history all list the same
 * rows, so the grouping and the sums live here rather than in any one of them.
 */

export type RedemptionBucket = 'today' | 'yesterday' | 'thisWeek' | 'earlier';

const REDEMPTION_BUCKETS: readonly RedemptionBucket[] = ['today', 'yesterday', 'thisWeek', 'earlier'];

export interface RedemptionGroup {
  bucket: RedemptionBucket;
  redemptions: RewardRedemption[];
}

/**
 * Whole calendar days between a redemption and now, counted on the
 * household's calendar (`timeZone`; the machine's own without one). Calendar
 * days, not 24-hour spans: something redeemed at 9pm is "yesterday" at 7am.
 */
function daysAgo(redeemedAt: string, now: Date, timeZone?: string): number | null {
  const at = new Date(redeemedAt);
  if (Number.isNaN(at.getTime())) return null;
  return isoDaysBetween(isoDateInTZ(at, timeZone), isoDateInTZ(now, timeZone));
}

function bucketFor(days: number | null): RedemptionBucket {
  // A row that cannot be dated, or one stamped in the future by a clock that
  // was wrong, still has to land somewhere it can be seen.
  if (days === null) return 'earlier';
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  return days < 7 ? 'thisWeek' : 'earlier';
}

/**
 * Newest first, split into the buckets that have anything in them, in order.
 * `now` is a real instant; `timeZone` is the household's, so the wall and the
 * phone agree on which evening counts as today.
 */
export function groupRedemptionsByDay(redemptions: readonly RewardRedemption[], now: Date, timeZone?: string): RedemptionGroup[] {
  const byBucket = new Map<RedemptionBucket, RewardRedemption[]>();
  for (const redemption of sortRedemptionsNewestFirst(redemptions)) {
    const bucket = bucketFor(daysAgo(redemption.redeemedAt, now, timeZone));
    const list = byBucket.get(bucket);
    if (list) list.push(redemption);
    else byBucket.set(bucket, [redemption]);
  }
  return REDEMPTION_BUCKETS.flatMap((bucket) => {
    const list = byBucket.get(bucket);
    return list ? [{ bucket, redemptions: list }] : [];
  });
}

export interface RedemptionSummary {
  ticketsSpent: number;
  count: number;
  /** The reward redeemed most often. A tie goes to the one redeemed most recently. */
  favorite: { rewardName: string; count: number } | null;
}

/** How many days the totals tiles look back. */
export const SUMMARY_DAYS = 30;

/** Totals over the last `days` household calendar days, today included. */
export function summarizeRedemptions(
  redemptions: readonly RewardRedemption[],
  now: Date,
  days = SUMMARY_DAYS,
  timeZone?: string,
): RedemptionSummary {
  const recent = sortRedemptionsNewestFirst(redemptions).filter((r) => {
    const ago = daysAgo(r.redeemedAt, now, timeZone);
    return ago !== null && ago < days;
  });
  // Counted by name, not id: a reward that was deleted and made again is the
  // same treat to the family. Map order is newest first, which settles ties.
  const counts = new Map<string, number>();
  for (const r of recent) counts.set(r.rewardName, (counts.get(r.rewardName) ?? 0) + 1);
  let favorite: RedemptionSummary['favorite'] = null;
  for (const [rewardName, count] of counts) {
    if (!favorite || count > favorite.count) favorite = { rewardName, count };
  }
  return { ticketsSpent: recent.reduce((sum, r) => sum + r.cost, 0), count: recent.length, favorite };
}

// ── The ticket ledger ────────────────────────────────────────────────

/**
 * One move of tickets for one person, as the phone's Tickets feed lists it.
 * Earned rows come from the completions, spent rows from the redemptions,
 * adjusted rows from the hand adjustments and asked rows from the tickets a
 * request is holding, so the feed adds up to the balance without a second
 * copy of any of them. An asked row turns into a spent one, or goes, with the
 * grown-up's answer.
 */
export interface TicketLedgerRow {
  id: string;
  kind: 'earned' | 'spent' | 'adjusted' | 'asked';
  /**
   * The change. Null on a chore that was removed before completions kept what
   * they paid: the entry says it was done, and nothing says for how much.
   */
  delta: number | null;
  /**
   * The chore's or reward's name, or the grown-up's reason. Null when there
   * is nothing to say (a removed chore, a quick +1 with no reason); the
   * surface words those itself.
   */
  title: string | null;
  /** The chore was a bonus chore, so the row can say so. */
  bonus?: boolean;
  /** The household day it happened on, `YYYY-MM-DD`. */
  date: string;
  /** The instant, when one was recorded. Completions saved before timestamps have only a day. */
  at?: string;
}

export interface TicketLedgerSources {
  memberId: string;
  completions: readonly ChoreCompletion[];
  chores: readonly ChoreDefinition[];
  redemptions: readonly RewardRedemption[];
  adjustments: readonly RewardAdjustment[];
  requests?: readonly RewardRequest[];
  timeZone?: string;
}

/** A sortable instant: the recorded one, or midday of the day for a row that only has a day. */
function sortKey(row: TicketLedgerRow): number {
  const ms = row.at ? new Date(row.at).getTime() : new Date(`${row.date}T12:00:00Z`).getTime();
  return Number.isNaN(ms) ? -Infinity : ms;
}

/** A row's household day from its instant, or null when the instant cannot be read. */
function dayOf(at: string, timeZone?: string): string | null {
  const instant = new Date(at);
  return Number.isNaN(instant.getTime()) ? null : isoDateInTZ(instant, timeZone);
}

/**
 * Every ticket move for one person, newest first. A completion that was
 * skipped ("not today") moved nothing and is left out, as is one that paid
 * nothing: a row that says +0 is noise. Every row says what was paid at the
 * time, not what the chore is worth now. An old completion that does not say,
 * of a chore that no longer exists, is kept with no number, so the feed still
 * shows the day was done. A row whose instant cannot be read sorts last rather than
 * scrambling the rest, as `sortRedemptionsNewestFirst` does.
 */
export function buildTicketLedger(sources: TicketLedgerSources): TicketLedgerRow[] {
  const { memberId, timeZone } = sources;
  const choresById = new Map(sources.chores.map((chore) => [chore.id, chore]));
  const rows: TicketLedgerRow[] = [];
  // A bonus chore put back and done again the same day is two entries for one
  // chore and one day. Later ones are numbered, so the first keeps its id.
  const timesThatDay = new Map<string, number>();

  for (const completion of sources.completions) {
    if (completion.memberId !== memberId || completion.status === 'skipped') continue;
    const chore = choresById.get(completion.choreId);
    const paid = completionTickets(completion, chore);
    if (paid !== null && paid <= 0) continue;
    const id = `earned:${completion.choreId}:${completion.date}`;
    const times = (timesThatDay.get(id) ?? 0) + 1;
    timesThatDay.set(id, times);
    rows.push({
      id: times > 1 ? `${id}:${times}` : id,
      kind: 'earned',
      delta: paid,
      title: chore ? chore.name : null,
      ...(chore?.bonus ? { bonus: true } : {}),
      date: completion.date,
      ...(completion.at ? { at: completion.at } : {}),
    });
  }

  for (const redemption of sources.redemptions) {
    if (redemption.memberId !== memberId) continue;
    rows.push({
      id: `spent:${redemption.id}`,
      kind: 'spent',
      delta: -redemption.cost,
      title: redemption.rewardName,
      date: dayOf(redemption.redeemedAt, timeZone) ?? '',
      at: redemption.redeemedAt,
    });
  }

  for (const adjustment of sources.adjustments) {
    if (adjustment.memberId !== memberId || adjustment.delta === 0) continue;
    rows.push({
      id: `adjusted:${adjustment.id}`,
      kind: 'adjusted',
      delta: adjustment.delta,
      title: adjustment.reason ?? null,
      date: dayOf(adjustment.at, timeZone) ?? '',
      at: adjustment.at,
    });
  }

  for (const request of waitingRequests(sources.requests)) {
    if (request.memberId !== memberId) continue;
    rows.push({
      id: `asked:${request.id}`,
      kind: 'asked',
      delta: -request.cost,
      title: request.rewardName,
      date: dayOf(request.askedAt, timeZone) ?? '',
      at: request.askedAt,
    });
  }

  return rows.sort((a, b) => {
    const am = sortKey(a);
    const bm = sortKey(b);
    return am === bm ? 0 : bm > am ? 1 : -1;
  });
}

export interface TicketLedgerSummary {
  earned: number;
  spent: number;
  /** Net of the hand adjustments: a +5 and a -1 is +4. */
  adjusted: number;
}

/** Totals over the last `days` household calendar days, today included. */
export function summarizeTicketLedger(
  rows: readonly TicketLedgerRow[],
  now: Date,
  days = SUMMARY_DAYS,
  timeZone?: string,
): TicketLedgerSummary {
  const today = isoDateInTZ(now, timeZone);
  const summary: TicketLedgerSummary = { earned: 0, spent: 0, adjusted: 0 };
  for (const row of rows) {
    if (row.delta === null) continue;
    const ago = isoDaysBetween(row.date, today);
    if (ago === null || ago < 0 || ago >= days) continue;
    if (row.kind === 'earned') summary.earned += row.delta;
    else if (row.kind === 'spent') summary.spent += -row.delta;
    // Held tickets are not spent yet, and may come back.
    else if (row.kind === 'adjusted') summary.adjusted += row.delta;
  }
  return summary;
}

export interface TicketLedgerGroup {
  bucket: RedemptionBucket;
  rows: TicketLedgerRow[];
}

/** The ledger split into the same day buckets the redemption feeds use. Rows are expected newest first. */
export function groupTicketLedgerByDay(rows: readonly TicketLedgerRow[], now: Date, timeZone?: string): TicketLedgerGroup[] {
  const today = isoDateInTZ(now, timeZone);
  const byBucket = new Map<RedemptionBucket, TicketLedgerRow[]>();
  for (const row of rows) {
    const bucket = bucketFor(isoDaysBetween(row.date, today));
    const list = byBucket.get(bucket);
    if (list) list.push(row);
    else byBucket.set(bucket, [row]);
  }
  return REDEMPTION_BUCKETS.flatMap((bucket) => {
    const list = byBucket.get(bucket);
    return list ? [{ bucket, rows: list }] : [];
  });
}
