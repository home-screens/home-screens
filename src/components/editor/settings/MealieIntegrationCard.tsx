'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import { ChefHat, ChevronRight, CircleCheck, CookingPot, RotateCw, TriangleAlert } from 'lucide-react';
import Button from '@/components/ui/Button';
import SecretField, { type SecretCheck, type SecretStatus } from './shared/SecretField';
import IntegrationCard from './shared/IntegrationCard';
import { getStatusInfo } from './shared/integration-status';
import { checkMealie, type MealieCheck } from '@/hooks/useMealieCheck';
import { settingsPath } from '@/lib/settings-route';
import { editorFetch } from '@/lib/editor-fetch';
import { loadMealPlanSource, saveMealPlanSource } from '@/lib/meal-client';
import { mealieProblem, normalizeMealieUrl, type MealieProblem } from '@/lib/meal-sources';
import { useTranslate, type TranslateFn } from '@/i18n';
import Notice from '@/components/ui/Notice';
import FieldHint from '@/components/ui/FieldHint';
import { settingsPlaceText } from '@/lib/settings-route';

/**
 * The card's `data-field-id`, which the Meals page links to. Written out
 * literally on the card too, where the settings search test looks for it.
 */
export const MEALIE_CARD_FIELD_ID = 'integrations.mealie';

interface Props {
  status: SecretStatus;
  /** Re-read which keys are saved after one changes. */
  onSaved: () => void;
  /** Open on arrival, for a link from the Meals page. */
  defaultOpen?: boolean;
}

/** What asked for a check: the card being shown, a save or a removal, the same for the address for phones, or the Test button. */
type CheckAsked = 'opening' | 'save' | 'link' | 'test';

/**
 * Where the meal plan lived when a save or a Test was answered: `null` when
 * the card was only being shown or the address for phones changed (it is not
 * asked then), or the hub could not say.
 */
type PlanHome = 'mealie' | 'home' | null;

/** The Meals page, with "Your meal plan lives in" highlighted. */
const MEALS_PLAN_SOURCE = settingsPath({ kind: 'defaults', page: 'meals' }, { highlight: 'meals.planSource' });

/**
 * Settings > API keys: Mealie's address and API token, built like the Immich
 * card, plus a Test button that asks Mealie who the token belongs to and
 * answers in a plain sentence for each way it can go.
 *
 * The card asks the same once when it is shown with an address saved, and
 * again after each save or removal (never on a timer): its pill then says
 * what Mealie answered, not only which boxes are filled in (two saved boxes
 * whose token Mealie refuses are not "Connected"), and the address box shows
 * the saved address. A connected answer to a save or a Test goes on to ask
 * whether the meal plan should live in Mealie, while it does not yet.
 *
 * A second address, for the links phones and laptops follow, stays folded
 * away until asked for or saved: only a hub that reaches Mealie by an address
 * phones cannot open (a Docker container name) needs it.
 */
