'use client';

import { Hourglass } from 'lucide-react';
import ChoreIcon from '@/components/modules/chore-chart/ChoreIcon';
import { useRewardAnswer } from '@/hooks/useRewardAnswer';
import { useTranslate } from '@/i18n';
import { ticketsWithHeld, type RewardRequest } from '@/lib/reward-requests';
import type { RedeemNumbers } from '@/lib/reward-rules';
import type { FamilyMember } from '@/types/family';
import { showToast } from '../remote-toast';
import PrimaryButton from './PrimaryButton';
import { CARD, GHOST_BUTTON, GROUP_HEADING } from './remote-styles';

/**
 * Who is asking for what, over the grown-up's Rewards pages, with the two
 * answers under each. Nothing at all while nobody is asking.
 */
export function RewardRequests({ requests, members, balances, onNumbers }: {
  /** The waiting ones, oldest first. */
  requests: readonly RewardRequest[];
  members: readonly FamilyMember[];
  balances: Record<string, number>;
  onNumbers: (numbers: RedeemNumbers) => void;
}) {
  const t = useTranslate('core');
  const { busyId, problem, send } = useRewardAnswer(onNumbers);
  if (requests.length === 0) return null;

  const answer = async (request: RewardRequest, said: 'yes' | 'notYet') => {
    const words = await send(request, said);
    if (words) showToast(words);
  };

  return (
    <section data-testid="reward-requests" aria-label={t('rewards.ask.heading')} style={{ marginBottom: 16 }}>
      <div style={{ ...GROUP_HEADING, padding: '4px 0 8px' }}>{t('rewards.ask.heading')}</div>
      {problem && <p role="alert" style={{ margin: '0 0 8px', fontSize: 12.5, color: 'var(--hs-danger)' }}>{problem}</p>}
      {requests.map((request) => {
        const member = members.find((m) => m.id === request.memberId);
        const color = member?.color ?? 'var(--hs-text-muted)';
        const name = member?.name ?? request.memberName;
        const busy = busyId === request.id;
        return (
          <div key={request.id} data-testid="reward-request" style={{ ...CARD, marginBottom: 8, borderLeft: `4px solid ${color}` }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <span style={{ width: 40, height: 40, borderRadius: 10, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, background: `color-mix(in srgb, ${color} 14%, transparent)` }}>
                <ChoreIcon value={request.emoji} size={22} color={color} />
              </span>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--hs-text-primary)', overflowWrap: 'anywhere' }}>{t('rewards.ask.wants', { member: name, reward: request.rewardName })}</div>
                <div style={{ fontSize: 12.5, color: 'var(--hs-text-muted)', marginTop: 2 }}>
                  {t('rewards.ask.cost', { count: request.cost, member: name, balance: ticketsWithHeld({ balances, requests }, request.memberId) })}
                </div>
              </div>
            </div>
            <div style={{ display: 'flex', alignItems: 'stretch', gap: 8, marginTop: 12 }}>
              <button
                type="button"
                className="press-btn"
                disabled={busyId !== null}
                onClick={() => void answer(request, 'notYet')}
                style={{ ...GHOST_BUTTON, flex: 1, minHeight: 48, marginTop: 0 }}
              >
                {t('rewards.ask.notYet')}
              </button>
              <PrimaryButton disabled={busyId !== null && !busy} busy={busy} onClick={() => void answer(request, 'yes')} style={{ flex: 1, marginTop: 0 }}>
                {t('rewards.ask.yes')}
              </PrimaryButton>
            </div>
          </div>
        );
      })}
    </section>
  );
}

/** What became of the things this person asked for, on their own Rewards page. */
export function RewardNews({ requests }: { requests: readonly RewardRequest[] }) {
  const t = useTranslate('core');
  return requests.map((request) => (
    <div
      key={request.id}
      role="status"
      data-testid="reward-news"
      data-status={request.status}
      style={{ ...CARD, display: 'flex', alignItems: 'center', gap: 12, marginBottom: 10 }}
    >
      <ChoreIcon value={request.emoji} size={24} color="var(--hs-text-muted)" />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--hs-text-primary)', overflowWrap: 'anywhere' }}>{request.rewardName}</div>
        <div style={{ fontSize: 12.5, lineHeight: 1.4, color: 'var(--hs-text-muted)', marginTop: 2 }}>
          {t(request.status === 'waiting' ? 'rewards.ask.waitingLine' : 'rewards.ask.notYetLine')}
        </div>
      </div>
      {request.status === 'waiting' && <Hourglass size={18} aria-hidden="true" style={{ flex: 'none', color: 'var(--hs-text-muted)' }} />}
    </div>
  ));
}
