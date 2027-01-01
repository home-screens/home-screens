'use client';

import { useEffect, useState } from 'react';
import { EDITOR_WITH_PLUS, forgetPlusLink, keepPlusLink } from '@/lib/plus-link';
import type { ReactNode } from 'react';
import { ArrowRight, Check, CheckCircle2, Circle, Copy, Smartphone } from 'lucide-react';
import { useCopyFlash } from '@/hooks/useCopyFlash';
import { useLocale, useTranslate } from '@/i18n';
import { formatList } from '@/i18n';
import PhoneSurfaceQrCode from '@/components/phone-surfaces/PhoneSurfaceQrCode';
import { FOCUS_RING_CLASS } from '@/components/ui/input-classes';
import { useEditorOrigin, useOriginStatus } from '@/hooks/useOrigin';
import { phoneSurfaceLabel, phoneSurfaceUrl } from '@/lib/phone-surfaces';
import { settingsPath, settingsPlaceText, type DefaultPageId } from '@/lib/settings-route';
import { timezoneLabel } from '@/lib/timezone';
import type { SetupView } from '@/lib/setup-view';
import type { FamilyResponse } from '@/types/family';
import { StepFrame } from './SetupParts';

/** More names than this are counted, not listed: a family of seven reads as "7 people". */
const NAMES_LISTED = 5;

const BUTTON = `inline-flex h-12 w-full items-center justify-center gap-2 rounded-lg bg-hs-accent px-5 text-[15px] font-semibold text-white hover:bg-hs-accent-hover ${FOCUS_RING_CLASS}`;

/**
 * The last page: what was answered, what was left for later and where each of
 * those lives in Settings, and the way on. A computer is sent to the editor
 * with a code for the family's phones; a phone is sent to the family remote,
 * since the editor is not a phone page.
 *
 * The links are plain ones, so the next page is loaded afresh and reads a hub
 * that is set up.
 */