export default function MealieIntegrationCard({ status, onSaved, defaultOpen }: Props) {
  const t = useTranslate('editor');
  const tCore = useTranslate('core');
  // `n` is which check this is: the meal plan question starts over with each.
  const [result, setResult] = useState<{ check: MealieCheck; asked: CheckAsked; plan: PlanHome; n: number } | null>(null);
  const [asking, setAsking] = useState<CheckAsked | null>(null);
  // The saved address as the last check named it. Kept through a save, so
  // the box does not empty while the next check is on its way.
  const [savedUrl, setSavedUrl] = useState<string | undefined>(undefined);
  const [savedLinkUrl, setSavedLinkUrl] = useState<string | undefined>(undefined);
  const [linkOpen, setLinkOpen] = useState(!!status.mealie_link_url);
  // Only the newest check's answer counts: a slow one from before a save
  // must not land over the answer about what is saved now.
  const latest = useRef(0);

  const runCheck = useCallback(async (asked: CheckAsked) => {
    const n = ++latest.current;
    setAsking(asked);
    // Right after a save or a Test is when to ask about the meal plan, so
    // where it lives is read alongside. Not as the card is shown to a family
    // that may have answered long ago.
    const [check, plan] = await Promise.all([
      checkMealie(),
      asked === 'opening' || asked === 'link'
        ? null
        : loadMealPlanSource(editorFetch).then((source): PlanHome => (source === 'mealie' ? 'mealie' : 'home'), () => null),
    ]);
    if (n !== latest.current) return;
    setResult({ check, asked, plan, n });
    // A failed call to the hub says nothing about the address.
    if (check.ok || check.failure !== 'network') {
      setSavedUrl(check.url);
      setSavedLinkUrl(check.linkUrl);
    }
    setAsking(null);
  }, []);

  // Once as the card is shown, when there is an address to check (and once
  // only, even where React runs the effect twice).
  const checkOnOpening = useRef(!!status.mealie_url || !!status.mealie_link_url);
  useEffect(() => {
    if (!checkOnOpening.current) return;
    checkOnOpening.current = false;
    void runCheck('opening');
  }, [runCheck]);

  // A changed address or token makes the last answer about something else.
  const saved = useCallback(() => {
    setResult(null);
    onSaved();
    void runCheck('save');
  }, [onSaved, runCheck]);

  // The check is how the box learns the address as the hub will use it.
  const linkSaved = useCallback(() => {
    onSaved();
    void runCheck('link');
  }, [onSaved, runCheck]);

  const checkLink = useCallback(async (value: string): Promise<SecretCheck> => (
    normalizeMealieUrl(value)
      ? { ok: true }
      : { ok: false, message: t('settings.integrationsPage.mealie.result.bad-address.title'), allowAnyway: false }
  ), [t]);

  // While the meal plan lives in Mealie, removing the address or the token
  // takes the plan off the wall and the phone: ask first.
  const removeQuestion = useCallback(async () => {
    const source = await loadMealPlanSource(editorFetch).catch(() => undefined);
    if (source !== 'mealie') return null;
    return {
      title: t('settings.integrationsPage.mealie.removeConfirm.title'),
      message: t('settings.integrationsPage.mealie.removeConfirm.message', { place: settingsPlaceText(tCore, 'meals') }),
      confirmLabel: t('settings.integrationsPage.mealie.removeConfirm.confirmLabel'),
    };
  }, [t, tCore]);

  const keys = getStatusInfo(status, ['mealie_url', 'mealie_api_key'], t);
  // Nothing saved: Mealie is optional, and most families have nothing to do
  // here. One box saved: the count says what is missing. Both saved: what
  // Mealie answered.
  const pill = keys.type === 'none'
    ? { label: t('settings.integrationsPage.mealie.optional'), type: 'none' as const }
    : keys.type === 'partial'
      ? keys
      : result
        ? checkPill(result.check, t)
        : { label: t('settings.integrationsPage.mealie.checking'), type: 'none' as const };
  const testing = asking === 'test';
  // A check from the card opening shows its answer only once both boxes are
  // saved; with one missing, the count in the pill already says so.
  const shownResult = result && !asking && (keys.type === 'connected' || result.asked === 'test') ? result : null;

  return (
    <IntegrationCard
      fieldId="integrations.mealie"
      icon={<ChefHat className="w-[18px] h-[18px] text-white" />}
      iconBg="#e58325"
      name={t('settings.integrationsPage.mealie.name')}
      description={t('settings.integrationsPage.mealie.description')}
      statusLabel={pill.label}
      statusType={pill.type}
      defaultOpen={defaultOpen}
    >
      <div className="space-y-4">
        <SecretField
          label={t('settings.integrationsPage.mealie.urlLabel')}
          secretKey="mealie_url"
          placeholder={t('settings.integrationsPage.mealie.urlPlaceholder')}
          helpText={t('settings.integrationsPage.mealie.urlHelp')}
          status={!!status.mealie_url}
          onSaved={saved}
          plainText
          savedValue={status.mealie_url ? savedUrl : undefined}
          removeQuestion={removeQuestion}
        />
        <SecretField
          label={t('settings.integrationsPage.mealie.tokenLabel')}
          secretKey="mealie_api_key"
          placeholder={t('settings.integrationsPage.mealie.tokenPlaceholder')}
          helpText={t('settings.integrationsPage.mealie.tokenHelp')}
          status={!!status.mealie_api_key}
          onSaved={saved}
          removeQuestion={removeQuestion}
        />
        <div>
          <button
            type="button"
            onClick={() => setLinkOpen((open) => !open)}
            aria-expanded={linkOpen}
            data-testid="mealie-link-toggle"
            className="flex items-center gap-1.5 text-left text-xs text-hs-text-muted hover:text-hs-text-body transition-colors"
          >
            <ChevronRight className={`w-3.5 h-3.5 shrink-0 transition-transform ${linkOpen ? 'rotate-90' : ''}`} aria-hidden />
            {t('settings.integrationsPage.mealie.linkToggle')}
          </button>
          {linkOpen && (
            <div className="mt-3">
              <SecretField
                label={t('settings.integrationsPage.mealie.linkLabel')}
                secretKey="mealie_link_url"
                placeholder={t('settings.integrationsPage.mealie.linkPlaceholder')}
                helpText={t('settings.integrationsPage.mealie.linkHelp')}
                status={!!status.mealie_link_url}
                onSaved={linkSaved}
                validate={checkLink}
                plainText
                savedValue={status.mealie_link_url ? savedLinkUrl : undefined}
              />
            </div>
          )}
        </div>
        <div className="pt-3.5 border-t border-hs-border-strong/60 space-y-2.5">
          <div className="flex items-center gap-2.5">
            <Button variant="secondary" onClick={() => void runCheck('test')} disabled={testing} className="inline-flex items-center gap-1.5">
              <RotateCw className={`w-3.5 h-3.5 ${testing ? 'animate-spin' : ''}`} aria-hidden />
              {testing ? t('settings.integrationsPage.mealie.testing') : t('settings.integrationsPage.mealie.testButton')}
            </Button>
            <FieldHint>{t('settings.integrationsPage.mealie.testHelp')}</FieldHint>
          </div>
          {shownResult && <MealieTestResult result={shownResult.check} />}
          {shownResult?.check.ok && shownResult.plan === 'home' && <MealPlanQuestion key={shownResult.n} />}
          {shownResult?.check.ok && shownResult.plan === 'mealie' && (
            <p className="text-xs text-hs-text-muted">
              {t('settings.integrationsPage.mealie.planQuestion.onMealie')}{' '}
              <Link href={MEALS_PLAN_SOURCE} className="font-medium text-hs-accent hover:text-hs-accent-hover">
                {t('settings.integrationsPage.mealie.planQuestion.mealsSettingsLink')} &rarr;
              </Link>
            </p>
          )}
        </div>
      </div>
    </IntegrationCard>
  );
}

