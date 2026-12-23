'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import ChoreIcon from '@/components/modules/chore-chart/ChoreIcon';
import Button from '@/components/ui/Button';
import Toggle from '@/components/ui/Toggle';
import { useRewardAnswer } from '@/hooks/useRewardAnswer';
import { useTranslate } from '@/i18n';
import { editorFetch, isSessionExpired } from '@/lib/editor-fetch';
import { saveAskFirst } from '@/lib/reward-client';
import type { RewardData } from '@/lib/reward-data';
import { ticketsWithHeld, waitingRequests, type RewardRequest } from '@/lib/reward-requests';
import type { RedeemNumbers } from '@/lib/reward-rules';

/** How often the list is read while the page is open: somebody may be standing at the wall waiting. */
const REFRESH_MS = 15_000;

/**
 * "Ask a grown-up first" on the editor's Family page, and whoever is asking
 * right now. Self-saving, like the sections beside it: both live in
 * `data/rewards.json`, not the config the page's Save button writes.
 */
export default function RewardAskSection() {
  const t = useTranslate('editor');
  const tCore = useTranslate('core');
  const [data, setData] = useState<RewardData | null>(null);
  const [unread, setUnread] = useState(false);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [said, setSaid] = useState<string | null>(null);

  /** Goes up as a write begins and as it ends. A read that was under way at either may answer from before it. */
  const writes = useRef(0);

  useEffect(() => {
    let live = true;
    const read = async (first: boolean) => {
      const seen = writes.current;
      try {
        const res = await editorFetch('/api/rewards');
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const next = await res.json() as RewardData;
        if (!live) return;
        setUnread(false);
        if (seen === writes.current) setData(next);
      } catch {
        // A later read that fails leaves the list as it was.
        if (live && first) setUnread(true);
      }
    };
    void read(true);
    const timer = setInterval(() => void read(false), REFRESH_MS);
    return () => { live = false; clearInterval(timer); };
  }, []);

  const takeNumbers = useCallback((numbers: RedeemNumbers) => {
    setData((prev) => (prev ? { ...prev, balances: numbers.balances ?? prev.balances, requests: numbers.requests ?? prev.requests } : prev));
  }, []);
  const { busyId, problem, send } = useRewardAnswer(takeNumbers);
  const answer = async (request: RewardRequest, word: 'yes' | 'notYet') => {
    setSaid(null);
    writes.current += 1;
    setSaid(await send(request, word));
    writes.current += 1;
  };

  const switchAskFirst = async (on: boolean) => {
    setFailed(false);
    setSaving(true);
    writes.current += 1;
    try {
      const askFirst = await saveAskFirst(editorFetch, on, '');
      setData((prev) => (prev ? { ...prev, askFirst } : prev));
    } catch (error) {
      if (!isSessionExpired(error)) setFailed(true);
    } finally {
      writes.current += 1;
      setSaving(false);
    }
  };

  const waiting = waitingRequests(data?.requests);
  return (
    <div className="mt-8 space-y-4" data-testid="reward-ask-section">
      <h3 className="text-sm font-semibold text-hs-text-body">{t('settings.familyPage.askFirst.heading')}</h3>
      {(unread || failed || problem) && (
        <p role="alert" className="text-xs text-hs-danger">{problem ?? tCore(failed ? 'refusals.saveFailed' : 'errors.fetchFailed')}</p>
      )}
      {data && (
        <>
          <section data-field-id="family.askFirst" className="rounded-lg border border-hs-border-strong bg-hs-card px-4 py-3">
            <Toggle
              label={t('settings.familyPage.askFirst.label')}
              description={tCore('rewards.ask.settingHint')}
              checked={data.askFirst === true}
              disabled={saving}
              onChange={(on) => void switchAskFirst(on)}
            />
          </section>
          {(data.askFirst || waiting.length > 0) && (
            <div className="space-y-2">
              <h4 className="text-xs font-semibold text-hs-text-body">{tCore('rewards.ask.heading')}</h4>
              {waiting.length === 0 && <p className="text-xs text-hs-text-muted">{tCore('rewards.ask.none')}</p>}
              {waiting.map((request) => (
                <div key={request.id} data-testid="reward-request" className="flex flex-wrap items-center gap-3 rounded-lg border border-hs-border-strong bg-hs-card px-4 py-3">
                  <ChoreIcon value={request.emoji} size={22} color="var(--hs-text-muted)" />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm text-hs-text-body">{tCore('rewards.ask.wants', { member: request.memberName, reward: request.rewardName })}</p>
                    <p className="text-xs text-hs-text-muted">{tCore('rewards.ask.cost', { count: request.cost, member: request.memberName, balance: ticketsWithHeld(data, request.memberId) })}</p>
                  </div>
                  <span className="flex gap-2">
                    <Button size="sm" disabled={busyId !== null} onClick={() => void answer(request, 'notYet')}>{tCore('rewards.ask.notYet')}</Button>
                    <Button size="sm" variant="primary" disabled={busyId !== null} onClick={() => void answer(request, 'yes')}>{tCore('rewards.ask.yes')}</Button>
                  </span>
                </div>
              ))}
              <p role="status" className="text-xs text-hs-success">{said ?? ''}</p>
            </div>
          )}
        </>
      )}
    </div>
  );
}