export default function SetupDoneStep({ view, family }: { view: SetupView; family: FamilyResponse }) {
  const t = useTranslate('core');
  const locale = useLocale();
  const editorOrigin = useEditorOrigin();
  // The address a phone can open. None while the hub cannot say what the home calls it
  // (a container nobody told, a hub with no network): "localhost" opens nothing on a phone.
  const hub = useOriginStatus();
  const reachable = !(hub.addressUnknown || hub.offNetwork || hub.noAnswer);
  const origin = reachable ? hub.origin : '';
  const askedLook = view.steps.includes('look');
  const names = family.members.map((m) => m.name);
  const askedScreen = view.steps.includes('screen');
  const { copied, copy } = useCopyFlash();
  // Came by the link for Home Screens Plus: the editor is opened with its word, so it asks there.
  const [plus, setPlus] = useState(false);
  useEffect(() => {
    setPlus(keepPlusLink());
  }, []);

  const home = view.place.found
    ? [view.place.name, view.place.timezone ? timezoneLabel(view.place.timezone, locale) : null].filter(Boolean).join(' · ')
    : null;
  const people = names.length === 0 ? null
    : names.length <= NAMES_LISTED ? formatList(names, locale)
      : t('setup.people.count', { count: names.length });

  return (
    <StepFrame
      questions={[]}
      center
      pre={(
        <div className="mx-auto mb-[18px] flex h-[68px] w-[68px] items-center justify-center rounded-full border border-hs-success/35 bg-hs-success/10 text-hs-success" aria-hidden>
          <Check className="h-[34px] w-[34px]" />
        </div>
      )}
      title={t('setup.done.title')}
      lede={askedLook ? (view.lookName ? t('setup.done.ledeLook', { look: view.lookName }) : t('setup.done.ledeBlank')) : undefined}
    >
      <dl data-testid="setup-summary" className="mb-4 rounded-xl border border-hs-border bg-hs-panel px-4 py-1 text-left">
        {askedScreen && <Row label={t('setup.done.rows.screen')} value={t(`setup.screen.${view.screen.orientation}`)} page="screen" />}
        <Row label={t('setup.done.rows.home')} value={home} page="location" />
        <Row label={t('setup.done.rows.people')} value={people} missing={t('setup.done.nobody')} page="family" />
        {askedLook && <Row label={t('setup.done.rows.look')} value={view.lookName} missing={t('setup.look.blank')} />}
        <Row label={t('setup.done.rows.password')} value={view.passwordSet ? t('setup.done.passwordOn') : null} page="security" />
      </dl>

      {/* A computer: a code for the phones, then the editor. */}
      <div className="hidden md:block">
        {origin && <div data-testid="setup-phone-card" className="mb-6 flex items-center gap-[18px] rounded-xl border border-hs-border bg-hs-panel p-4 text-left">
          <PhoneSurfaceQrCode surface="remote" origin={origin} size={112} />
          <div className="min-w-0">
            <h2 className="mb-1 flex items-center gap-2 text-[15px] font-semibold text-hs-text-primary">
              <Smartphone className="h-4 w-4" aria-hidden /> {t('setup.done.phoneTitle')}
            </h2>
            <p className="mb-2.5 text-[13px] text-hs-text-muted">{t('setup.done.phoneBody')}</p>
            {origin && (
              <span className="inline-flex max-w-full items-center gap-1.5">
                <span className="min-w-0 truncate rounded-lg border border-hs-border-strong bg-hs-input px-2.5 py-1.5 font-mono text-[12.5px] text-hs-text-secondary">
                  {phoneSurfaceLabel('remote', origin)}
                </span>
                <button
                  type="button"
                  data-testid="setup-copy-address"
                  onClick={() => void copy(phoneSurfaceUrl('remote', origin))}
                  aria-label={copied ? t('status.copied') : t('launcher.copy')}
                  title={copied ? t('status.copied') : t('launcher.copy')}
                  className={`flex h-8 w-8 flex-none items-center justify-center rounded-lg border border-hs-border-strong bg-hs-card text-hs-text-muted hover:text-hs-text-body ${FOCUS_RING_CLASS}`}
                >
                  {copied ? <Check className="h-3.5 w-3.5 text-hs-success" aria-hidden /> : <Copy className="h-3.5 w-3.5" aria-hidden />}
                </button>
              </span>
            )}
          </div>
        </div>}
        <a href={plus ? EDITOR_WITH_PLUS : '/editor'} onClick={forgetPlusLink} data-testid="setup-open-editor" className={BUTTON}>
          {t('setup.done.openEditor')} <ArrowRight className="h-4 w-4" aria-hidden />
        </a>
      </div>

      {/* A phone: it is in the hand already, so the remote, and a word on where the editor is. */}
      <div className="md:hidden">
        <a href="/remote" data-testid="setup-open-remote" className={BUTTON}>{t('setup.done.openRemote')}</a>
        {reachable && editorOrigin && (
          <p className="mt-3.5 text-[13px] text-hs-text-faint">
            {t('setup.done.laterLine', { address: editorOrigin.replace(/^https?:\/\//, '') })}
          </p>
        )}
      </div>
    </StepFrame>
  );

}

/** One answer: ticked with what was said, or open with where to set it later. */
function Row({ label, value, missing, page }: { label: string; value: string | null; missing?: string; page?: DefaultPageId }): ReactNode {
const t = useTranslate('core');
  const answered = value !== null && value !== '';
  return (
    <div className="flex items-center gap-3 border-b border-hs-border py-[11px] text-sm last:border-b-0">
      {answered
        ? <CheckCircle2 className="h-[17px] w-[17px] flex-none text-hs-success" aria-hidden />
        : <Circle className="h-[17px] w-[17px] flex-none text-hs-text-faint" aria-hidden />}
      <dt className="w-[92px] flex-none text-hs-text-muted sm:w-[118px]">{label}</dt>
      <dd className={answered ? 'min-w-0 flex-1 text-hs-text-primary' : 'min-w-0 flex-1 text-hs-text-faint'}>
        {answered ? value : missing ?? t('setup.done.notSet')}
        {!answered && page && (
          <a href={settingsPath({ kind: 'defaults', page })} className={`block w-fit rounded text-xs text-hs-accent-hover hover:underline ${FOCUS_RING_CLASS}`}>
            {settingsPlaceText(t, page)}
          </a>
        )}
      </dd>
    </div>
  );
}
