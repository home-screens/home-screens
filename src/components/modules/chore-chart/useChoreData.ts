'use client';

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import type { FamilyGroup, FamilyMember } from '@/types/family';
import type { ChoreDefinition, ChoreCompletion, ChoreGrab, ChoreSettings } from '@/types/config';
import { countsSinceReset, readChoreSettings, resetViewDay, resolveBonusFor, type BonusItem, type BonusMarks } from '@/lib/chore-bonus';
import { choreMarksOf, postChoreMarks, postChoreToggle, type ChoreMarks, type ChoreWriteOutcome } from '@/lib/chore-client';
import { useFamilyData } from '@/hooks/useFamilyData';
import { useFetchData } from '@/hooks/useFetchData';
import type { FetchError } from '@/lib/fetch-error';
import { displayFetch } from '@/lib/display-fetch';
import { displayCache } from '@/lib/display-cache';
import { choresUrl, choresDataUrl, rewardsUrl, FETCH_KEY_REGISTRY } from '@/lib/fetch-keys';
import type { RewardRedemption, RewardDefinition } from '@/lib/reward-data';
import type { RewardRequest } from '@/lib/reward-requests';
import {
  type ResolvedAssignment,
  type MemberStats,
  type WeekDayData,
  buildCompletionSet,
  getWeekDatesFor,
  resolveAssignmentsFor,
  computeStreak,
  countWeekAssignments,
  isDayFullyComplete,
} from './types';
import { choresOwedBy } from '@/lib/chore-assignments';
import { getLocalizedDayNames } from '@/lib/meal-constants';
import { useFormattingLocale, useTranslate } from '@/i18n';
import { grownUpFetch } from '@/lib/grown-up-client';
import { isoDateInTZ } from '@/lib/timezone';
import { bonusTicketsPaid, ticketsEarned, ticketsPaidOn } from '@/lib/chore-tickets';
import { planChoreToggle, readOverspentNotice, type OverspentNotice } from '@/lib/chore-toggle';
import { localDateFromIso } from '@/lib/iso-date';

const EMPTY_REDEMPTIONS: RewardRedemption[] = [];
const EMPTY_GOALS: Record<string, string> = {};
const NO_REQUESTS: RewardRequest[] = [];

/** How long the overspent message stays on the wall before it clears itself. */
const OVERSPENT_NOTICE_MS = 12_000;

/** Display-only settings accepted by useChoreData: no members/chores,
 *  those are fetched separately from /api/family and /api/chores/data. */
export interface ChoreDataConfig {
  weekStartDay: 'sunday' | 'monday';
  showPoints: boolean;
  showStreaks: boolean;
  showTimeOfDay: boolean;
  accentColor: string;
}

interface ChoresResponse {
  completions: ChoreCompletion[];
  grabs?: ChoreGrab[];
  bonusResets?: Record<string, string>;
  /** The hub's calendar day. */
  today?: string;
}

interface ChoreDataResponse {
  chores: ChoreDefinition[];
  settings?: unknown;
}

interface RewardsResponse {
  rewards?: RewardDefinition[];
  balances: Record<string, number>;
  redemptions?: RewardRedemption[];
  /** Each person's reward to save toward, by member id; absent until someone picks one. */
  goals?: Record<string, string>;
  /** The household asks a grown-up before a reward is taken. */
  askFirst?: boolean;
  /** What has been asked for; the tickets of a waiting one are off the balance already. */
  requests?: RewardRequest[];
}

