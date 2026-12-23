'use client';

import React from 'react';
import { clampLines } from '@/components/modules/shared/clampLines';
import { wallPressProps } from '@/components/modules/shared/wallPress';
import { Hourglass, Ticket } from 'lucide-react';
import type { RewardDefinition } from '@/lib/reward-data';
import ChoreIcon from '@/components/modules/chore-chart/ChoreIcon';
import { useTranslate } from '@/i18n';
import { NAME_MAX_LINES, DESC_MAX_LINES, type CardMetrics } from './storeLayout';
import { canAffordReward, ticketsStillNeeded } from '@/lib/reward-rules';

interface RewardCardProps {
  reward: RewardDefinition;
  balance: number;
  /** This is the reward the kid is saving for: a tag says so. */
  isGoal?: boolean;
  /** False when the wall is read-only: no Redeem pill, nothing to tap. */
  allowTouch: boolean;
  onRedeem: (reward: RewardDefinition) => void;
  metrics: CardMetrics;
  onAccent: string;
  /** Nobody has tapped their name yet: no pill and no "more to go", only the price. */
  undecided?: boolean;
  /** Asked for already, waiting for a grown-up: nothing to tap until there is an answer. */
  waiting?: boolean;
}

/** A reward's name can be one long word with no place to break. */
const clampAnywhere = (lines: number): React.CSSProperties => ({ ...clampLines(lines), overflowWrap: 'anywhere' });
const clampName = clampAnywhere(NAME_MAX_LINES);
const clampDesc = clampAnywhere(DESC_MAX_LINES);

/**
 * One reward. The glyph is the hero, the name the headline; cost and the
 * pill slot sit on the bottom edge so a row of cards shares one baseline.
 * A card the kid cannot afford yet stays at full strength and says how many
 * more tickets it takes, in the same slot the pill would fill, so nothing
 * reflows when they switch members.
 */
export default function RewardCard({ reward, balance, isGoal = false, allowTouch, onRedeem, metrics: m, onAccent, undecided = false, waiting = false }: RewardCardProps) {
  const tr = useTranslate('modules');
  const trCore = useTranslate('core');
  const canAfford = canAffordReward(balance, reward);
  const tappable = allowTouch && canAfford && !undecided && !waiting;
  const Tag: 'button' | 'div' = tappable ? 'button' : 'div';
  // The pill's own height plus a little air, so the glyph under it never touches it.
  const tagHeight = m.pillText * 0.62 * 1.2 + m.pillText * 0.44 + m.pillText * 0.3;

  let slot: React.ReactNode;
  if (undecided) {
    slot = null;
  } else if (waiting) {
    slot = (
      <span data-testid="fcc-reward-waiting" style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4em', fontSize: m.cost * 0.92, fontWeight: 700, color: 'var(--fcc-accent)', lineHeight: 1.2 }}>
        <Hourglass size="1em" strokeWidth={2.4} aria-hidden="true" />
        {trCore('rewards.ask.tag')}
      </span>
    );
  } else if (!canAfford) {
    slot = (
      <span style={{ fontSize: m.cost * 0.92, fontWeight: 600, color: 'var(--fcc-text-3)', lineHeight: 1.2 }}>
        {tr('fullscreen-chore-chart.rewardsStore.moreTickets', { count: ticketsStillNeeded(balance, reward) })}
      </span>
    );
  } else if (allowTouch) {
    slot = (
      <span
        data-testid="fcc-redeem-pill"
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          height: m.pill,
          maxWidth: '100%',
          boxSizing: 'border-box',
          padding: `0 ${Math.min(m.pillText * 1.4, m.pill * 0.6)}px`,
          borderRadius: 999,
          background: 'var(--fcc-accent)',
          color: onAccent,
          fontSize: m.pillText,
          fontWeight: 700,
          lineHeight: 1,
          whiteSpace: 'nowrap',
        }}
      >
        {tr('fullscreen-chore-chart.rewardsStore.redeem')}
      </span>
    );
  } else {
    slot = (
      <span style={{ fontSize: m.cost * 0.92, fontWeight: 600, color: 'var(--fcc-text-2)', lineHeight: 1.2 }}>
        {tr('fullscreen-chore-chart.rewardsStore.enoughTickets')}
      </span>
    );
  }

  return (
    <Tag
      data-testid="fcc-reward-card"
      // A card that can be spent looks pressed the moment a finger lands.
      {...(tappable ? { ...wallPressProps, type: 'button' as const } : {})}
      onClick={tappable ? () => onRedeem(reward) : undefined}
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        textAlign: 'center',
        boxSizing: 'border-box',
        height: '100%',
        minWidth: 0,
        gap: m.gap,
        // A tagged card leaves room for its pill above the hero glyph.
        padding: `${isGoal ? m.padY + tagHeight : m.padY}px ${m.padX}px ${m.padY}px`,
        background: 'var(--fcc-surface)',
        border: `${m.border}px solid ${isGoal && canAfford ? 'var(--fcc-accent)' : 'var(--fcc-border)'}`,
        borderRadius: m.radius,
        boxShadow: 'var(--fcc-card-shadow)',
        color: 'var(--fcc-text)',
        fontFamily: 'inherit',
        cursor: tappable ? 'pointer' : 'default',
        outline: 'none',
        overflow: 'hidden',
        position: 'relative',
      }}
    >
      {isGoal && (
        <span
          data-testid="fcc-reward-goal-tag"
          style={{
            position: 'absolute',
            top: m.padY * 0.45,
            left: '50%',
            transform: 'translateX(-50%)',
            maxWidth: `calc(100% - ${m.padX * 2}px)`,
            padding: `${m.pillText * 0.22}px ${m.pillText * 0.7}px`,
            borderRadius: 999,
            background: 'var(--fcc-accent)',
            color: onAccent,
            fontSize: m.pillText * 0.62,
            fontWeight: 800,
            letterSpacing: '0.08em',
            textTransform: 'uppercase',
            lineHeight: 1.2,
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
          }}
        >
          {tr(canAfford ? 'fullscreen-chore-chart.goal.ready' : 'fullscreen-chore-chart.goal.savingForThis')}
        </span>
      )}
      <div
        style={{
          height: m.hero,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          lineHeight: 1,
          flexShrink: 0,
        }}
      >
        <ChoreIcon value={reward.emoji} size={Math.round(m.hero)} bare />
      </div>

      <div style={{ fontSize: m.name, fontWeight: 700, lineHeight: 1.2, ...clampName }}>
        {reward.name}
      </div>

      {reward.description && (
        <div style={{ fontSize: m.desc, color: 'var(--fcc-text-2)', lineHeight: 1.3, marginTop: -m.gap * 0.4, ...clampDesc }}>
          {reward.description}
        </div>
      )}

      <div
        style={{
          marginTop: 'auto',
          display: 'inline-flex',
          alignItems: 'center',
          gap: 6 * (m.cost / 24),
          fontSize: m.cost,
          fontWeight: 600,
          lineHeight: 1.2,
          color: 'var(--fcc-text-2)',
          whiteSpace: 'nowrap',
        }}
      >
        <Ticket size={m.cost} strokeWidth={2} aria-hidden="true" />
        {tr('fullscreen-chore-chart.rewardsStore.rewardCost', { count: reward.cost })}
      </div>

      <div
        style={{
          height: m.pill,
          width: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          flexShrink: 0,
        }}
      >
        {slot}
      </div>
    </Tag>
  );
}
