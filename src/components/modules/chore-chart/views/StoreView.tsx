'use client';

import { useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { ChevronRight, History, Hourglass, Lock, Ticket } from 'lucide-react';
import type { FamilyMember } from '@/types/family';
import type { ChoreChartConfig } from '@/types/config';
import type { RewardDefinition, RewardRedemption } from '@/lib/reward-data';
import { canAffordReward, isRewardOfferedTo, resolveSavingsGoal, storeMembers, ticketsAfterRedeeming, ticketsStillNeeded } from '@/lib/reward-rules';
import { waitingRequestFor, type RewardRequest } from '@/lib/reward-requests';
import { onAccentFor } from '@/lib/fullscreen-themes';
import { TEXT_OPACITY, ink } from '@/lib/constants';
import { useTranslate } from '@/i18n';
import FamilyEmptyState from '../../FamilyEmptyState';
import ChoreIcon from '../ChoreIcon';
import { CHORE_ROW_ATTR, FitRows } from '../FitRows';
import { useRedeemReward } from '../../shared/useRedeemReward';
import { useAutoClose } from '../../shared/useAutoClose';
import { CHORE_SHEET_IDLE_MS, CHORE_STORE_IDLE_MS } from '@/lib/chore-constants';
import { WallButton } from '../../shared/WallButton';
import { WallNotice } from '../../shared/WallNotice';
import { useWallSheet, type WallSheetOptions } from '../../shared/useWallSheet';
import { BROWSE_HOLD_ATTR } from '@/components/display/useTapRotationHold';
import type { MemberStats } from '../types';
import {
  STORE_RAIL_EM,
  STORE_RAIL_PER_ROW,
  STORE_TAP_PX,
  STORE_TILE_PILL_PX,
  fitChoreFontSize,
  resolveHistoryLimit,
  storeRailShowsBalances,
  storeTileColumns,
  storeUsesRail,
  type StoreLayout,
} from '../layout';
import { RewardHistoryView } from './RewardHistoryView';
import { memberInk } from '@/lib/family-avatar';
import { MemberGlyph } from '../../shared/MemberBadge';

interface StoreViewProps {
  config: ChoreChartConfig;
  data: {
    members: FamilyMember[];
    rewards: RewardDefinition[];
    /** Each person's savings goal, by member id. */
    goals?: Record<string, string>;
    /** The household's "Ask a grown-up first", and what is waiting for an answer. */
    askFirst?: boolean;
    rewardRequests?: readonly RewardRequest[];
    memberStats: Map<string, MemberStats>;
    allRedemptions: RewardRedemption[];
    applyRedemption: (result: { balances?: Record<string, number>; redemptions?: RewardRedemption[] }) => void;
  };
  width: number;
  height: number;
  fontSize: number;
}

/** Dots shown on a price-list row before it just says the number. */
const MAX_DOTS = 4;

export function resolveStoreLayout(raw: unknown): StoreLayout {
  return raw === 'tiles' || raw === 'price-list' ? raw : 'list';
}

/**
 * The rewards store on a card: who has how many tickets, what they buy, and a
 * Redeem that asks first. Three layouts over the same rules and the same
 * redeem flow as the full-screen store (`useRedeemReward`).
 */
export function StoreView({ config, data, width, height, fontSize }: StoreViewProps) {
  const t = useTranslate('modules');
  const tCore = useTranslate('core');
  const layout = resolveStoreLayout(config.storeLayout);
  const allowTouch = config.allowDisplayComplete !== false;
  const accent = config.accentColor || '#f59e0b';
  const onAccent = onAccentFor(accent);
  // The people the store offers to pick: those with chores this week first,
  // then anyone holding tickets or with a reward on record (`storeMembers`).
  // The history still names everyone.
  const members = useMemo(
    () => storeMembers(data.members, data.memberStats, data.allRedemptions),
    [data.members, data.memberStats, data.allRedemptions],
  );

  // Straight from the shared chore data, which a redeem publishes into. A copy
  // kept here was overwritten with the old balance by the next chores poll.
  const balances = useMemo(() => {
    const out: Record<string, number> = {};
    for (const [id, stats] of data.memberStats) out[id] = stats.rewardBalance;
    return out;
  }, [data.memberStats]);
  const redemptions = data.allRedemptions;

  // Nobody is picked until someone taps their name: a store that opened on
  // whoever used it last let the next child spend that child's tickets. One
  // person needs no picking.
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = members.find((m) => m.id === selectedId) ?? (members.length === 1 ? members[0] : null);
  const selectedBalance = selected ? balances[selected.id] ?? 0 : 0;
  /** Waiting for a name: rewards show their price, nothing is lit or dimmed. */
  const picking = layout !== 'price-list' && !selected;

  const redeem = useRedeemReward({
    enabled: allowTouch,
    askFirst: data.askFirst === true,
    // "You got it!" names who it was for, so the pick can go at once.
    onRedeemed: (result) => {
      data.applyRedemption(result);
      setSelectedId(null);
    },
  });
  /** Price list only: the reward somebody tapped, waiting to hear who it is for. */
  const [choosingFor, setChoosingFor] = useState<RewardDefinition | null>(null);
  // The pick goes a minute after the last touch, so the next child starts at
  // "Tap your name". It waits while a sheet is open over the store.
  const armPick = useAutoClose(() => setSelectedId(null), CHORE_STORE_IDLE_MS, {
    paused: selectedId === null || !!redeem.pending || !!choosingFor,
  });

  // ── History, opened in place ──
  const [showHistory, setShowHistory] = useState(false);
  // The history goes back to the store once nobody is touching it.
  const armIdle = useAutoClose(() => setShowHistory(false), CHORE_STORE_IDLE_MS, { paused: !showHistory });

  const rewards = useMemo(
    () => (layout === 'price-list'
      ? data.rewards.filter((r) => r.enabled)
      : data.rewards.filter((r) => isRewardOfferedTo(r, selected?.id ?? null))),
    [data.rewards, layout, selected],
  );

  // The reward the picked person is saving for, chosen on the phone. The
  // price list has no picked person, so it marks nothing.
  const goalId = layout !== 'price-list' && selected
    ? resolveSavingsGoal({ rewards: data.rewards, goals: data.goals }, selected.id)?.id ?? null
    : null;
  const goalTag = (style?: CSSProperties) => (
    <span
      data-testid="store-goal-tag"
      className="shrink-0 whitespace-nowrap uppercase"
      style={{ fontSize: '0.5em', fontWeight: 800, letterSpacing: '0.08em', lineHeight: 1.2, padding: '0.25em 0.7em', borderRadius: 999, background: accent, color: onAccent, ...style }}
    >
      {t('fullscreen-chore-chart.goal.savingForThis')}
    </span>
  );

  if (showHistory) {
    const historyData = { members: data.members, allRedemptions: redemptions };
    const rows = Math.min(redemptions.length, resolveHistoryLimit(config.historyLimit));
    return (
      <div className="h-full" {...BROWSE_HOLD_ATTR} onPointerDown={armIdle}>
        <RewardHistoryView
          config={config}
          data={historyData}
          width={width}
          fontSize={fitChoreFontSize({ width, height, requested: fontSize, rows, sections: 0, view: 'reward-history' })}
          onBack={() => setShowHistory(false)}
          backLabel={t('fullscreen-chore-chart.rewardsStore.title')}
        />
      </div>
    );
  }

  const rail = layout !== 'price-list' && storeUsesRail(width, height);
  const showPicker = layout !== 'price-list' && members.length > 1;
  // Balances ride under the avatars while there is room: across the card when
  // the picker is a strip, down the card when it is a rail.
  const showChipBalance = rail
    ? storeRailShowsBalances(showPicker ? members.length : 0, height, fontSize, config.showTitle !== false)
    : width / Math.max(1, members.length) >= 3.2 * fontSize;

  const tickets = (count: number, size: string, long = false) => (
    <span className="inline-flex items-center whitespace-nowrap" style={{ fontSize: size, gap: '0.25em', opacity: TEXT_OPACITY.secondary }}>
      <Ticket size="0.95em" strokeWidth={2.2} aria-hidden="true" />
      {long ? t('fullscreen-chore-chart.rewardsStore.rewardCost', { count }) : count}
    </span>
  );

  const avatar = (member: FamilyMember, size = '1.7em') => (
    <span
      className="inline-flex shrink-0 items-center justify-center rounded-full"
      style={{ width: size, height: size, fontSize: '0.8em', fontWeight: 800, lineHeight: 1, background: member.color, color: memberInk(member.color) }}
    >
      {/* The avatar is 1.7em of a 0.8em font: an icon at 0.57 of that. */}
      <MemberGlyph member={member} size={Math.round(fontSize * 0.8 * 1.7 * 0.57)} />
    </span>
  );

  const chip = (member: FamilyMember, opts: { selected?: boolean; dim?: boolean; withBalance?: boolean; outlined?: boolean; onPick?: () => void; testId: string }) => (
    <WallButton
      key={member.id}
      data-testid={opts.testId}
      aria-pressed={opts.selected}
      aria-label={member.name}
      disabled={!opts.onPick}
      onClick={opts.onPick}
      className="flex min-w-0 flex-col items-center"
      style={{
        flex: rail ? `0 0 ${Math.floor(100 / STORE_RAIL_PER_ROW) - 3}%` : 1,
        gap: '0.15em',
        padding: '0.3em 0 0.25em',
        borderRadius: '0.6em',
        border: `1.5px solid ${opts.selected ? accent : opts.outlined ? 'rgba(255,255,255,0.14)' : 'transparent'}`,
        background: opts.selected ? ink(0.08) : 'none',
        opacity: opts.dim ? 0.4 : 1,
        color: 'inherit',
        font: 'inherit',
        cursor: opts.onPick ? 'pointer' : 'default',
      }}
    >
      {avatar(member)}
      {(opts.withBalance ?? showChipBalance) && (
        <span className="inline-flex items-center" style={{ fontSize: '0.62em', fontWeight: 700, gap: '0.2em', opacity: 0.75, lineHeight: 1.5 }}>
          <Ticket size="0.95em" strokeWidth={2.2} aria-hidden="true" />
          {balances[member.id] ?? 0}
        </span>
      )}
    </WallButton>
  );

  const picker = showPicker && (
    <div data-testid="store-picker" className="flex shrink-0" style={{ gap: '0.45em', flexWrap: rail ? 'wrap' : 'nowrap', marginTop: rail ? 0 : '0.6em' }}>
      {members.map((m) => chip(m, { selected: m.id === selected?.id, onPick: () => setSelectedId(m.id), testId: 'store-member' }))}
    </div>
  );

  const tapYourName = picking && showPicker && (
    <div data-testid="store-tap-name" className="shrink-0" style={{ margin: '0.55em 0 0.35em', fontSize: '0.9em', fontWeight: 700, color: accent }}>
      {t('chore-chart.store.tapYourName')}
    </div>
  );

  const balanceLine = layout !== 'price-list' && selected && (
    <div data-testid="store-balance" className="flex shrink-0 items-baseline" style={{ gap: '0.4em', margin: '0.55em 0 0.35em' }}>
      <b style={{ fontSize: '1.5em', fontWeight: 800, lineHeight: 1, color: accent }}>{selectedBalance}</b>
      <span style={{ fontSize: '0.72em', opacity: TEXT_OPACITY.secondary }}>
        {t('fullscreen-chore-chart.rewardsStore.memberTickets', { member: selected.name })}
      </span>
    </div>
  );

  // In the rail the number leads, so it loses the strip's top margin.
  const railBalanceLine = balanceLine && <div style={{ marginTop: '-0.55em' }}>{balanceLine}</div>;

  const isWaiting = (memberId: string, reward: RewardDefinition) => waitingRequestFor(data.rewardRequests, memberId, reward.id) !== undefined;
  /** Asked for already, waiting for a grown-up: said where the button was. */
  const waitingTag = (minHeight: number) => (
    <span data-testid="store-waiting" className="inline-flex shrink-0 items-center whitespace-nowrap" style={{ minHeight, gap: '0.35em', fontSize: '0.72em', fontWeight: 800, color: accent }}>
      <Hourglass size="1em" strokeWidth={2.4} aria-hidden="true" />
      {tCore('rewards.ask.tag')}
    </span>
  );
  const pill = (reward: RewardDefinition, minHeight: number) => (selected && isWaiting(selected.id, reward) ? waitingTag(minHeight) : (
    <WallButton
      data-testid="store-redeem"
      onClick={() => selected && redeem.ask(reward, selected, balances[selected.id] ?? 0)}
      className="flex shrink-0 items-center whitespace-nowrap rounded-full"
      style={{ minHeight, padding: '0 0.95em', fontSize: '0.72em', fontWeight: 800, background: accent, color: onAccent, border: 'none', fontFamily: 'inherit', cursor: 'pointer' }}
    >
      {t('fullscreen-chore-chart.rewardsStore.redeem')}
    </WallButton>
  ));
  /** Theirs to get, or already on its way: either way the row is lit and says something at its end. */
  const canGet = (reward: RewardDefinition) => canAffordReward(selectedBalance, reward) || (!!selected && isWaiting(selected.id, reward));
  const stillNeeded = (reward: RewardDefinition, style?: CSSProperties) => (
    <span className="shrink-0 whitespace-nowrap" style={{ fontSize: '0.66em', fontWeight: 600, opacity: 0.55, ...style }}>
      {t('fullscreen-chore-chart.rewardsStore.moreTickets', { count: ticketsStillNeeded(selectedBalance, reward) })}
    </span>
  );
  // `ChoreIcon` sizes in px, so the icon follows the fitted type by hand.
  const icon = (reward: RewardDefinition, em: number) => reward.emoji && (
    <span className="flex shrink-0 items-center justify-center" style={{ lineHeight: 1, width: `${em * 1.15}em` }}>
      <ChoreIcon value={reward.emoji} size={Math.round(fontSize * em)} color="currentColor" />
    </span>
  );

  const rowStyle = (i: number): CSSProperties => ({
    padding: '0.42em 0.55em',
    gap: '0.55em',
    borderTop: i > 0 ? `1px solid ${ink(0.08)}` : 'none',
    lineHeight: 1.5,
  });

  let body: ReactNode;
  if (rewards.length === 0) {
    body = (
      <div className="flex min-h-0 flex-1">
        <FamilyEmptyState
          icon={<Ticket size="1em" strokeWidth={1.75} aria-hidden="true" />}
          title={t('fullscreen-chore-chart.rewardsStore.noneAvailable')}
          hint={t('fullscreen-chore-chart.rewardsStore.addFromPhoneHint')}
        />
      </div>
    );
  } else if (layout === 'tiles') {
    const listWidth = rail ? width - (STORE_RAIL_EM + 1) * fontSize : width;
    body = (
      <FitRows
        className="grid gap-[0.45em] [grid-template-columns:repeat(var(--store-cols),minmax(0,1fr))]"
        style={{ ['--store-cols' as string]: storeTileColumns(listWidth, fontSize) }}
      >
        {rewards.map((reward) => {
          const ok = canGet(reward);
          return (
            <div
              key={reward.id}
              {...{ [CHORE_ROW_ATTR]: '' }}
              data-testid="store-reward"
              className="relative flex flex-col items-center text-center"
              style={{ gap: '0.18em', padding: '0.5em 0.4em 0.45em', borderRadius: '0.7em', background: ink(0.06), border: `1px solid ${reward.id === goalId ? accent : ink(0.1)}`, opacity: ok || picking || reward.id === goalId ? 1 : 0.55 }}
            >
              {/* A tab hanging from the tile's top edge, inside its own padding: out
                  of the flow, so a marked tile is no taller than the fit
                  budgeted, and inside the tile, so the list cannot clip it. */}
              {reward.id === goalId && goalTag({ position: 'absolute', top: 0, left: '50%', transform: 'translateX(-50%)', padding: '0 0.7em 0.05em', lineHeight: 1.1, borderRadius: '0 0 0.7em 0.7em' })}
              {icon(reward, 1.6)}
              <span className="flex items-center" style={{ fontSize: '0.78em', fontWeight: 600, lineHeight: 1.15, minHeight: '2.3em', overflow: 'hidden' }}>{reward.name}</span>
              {tickets(reward.cost, '0.62em', true)}
              {allowTouch && !picking && (ok
                ? pill(reward, STORE_TILE_PILL_PX)
                : stillNeeded(reward, { minHeight: STORE_TILE_PILL_PX, display: 'flex', alignItems: 'center' }))}
            </div>
          );
        })}
      </FitRows>
    );
  } else if (layout === 'price-list') {
    body = (
      <FitRows>
        <div style={{ borderRadius: '0.5em', background: ink(0.04), overflow: 'hidden' }}>
          {rewards.map((reward, i) => {
            const can = members.filter((m) => isRewardOfferedTo(reward, m.id) && canAffordReward(balances[m.id] ?? 0, reward) && !isWaiting(m.id, reward));
            const tappable = allowTouch && can.length > 0;
            return (
              <WallButton
                row
                key={reward.id}
                {...{ [CHORE_ROW_ATTR]: '' }}
                data-testid="store-reward"
                disabled={!tappable}
                onClick={tappable ? () => setChoosingFor(reward) : undefined}
                // The ground as a class, so the row's pressed tint can show over it.
                className="flex w-full items-center bg-transparent text-left"
                // `border: 'none'` goes ahead of the row style: placed after it, it
                // painted over the divider, whose key keeps its spread position.
                style={{ border: 'none', ...rowStyle(i), minHeight: allowTouch ? STORE_TAP_PX : undefined, boxSizing: 'border-box', color: 'inherit', font: 'inherit', cursor: tappable ? 'pointer' : 'default' }}
              >
                {icon(reward, 1.2)}
                <span className="min-w-0 flex-1 truncate" style={{ fontWeight: 500 }}>{reward.name}</span>
                {tickets(reward.cost, '0.72em')}
                <span className="inline-flex shrink-0 items-center whitespace-nowrap" style={{ fontSize: '0.64em', fontWeight: 600, gap: '0.3em', opacity: TEXT_OPACITY.secondary }}>
                  {/* Dots and a count, never names: this has to hold up at seven people. */}
                  {can.length > 0 && (
                    <span className="flex" style={{ paddingLeft: '0.25em' }}>
                      {can.slice(0, MAX_DOTS).map((m) => (
                        <i key={m.id} className="rounded-full" style={{ width: '0.85em', height: '0.85em', marginLeft: '-0.25em', background: m.color, border: `1.5px solid ${ink(0.35)}` }} />
                      ))}
                    </span>
                  )}
                  {can.length > 0
                    ? t('chore-chart.store.canGetIt', { count: can.length })
                    : t('chore-chart.store.nobodyYet')}
                </span>
                {tappable && <ChevronRight size="0.9em" className="shrink-0" style={{ opacity: 0.4 }} aria-hidden="true" />}
              </WallButton>
            );
          })}
        </div>
      </FitRows>
    );
  } else {
    body = (
      <FitRows>
        <div style={{ borderRadius: '0.5em', background: ink(0.04), overflow: 'hidden' }}>
          {rewards.map((reward, i) => {
            const ok = canGet(reward);
            return (
              <div key={reward.id} {...{ [CHORE_ROW_ATTR]: '' }} data-testid="store-reward" className="flex items-center" style={rowStyle(i)}>
                <span className="flex min-w-0 flex-1 items-center" style={{ gap: '0.55em', opacity: ok || picking || !allowTouch ? 1 : 0.5 }}>
                  {icon(reward, 1.2)}
                  <span className="min-w-0 flex-1 truncate" style={{ fontWeight: 500 }}>{reward.name}</span>
                </span>
                {/* Outside the dimmed name: the goal reads at full strength before it can be afforded. */}
                {reward.id === goalId && goalTag()}
                {tickets(reward.cost, '0.72em')}
                {allowTouch && !picking && (ok ? pill(reward, STORE_TAP_PX) : stillNeeded(reward, { minWidth: '5.2em', textAlign: 'right' }))}
              </div>
            );
          })}
        </div>
      </FitRows>
    );
  }

  // A short card gives the sheet less air and no big icon: the question, the
  // people and the buttons all matter more.
  const roomy = height >= 16 * fontSize;
  const sheetIcon = (reward: RewardDefinition) => roomy && reward.emoji && (
    <div className="flex justify-center" style={{ lineHeight: 1.1 }}>
      <ChoreIcon value={reward.emoji} size={Math.round(fontSize * 2)} color="currentColor" />
    </div>
  );
  const sheetButton = (label: ReactNode, onClick: () => void, primary: boolean, testId: string, disabled = false) => (
    <WallButton
      data-testid={testId}
      onClick={onClick}
      disabled={disabled}
      className="flex flex-1 items-center justify-center rounded-full"
      style={{ minHeight: 48, fontSize: '0.78em', fontWeight: 800, border: 'none', fontFamily: 'inherit', cursor: 'pointer', background: primary ? accent : 'rgba(255,255,255,0.1)', color: primary ? onAccent : SHEET_TEXT, opacity: disabled ? 0.6 : 1 }}
    >
      {label}
    </WallButton>
  );
  // The notice's 26-unit text lands at the sheet's small 0.68em line.
  const noticeP = (n: number) => (n * 0.68 * fontSize) / 26;

  const pending = redeem.pending;
  const closeConfirm = () => { redeem.cancel(); setChoosingFor(null); };
  return (
    <div data-testid="store-view" data-layout={layout} {...BROWSE_HOLD_ATTR} onPointerDown={armPick} className="relative flex h-full min-h-0 flex-col" style={{ fontSize: `${fontSize}px` }}>
      {config.showTitle !== false && (
        <div className="flex shrink-0 items-center justify-between" style={{ fontSize: '0.8em', fontWeight: 600, lineHeight: 1.5 }}>
          <span style={{ opacity: TEXT_OPACITY.secondary }}>{t('fullscreen-chore-chart.rewardsStore.title')}</span>
          {redemptions.length > 0 && (
            <WallButton
              data-testid="store-history"
              onClick={() => setShowHistory(true)}
              className="inline-flex items-center rounded-full"
              style={{ gap: '0.3em', fontSize: '0.85em', fontWeight: 600, padding: '0.15em 0.7em', border: `1px solid ${ink(0.22)}`, background: 'none', color: 'inherit', fontFamily: 'inherit', cursor: 'pointer', opacity: 0.9 }}
            >
              <History size="0.95em" strokeWidth={2.2} aria-hidden="true" />
              {t('fullscreen-chore-chart.rewardsStore.history')}
            </WallButton>
          )}
        </div>
      )}

      {rail ? (
        <div className="flex min-h-0 flex-1" style={{ gap: '1em', marginTop: '0.5em' }}>
          {/* The picked person's tickets go first: if a big family outgrows a
              very short card, the rail scrolls and the number stays in view. */}
          <div data-testid="store-rail" className="flex shrink-0 flex-col" style={{ width: `${STORE_RAIL_EM}em`, overflowY: 'auto', scrollbarWidth: 'none', touchAction: 'pan-y' }}>
            {railBalanceLine}
            {tapYourName}
            {picker}
          </div>
          <div className="flex min-w-0 flex-1 flex-col">{body}</div>
        </div>
      ) : (
        <>
          {picker}
          {tapYourName}
          {balanceLine}
          {layout === 'price-list' && <div className="shrink-0" style={{ height: '0.6em' }} />}
          {body}
        </>
      )}

      {choosingFor && !pending && (
        <StoreSheet
          testId="store-who-sheet"
          roomy={roomy}
          sheet={{ onClose: () => setChoosingFor(null), autoCloseMs: CHORE_SHEET_IDLE_MS }}
          buttons={sheetButton(t('chore-chart.store.notNow'), () => setChoosingFor(null), false, 'store-who-cancel')}
        >
          {sheetIcon(choosingFor)}
          <div style={{ fontSize: '0.95em', fontWeight: 700, lineHeight: 1.2, margin: '0.2em 0 0.15em' }}>{t('chore-chart.store.whoFor', { reward: choosingFor.name })}</div>
          <div style={{ fontSize: '0.68em', opacity: 0.7, marginBottom: '0.6em' }}>{t('fullscreen-chore-chart.rewardsStore.rewardCost', { count: choosingFor.cost })}</div>
          {/* As many across as fit, so a wide card does not stack seven people three deep. */}
          <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(4.2em, 1fr))', gap: '0.4em' }}>
            {members.filter((m) => isRewardOfferedTo(choosingFor, m.id)).map((m) => {
              const ok = canAffordReward(balances[m.id] ?? 0, choosingFor) && !isWaiting(m.id, choosingFor);
              return chip(m, { dim: !ok, withBalance: true, outlined: true, onPick: ok ? () => redeem.ask(choosingFor, m, balances[m.id] ?? 0) : undefined, testId: 'store-who' });
            })}
          </div>
        </StoreSheet>
      )}

      {allowTouch && pending && (
        <StoreSheet
          testId="store-confirm-sheet"
          roomy={roomy}
          sheet={{ ...redeem.sheet, onClose: closeConfirm }}
          buttons={(
            <>
              {sheetButton(t('chore-chart.store.notNow'), closeConfirm, false, 'store-cancel')}
              {sheetButton(
                redeem.asksGrownUp
                  ? <span className="inline-flex items-center" style={{ gap: '0.4em' }}><Lock size="1em" strokeWidth={2.8} aria-hidden="true" />{tCore('grownUp.ask')}</span>
                  : redeem.asks ? tCore('rewards.ask.confirmYes') : t('fullscreen-chore-chart.rewardsStore.confirmYes'),
                () => { void redeem.confirm().then(() => setChoosingFor(null)); },
                true,
                'store-confirm',
                redeem.busy,
              )}
            </>
          )}
        >
          {sheetIcon(pending.reward)}
          <div style={{ fontSize: '0.95em', fontWeight: 700, lineHeight: 1.2, margin: '0.2em 0 0.15em' }}>{redeem.asks ? tCore('rewards.ask.confirmTitle', { reward: pending.reward.name }) : t('chore-chart.store.confirmTitle', { reward: pending.reward.name, member: pending.member.name })}</div>
          <div style={{ fontSize: '0.68em', opacity: 0.7 }}>
            {redeem.asks ? tCore('rewards.ask.confirmBody', { member: pending.member.name, count: pending.reward.cost }) : t('chore-chart.store.confirmBody', { count: pending.reward.cost, member: pending.member.name, left: ticketsAfterRedeeming(balances[pending.member.id] ?? 0, pending.reward) })}
          </div>
          {redeem.error && (
            <div style={{ marginTop: '0.5em' }}>
              <WallNotice tone="error" P={noticeP} surface={SHEET_SURFACE} text={SHEET_TEXT} testId="store-error">{redeem.error}</WallNotice>
            </div>
          )}
        </StoreSheet>
      )}

      {redeem.redeemed && (
        <WallButton
          data-testid="store-redeemed"
          onClick={redeem.dismissRedeemed}
          className="absolute text-center"
          style={{ left: '0.6em', right: '0.6em', bottom: '0.6em', background: accent, color: onAccent, borderRadius: '0.8em', padding: '0.55em 0.8em', fontSize: '0.8em', fontWeight: 800, lineHeight: 1.25, border: 'none', fontFamily: 'inherit', cursor: 'pointer' }}
        >
          {redeem.redeemed.asked ? tCore('rewards.ask.askedTitle') : t('fullscreen-chore-chart.rewardsStore.redeemedTitle')}
          <span className="block" style={{ fontWeight: 600, fontSize: '0.82em' }}>
            {redeem.redeemed.asked ? tCore('rewards.ask.askedBody', { member: redeem.redeemed.memberName, reward: redeem.redeemed.rewardName }) : t('fullscreen-chore-chart.rewardsStore.redeemedBody', { member: redeem.redeemed.memberName, reward: redeem.redeemed.rewardName, count: redeem.redeemed.cost })}
          </span>
        </WallButton>
      )}
    </div>
  );
}