const PROBLEM_PILL: Record<MealieProblem, string> = {
  'not-connected': 'notConnected',
  token: 'tokenRefused',
  setup: 'cantUse',
  unreachable: 'notAnswering',
};

/** The pill for what a check found, once both boxes are saved: the problem every meal surface names, or that the check itself got no answer. */
function checkPill(check: MealieCheck, t: TranslateFn): { label: string; type: 'connected' | 'partial' } {
  if (check.ok) return { label: t('settings.integrationsPage.status.connected'), type: 'connected' };
  const words = check.failure === 'network' ? 'couldNotCheck' : PROBLEM_PILL[mealieProblem(check.failure)];
  return { label: t(`settings.integrationsPage.mealie.${words}`), type: 'partial' };
}

/** What a check found, in a plain sentence. */
function MealieTestResult({ result }: { result: MealieCheck }) {
  const t = useTranslate('editor');
  if (result.ok) {
    return (
      <Notice
        tone="success"
        icon={CircleCheck}
        role="status"
        testId="mealie-test-result"
        title={t('settings.integrationsPage.mealie.result.connected', { household: result.household, version: result.version })}
      >
        <p className="text-hs-text-muted">{t('settings.integrationsPage.mealie.result.checkedNow')}</p>
      </Notice>
    );
  }
  const base = `settings.integrationsPage.mealie.result.${result.failure}`;
  return (
    <Notice
      tone="warning"
      icon={TriangleAlert}
      role="status"
      testId="mealie-test-result"
      title={t(`${base}.title`, { version: result.version ?? '' })}
    >
      <p className="text-hs-text-muted">{t(`${base}.body`)}</p>
    </Notice>
  );
}

