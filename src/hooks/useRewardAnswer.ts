'use client';

import { useCallback, useRef, useState } from 'react';
import { useTranslate } from '@/i18n';
import { editorFetch, isSessionExpired } from '@/lib/editor-fetch';
import { grownUpFetch, isGrownUpCancelled } from '@/lib/grown-up-client';
import { HubUnreachableError } from '@/lib/hub-request';
import { answerRewardRequest } from '@/lib/reward-client';
import type { RedeemNumbers } from '@/lib/reward-rules';
import type { RewardAnswer, RewardRequest } from '@/lib/reward-requests';

/**
 * A grown-up answering somebody who asked for a reward, for the phone's page
 * and the editor's: one answer at a time, the hub's numbers taken at once, and
 * the sentence to say afterwards.
 */
export function useRewardAnswer(onNumbers: (numbers: RedeemNumbers) => void) {
  const t = useTranslate('core');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const sending = useRef(false);

  /** Resolves with what happened, in words, or null when nothing did. */
  const send = useCallback(async (request: RewardRequest, answer: RewardAnswer): Promise<string | null> => {
    if (sending.current) return null;
    sending.current = true;
    setBusyId(request.id);
    setProblem(null);
    const who = { member: request.memberName, reward: request.rewardName };
    try {
      // On a hub with no password anybody can open these pages, and saying yes
      // spends tickets, so a grown-up code that guards that guards this too.
      const why = t('grownUp.why.redeem', { count: request.cost, ...who });
      const { outcome, numbers } = await answerRewardRequest(grownUpFetch(editorFetch, why), request.id, answer);
      onNumbers(numbers);
      if (outcome !== 'answered') return t(`rewards.ask.${outcome}`);
      return t(answer === 'yes' ? 'rewards.ask.saidYes' : 'rewards.ask.saidNotYet', who);
    } catch (error) {
      if (!isGrownUpCancelled(error) && !isSessionExpired(error)) {
        setProblem(t(error instanceof HubUnreachableError ? 'refusals.hubUnreachable' : 'refusals.saveFailed'));
      }
      return null;
    } finally {
      sending.current = false;
      setBusyId(null);
    }
  }, [onNumbers, t]);

  return { busyId, problem, send };
}