/** The sheet's own dark surface and ink, so it reads the same on a light card. */
const SHEET_SURFACE = '#1f2937';
const SHEET_TEXT = '#fff';

/**
 * A sheet over the card store (who it is for, are you sure), drawn inside the
 * card. Bounded by the card: a short card scrolls the sheet's middle and keeps
 * its buttons in view, so there is always a way out that can be reached. It
 * holds the screen, closes by itself with nobody touching it, and a scrim tap
 * closes it once it has settled (`useWallSheet`).
 */
function StoreSheet({ testId, roomy, sheet, buttons, children }: {
  testId: string;
  /** A tall card: more air around the sheet. */
  roomy: boolean;
  sheet: WallSheetOptions;
  buttons: ReactNode;
  children: ReactNode;
}) {
  const { touched, settled, sheetRef } = useWallSheet(sheet);
  return (
    <div
      ref={sheetRef}
      data-testid={testId}
      onClick={settled(sheet.onClose)}
      onPointerDown={touched}
      className="absolute inset-0 flex items-center justify-center"
      style={{ background: 'rgba(0,0,0,0.62)', backdropFilter: 'blur(3px)', padding: roomy ? '0.6em' : '0.3em', borderRadius: 'inherit' }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex w-full flex-col text-center"
        style={{ background: SHEET_SURFACE, color: SHEET_TEXT, border: '1px solid rgba(255,255,255,0.16)', borderRadius: '0.9em', padding: roomy ? '0.8em' : '0.55em', maxWidth: '34em', maxHeight: '100%', boxSizing: 'border-box' }}
      >
        <div className="min-h-0" style={{ flex: '0 1 auto', overflowY: 'auto', scrollbarWidth: 'none', touchAction: 'pan-y' }}>{children}</div>
        <div className="flex shrink-0" style={{ gap: '0.5em', paddingTop: '0.6em' }}>{buttons}</div>
      </div>
    </div>
  );
}