type QuestionStep = 'asking' | 'switching' | 'switched' | 'undoing' | 'closed';

/**
 * "Use Mealie for your meal plan?", asked under a connected answer while the
 * plan still lives in Home Screens: the moment Mealie is set up is when the
 * family is ready to choose. Use Mealie makes the same change as the choice on
 * the Meals page, which stays where it is for changing it later. Nothing
 * about the answer is kept: Not now closes it until the next save or Test.
 */
function MealPlanQuestion() {
  const t = useTranslate('editor');
  const titleId = useId();
  const [step, setStep] = useState<QuestionStep>('asking');
  const [failed, setFailed] = useState(false);

  const move = async (source: 'mealie' | undefined, busy: QuestionStep, done: QuestionStep, from: QuestionStep) => {
    setStep(busy);
    setFailed(false);
    try {
      await saveMealPlanSource(editorFetch, source);
      setStep(done);
    } catch {
      setStep(from);
      setFailed(true);
    }
  };

  if (step === 'closed') return null;
  const switched = step === 'switched' || step === 'undoing';
  const failedLine = failed && (
    <p className="ml-[30px] mt-1.5 flex items-center gap-1.5 text-xs text-hs-danger" role="alert">
      <TriangleAlert className="w-3 h-3 shrink-0" aria-hidden />
      {t('settings.integrationsPage.mealie.planQuestion.failed')}
    </p>
  );

  return (
    <div
      data-testid="mealie-plan-question"
      role={switched ? 'status' : 'group'}
      aria-labelledby={titleId}
      className="rounded-lg border border-hs-border-strong bg-hs-panel p-3"
    >
      <div className="flex items-center gap-2">
        <span className="w-[22px] h-[22px] rounded-full bg-hs-meal-hover text-hs-meal flex items-center justify-center shrink-0" aria-hidden>
          <CookingPot className="w-[13px] h-[13px]" strokeWidth={2.4} />
        </span>
        <p id={titleId} className="text-[13px] leading-[18px] font-semibold text-hs-text-primary">
          {t(switched ? 'settings.integrationsPage.mealie.planQuestion.switched' : 'settings.integrationsPage.mealie.planQuestion.title')}
        </p>
      </div>
      {switched ? (
        <>
          {failedLine}
          <div className="ml-[30px] mt-2 flex items-center gap-3.5">
            <Button variant="secondary" size="sm" disabled={step === 'undoing'} onClick={() => void move(undefined, 'undoing', 'asking', 'switched')}>
              {t('settings.integrationsPage.mealie.planQuestion.undo')}
            </Button>
            <Link href={MEALS_PLAN_SOURCE} className="text-xs font-medium text-hs-accent hover:text-hs-accent-hover">
              {t('settings.integrationsPage.mealie.planQuestion.mealsSettingsLink')} &rarr;
            </Link>
          </div>
        </>
      ) : (
        <>
          <p className="ml-[30px] mt-1.5 text-xs leading-[17px] text-hs-text-muted">
            {t('settings.integrationsPage.mealie.planQuestion.body')}
          </p>
          {failedLine}
          <div className="ml-[30px] mt-2.5 flex items-center gap-2">
            <Button variant="primary" disabled={step === 'switching'} onClick={() => void move('mealie', 'switching', 'switched', 'asking')}>
              {t(step === 'switching' ? 'settings.integrationsPage.mealie.planQuestion.switching' : 'settings.integrationsPage.mealie.planQuestion.useButton')}
            </Button>
            <Button variant="ghost" disabled={step === 'switching'} onClick={() => setStep('closed')}>
              {t('settings.integrationsPage.mealie.planQuestion.notNow')}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