interface ChoreDataState {
  members: FamilyMember[];
  /** Family groups, which a chore's `assigneeGroupIds` are resolved against. */
  groups: FamilyGroup[];
  chores: ChoreDefinition[];
  rewards: RewardDefinition[];
  /** Each person's reward to save toward, by member id (`{}` when nobody is saving). */
  goals: Record<string, string>;
  askFirst: boolean;
  /** Rewards asked for (`waitingRequestFor` finds one person's). */
  rewardRequests: RewardRequest[];
  todayAssignments: ResolvedAssignment[];
  completionSet: Set<string>;
  memberStats: Map<string, MemberStats>;
  weekData: WeekDayData[];
  recentRedemptions: RewardRedemption[];
  /** Every redemption the server still holds (it purges at 90 days), for the store's feed. */
  allRedemptions: RewardRedemption[];
  isLoading: boolean;
  /** The rewards fetch has neither landed nor failed. Kept apart from
   *  `isLoading` because only the reward history cannot draw without it. */
  rewardsLoading: boolean;
  /** Set only while there are no rewards to show at all, like `error`. */
  rewardsError: FetchError | null;
  /** Set only while a source has no data at all; a failed refresh of good data is not an error here. */
  error: FetchError | null;
  /** Resolves with whether the hub took it, and why not when it refused (a bonus chore someone else has). */
  toggleComplete: (choreId: string, memberId: string) => Promise<ChoreWriteOutcome>;
  /** Today's bonus chores, each with who can do it and where it stands. They never count toward anything. */
  todayBonus: BonusItem[];
  /** The hub's calendar day (the screen's own until the hub answers), as `YYYY-MM-DD`. */
  today: string;
  /** Whether `today` is the hub's yet. A date header waits for it rather than naming the screen's own day first. */
  todayKnown: boolean;
  /** The lists bonus chores are resolved from, for questions like "is this person at the grab limit?". */
  bonusMarks: BonusMarks;
  choreSettings: ChoreSettings;
  /** Grab an up-for-grabs chore for someone, or let their grab go. */
  grabChore: (choreId: string, memberId: string, action: 'grab' | 'let-go') => Promise<ChoreWriteOutcome>;
  /** An un-tick that took someone below zero tickets, until it clears itself. */
  overspentNotice: OverspentNotice | null;
  /**
   * The server's answer to a redeem. Published here, not kept in the store
   * that asked, so every view of this data (and the next poll of chores, which
   * rebuilds the balances) sees the tickets as spent.
   */
  applyRedemption: (result: RedemptionResult) => void;
}

export type { ChoreWriteOutcome } from '@/lib/chore-client';

export interface RedemptionResult {
  balances?: Record<string, number>;
  redemptions?: RewardRedemption[];
  /** Every goal after the redeem: the one for this reward is gone. */
  goals?: Record<string, string>;
  requests?: RewardRequest[];
}

/** `timezone` is the display's household zone; it only covers the first paint (see `today`). */
export function useChoreData(config: ChoreDataConfig, timezone: string | undefined): ChoreDataState {
  // TTLs come from the shared registry so the prefetch system and the hook
  // stay in lockstep (see fetch-keys.ts). On a wall the heartbeat decides when
  // the chores and rewards are read (within a beat of a change); the 5s poll
  // is for places without one, like the editor's canvas.
  const choreChartTtl = FETCH_KEY_REGISTRY['chore-chart']?.ttlMs ?? 5_000;
  const formattingLocale = useFormattingLocale();
  const tCore = useTranslate('core');
  const dayNames = useMemo(() => getLocalizedDayNames(formattingLocale, 'short'), [formattingLocale]);
  const [fetchedCompletions, completionsError] = useFetchData<ChoresResponse>(choresUrl(), choreChartTtl);
  const [fetchedChoreData, choreDataError] = useFetchData<ChoreDataResponse>(choresDataUrl(), 60_000);
  const [fetchedRewards, rewardsFetchError] = useFetchData<RewardsResponse>(rewardsUrl(), choreChartTtl);
  const [completions, setCompletions] = useState<ChoreCompletion[]>([]);
  const [grabs, setGrabs] = useState<ChoreGrab[]>([]);
  const [bonusResets, setBonusResets] = useState<Record<string, string>>({});
  // A write's answer reaches this through `displayCache.replace` (see
  // `publishRewards`), which also retires any poll that was already out.
  const rewards = fetchedRewards;
  const [overspentNotice, setOverspentNotice] = useState<OverspentNotice | null>(null);

  const { members, groups, loading: familyLoading, loaded: familyLoaded, error: familyError } = useFamilyData();
  const chores = useMemo(() => fetchedChoreData?.chores ?? [], [fetchedChoreData]);
  const choreSettings = useMemo(() => readChoreSettings(fetchedChoreData?.settings), [fetchedChoreData]);

  // Whether the marks on screen are the fetched ones. The copy below lands an
  // effect after the fetch, so for one render the chores are there and the
  // ticks are not: a chart reading that render saw everyone at zero and then,
  // a beat later, "finishing". Loading covers that beat.
  const [marksApplied, setMarksApplied] = useState(false);
  useEffect(() => {
    if (!fetchedCompletions) return;
    setCompletions(fetchedCompletions.completions ?? []);
    setGrabs(fetchedCompletions.grabs ?? []);
    setBonusResets(fetchedCompletions.bonusResets ?? {});
    setMarksApplied(true);
  }, [fetchedCompletions]);

  const isLoading = (!fetchedCompletions && !completionsError) || (fetchedCompletions ? !marksApplied : false) || (!fetchedChoreData && !choreDataError) || familyLoading;
  // Only a source with nothing to show counts. A failed refresh keeps the
  // last good data, and the chart keeps drawing it.
  const error = (fetchedCompletions ? null : completionsError)
    ?? (fetchedChoreData ? null : choreDataError)
    ?? (familyLoaded ? null : familyError);

  const rewardsLoading = !rewards && !rewardsFetchError;
  const rewardsError = rewards ? null : rewardsFetchError;

  const completionSet = useMemo(() => buildCompletionSet(completions), [completions]);
  // Today is the hub's calendar day once it has said so, as on the phone: a
  // display-only Pi on another clock or time zone must not draw, grab or tick
  // a different day. Its own clock, read in the household's zone, covers the
  // first paint.
  const today = fetchedCompletions?.today ?? isoDateInTZ(new Date(), timezone);

  const bonusMarks = useMemo<BonusMarks>(() => ({ completions, grabs, bonusResets }), [completions, grabs, bonusResets]);
  const todayBonus = useMemo(
    // The wall and the card are kid-facing: a put-back chore done on an
    // earlier day waits for a grown-up out of sight.
    () => resolveBonusFor(chores, members, today, bonusMarks, groups, choreSettings, today)
      .filter((item) => !item.waiting)
      .map((item) => ({ ...item, paid: bonusTicketsPaid(item, completions) })),
    [chores, members, bonusMarks, completions, groups, choreSettings, today],
  );

  const todayAssignments = useMemo(
    () => resolveAssignmentsFor(chores, members, today, completionSet, groups)
      .map((a) => (a.isCompleted ? { ...a, paid: ticketsPaidOn(a.chore, a.memberId, today, completions) } : a)),
    [chores, members, completions, completionSet, groups, today],
  );

  // Per-member stats (streaks computed client-side with config context)
  const memberStats = useMemo(() => {
    const stats = new Map<string, MemberStats>();
    const weekDates = getWeekDatesFor(localDateFromIso(today), config.weekStartDay);

    for (const member of members) {
      const myAssignments = todayAssignments.filter((a) => a.memberId === member.id && !a.isSkipped);
      const completed = myAssignments.filter((a) => a.isCompleted).length;
      const total = myAssignments.length;

      const streak = computeStreak(chores, member.id, today, completionSet, groups);

      stats.set(member.id, {
        total,
        completed,
        percentage: total > 0 ? Math.round((completed / total) * 100) : 0,
        streak,
        weeklyPoints: ticketsEarned(chores, member.id, weekDates, completions),
        todayPoints: ticketsEarned(chores, member.id, [today], completions),
        rewardBalance: rewards?.balances?.[member.id] ?? 0,
        weekAssigned: countWeekAssignments(chores, member.id, weekDates, groups),
      });
    }

    return stats;
  }, [members, groups, chores, todayAssignments, completionSet, completions, config.weekStartDay, rewards, today]);

  // Week data for star chart, aligned to configured week start day
  const weekData = useMemo(() => {
    const days: WeekDayData[] = [];
    const weekDates = getWeekDatesFor(localDateFromIso(today), config.weekStartDay);

    for (const date of weekDates) {
      const dayOfWeek = localDateFromIso(date).getDay();

      const memberStars: Record<string, boolean> = {};
      const memberAssigned: Record<string, boolean> = {};

      for (const member of members) {
        // A star is earned when ALL assigned chores for that day are completed
        memberStars[member.id] = isDayFullyComplete(chores, member.id, date, completionSet, groups);
        // A day where everything was marked "not today" is no day at all:
        // neither a star nor a miss.
        memberAssigned[member.id] = choresOwedBy(chores, member.id, date, completionSet, groups).length > 0;
      }

      days.push({
        date,
        dayName: dayNames[dayOfWeek],
        dayIndex: dayOfWeek,
        isToday: date === today,
        memberStars,
        memberAssigned,
      });
    }

    return days;
  }, [members, groups, chores, completionSet, config.weekStartDay, dayNames, today]);

  // Server truth from a write we made ourselves, published the way every
  // write's answer is: every card on this screen shows it at once, a poll
  // that was already out cannot land on top of it, and the next answer counts
  // as new even when its bytes match the last one fetched.
  const publishRewards = useCallback((next: RewardsResponse) => {
    displayCache.replace(rewardsUrl(), next, choreChartTtl);
  }, [choreChartTtl]);

  const latestRewards = useRef<RewardsResponse | null>(null);
  useEffect(() => { latestRewards.current = rewards ?? null; }, [rewards]);

  // The same for the lists a chore write answers with, laid over the latest
  // chores answer so its day and settings stay. Before the first answer there
  // is nothing to lay them over (and no tap: the chart waits for the hub's day).
  const latestChores = useRef<ChoresResponse | null>(null);
  useEffect(() => { latestChores.current = fetchedCompletions ?? null; }, [fetchedCompletions]);
  const publishMarks = useCallback((marks: Partial<ChoresResponse>) => {
    const current = latestChores.current;
    if (current) displayCache.replace(choresUrl(), { ...current, ...marks }, choreChartTtl);
  }, [choreChartTtl]);
  const applyRedemption = useCallback((result: RedemptionResult) => {
    const current = latestRewards.current;
    publishRewards({
      rewards: current?.rewards,
      balances: result.balances ?? current?.balances ?? {},
      redemptions: result.redemptions ?? current?.redemptions,
      goals: result.goals ?? current?.goals,
      askFirst: current?.askFirst,
      requests: result.requests ?? current?.requests,
    });
  }, [publishRewards]);

  // What a write answered with, or what the screen had before it: a refusal
  // answers with the lists as they stand, so the wall shows who has the chore
  // at once, not at the next poll; without them (an older hub, a broken
  // body, a hub out of reach, a grown-up pad closed unanswered) the screen
  // goes back to the newest chores read. Not to the lists from before the tap:
  // a write can stay out for as long as the pad is up, and a read that landed
  // meanwhile (someone else's tick) is not read again while the hub's copy
  // stays the same, so putting the older lists back would hide it until the
  // next change. The lists from before the tap only cover a tap made before
  // any read.
  const applyMarks = useCallback((marks: ChoreMarks | null, completionsBefore: ChoreCompletion[], grabsBefore: ChoreGrab[]) => {
    const read = latestChores.current;
    setCompletions(marks?.completions ?? read?.completions ?? completionsBefore);
    setGrabs(marks?.grabs ?? read?.grabs ?? grabsBefore);
    if (marks?.bonusResets) setBonusResets(marks.bonusResets);
    if (marks) publishMarks(marks);
  }, [publishMarks]);

  const toggleComplete = useCallback(async (choreId: string, memberId: string): Promise<ChoreWriteOutcome> => {
    // One plan drives both the optimistic update and the direction the server
    // is told, so the screen and the request can never disagree. It is worked
    // out here rather than inside a state updater: React may run an updater
    // during the next render instead of at the call, and the direction has to
    // be known now, for the request going out on this line.
    const snapshot = completions;
    const chore = chores.find((c) => c.id === choreId);
    const plan = planChoreToggle(snapshot, choreId, memberId, today, (c) => !chore || countsSinceReset(chore, c, bonusResets, resetViewDay(today, today)));

    setCompletions(plan.completions);

    // Unticking takes tickets back, so it may need the grown-up code; a pad
    // left unanswered comes back as an unsaved write and the tick stays.
    const fetcher = plan.direction === 'uncomplete'
      ? grownUpFetch(displayFetch, tCore('grownUp.why.untick', { chore: chore?.name ?? '', member: members.find((m) => m.id === memberId)?.name ?? '' }))
      : displayFetch;
    const outcome = await postChoreToggle(fetcher, { choreId, memberId, date: today, direction: plan.direction });
    if (!outcome.ok) {
      applyMarks(outcome.refused ? outcome.marks : null, snapshot, grabs);
      return outcome;
    }
    const { answer } = outcome;
    applyMarks(choreMarksOf(answer), snapshot, grabs);
    // Update rewards from the POST response so ticket balances reflect the
    // new credit/debit instantly, without waiting for the next rewards read.
    if (answer.rewards) publishRewards(answer.rewards);
    // Un-ticking takes the tickets back, and they may already be spent. The
    // screen says so rather than leaving a kid to find a negative balance
    // later with nothing to explain it.
    setOverspentNotice(readOverspentNotice(answer.overspent, members));
    return outcome;
  }, [publishRewards, members, completions, chores, bonusResets, grabs, applyMarks, today, tCore]);

  const grabChore = useCallback(async (choreId: string, memberId: string, action: 'grab' | 'let-go'): Promise<ChoreWriteOutcome> => {
    const snapshot = grabs;
    setGrabs(action === 'grab'
      ? [...snapshot.filter((g) => g.choreId !== choreId), { choreId, memberId, date: today }]
      : snapshot.filter((g) => !(g.choreId === choreId && g.memberId === memberId)));
    const outcome = await postChoreMarks(displayFetch, { kind: 'grab', choreId, memberId, action });
    applyMarks(outcome.ok ? choreMarksOf(outcome.answer) : outcome.refused ? outcome.marks : null, completions, snapshot);
    return outcome;
  }, [grabs, completions, applyMarks, today]);

  // The notice is a passing message, not a state of the world: it clears
  // itself so a wall display is not left holding it for the rest of the day.
  useEffect(() => {
    if (!overspentNotice) return;
    const id = setTimeout(() => setOverspentNotice(null), OVERSPENT_NOTICE_MS);
    return () => clearTimeout(id);
  }, [overspentNotice]);

  const recentRedemptions = useMemo(() => {
    const list = rewards?.redemptions;
    if (!list || list.length === 0) return [];
    const cutoff = Date.now() - 5 * 60_000;
    return list.filter((r) => new Date(r.redeemedAt).getTime() >= cutoff);
  }, [rewards]);

  return {
    members,
    groups,
    chores,
    rewards: rewards?.rewards ?? [],
    goals: rewards?.goals ?? EMPTY_GOALS,
    askFirst: rewards?.askFirst === true,
    rewardRequests: rewards?.requests ?? NO_REQUESTS,
    todayAssignments,
    completionSet,
    memberStats,
    weekData,
    recentRedemptions,
    allRedemptions: rewards?.redemptions ?? EMPTY_REDEMPTIONS,
    isLoading,
    rewardsLoading,
    rewardsError,
    error,
    toggleComplete,
    todayBonus,
    today,
    todayKnown: typeof fetchedCompletions?.today === 'string',
    bonusMarks,
    choreSettings,
    grabChore,
    overspentNotice,
    applyRedemption,
  };
}
