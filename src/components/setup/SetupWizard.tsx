'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArchiveRestore, ArrowRight, Globe, LayoutTemplate, Lock, MapPin, Monitor, Users } from 'lucide-react';
import { useTranslate } from '@/i18n';
import { HomeScreensMark } from '@/components/brand/HomeScreensLogo';
import { FOCUS_RING_CLASS } from '@/components/ui/input-classes';
import { settingsPath } from '@/lib/settings-route';
import { withLanguage, withSetupComplete, type SetupQuestion, type SetupStep } from '@/lib/setup-wizard';
import { FIRST_SCREEN_NAME } from '@/lib/first-screen-name';
import { EDITOR_WITH_PLUS, forgetPlusLink, keepPlusLink } from '@/lib/plus-link';
import type { SetupView } from '@/lib/setup-view';
import type { FamilyResponse } from '@/types/family';
import { SETUP_INPUT_CLASS, SetupButton, StepFrame } from './SetupParts';
import { patchConfig } from './setup-save';
import type { SetupStepProps } from './setup-context';
import SetupScreenStep from './SetupScreenStep';
import SetupPlaceStep from './SetupPlaceStep';
import SetupPeopleStep from './SetupPeopleStep';
import SetupLookStep from './SetupLookStep';
import SetupLockStep from './SetupLockStep';
import SetupDoneStep from './SetupDoneStep';

const QUESTION_ICONS: Record<SetupQuestion, typeof Monitor> = {
  screen: Monitor,
  place: MapPin,
  people: Users,
  look: LayoutTemplate,
  lock: Lock,
};

const QUESTION_STEPS: Record<SetupQuestion, (props: SetupStepProps) => React.ReactNode> = {
  screen: (props) => <SetupScreenStep {...props} />,
  place: (props) => <SetupPlaceStep {...props} />,
  people: (props) => <SetupPeopleStep {...props} />,
  look: (props) => <SetupLookStep {...props} />,
  lock: (props) => <SetupLockStep {...props} />,
};

function stepAddress(step: SetupStep): string {
  return step === 'welcome' ? '/setup' : `/setup?step=${step}`;
}

/**
 * The first visit to a brand-new hub: a welcome, a few questions and a last
 * page that hands over. The step is in the address (`?step=`), the server
 * hands each page what is saved so far, and each answer is saved as its page
 * is left, so a reload or a second device picks up where this one is.
 */
export default function SetupWizard({ view, step, family }: { view: SetupView; step: SetupStep; family: FamilyResponse }) {
  const t = useTranslate('core');
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const questions = view.steps.filter((s): s is SetupQuestion => s !== 'welcome' && s !== 'done');

  // The page's own language mark comes from the saved language, which on a
  // new hub is still English: say the one these pages are really written in,
  // so a screen reader and the browser's translate offer get it right.
  useEffect(() => {
    document.documentElement.lang = view.locale;
  }, [view.locale]);

  // A page shown again by the browser's Back comes from its memory, as it was
  // first drawn, with answers given since missing from it. Asking the hub
  // again on every arrival brings what is saved now, and `view.stamp` in each
  // step's key starts the step over from it when it differs.
  useEffect(() => {
    if (step !== 'done') router.refresh();
  }, [step, router]);

  // Came by the link for Home Screens Plus: remembered until setup hands over to the editor.
  const [plus, setPlus] = useState(false);
  useEffect(() => {
    setPlus(keepPlusLink());
  }, []);

  const go = useCallback((next: SetupStep) => {
    setError(null);
    router.push(stepAddress(next));
  }, [router]);

  const run = useCallback<SetupStepProps['run']>(async (work, then, failedText) => {
    setBusy(true);
    setError(null);
    try {
      await work();
      // What comes next may still be saving (the last step takes the mark off): the buttons wait for it too.
      await then?.();
    } catch {
      setError(failedText ?? t('setup.saveFailed'));
    } finally {
      setBusy(false);
    }
  }, [t]);

  // Setup is over: the mark comes off, then the page is loaded afresh, so
  // whatever opens next reads a hub that is set up.
  const finish = useCallback((address: string) => {
    return run(async () => {
      // Pages that opened in the browser's language and were left without
      // "Let's go" still make that language the household's.
      await patchConfig((config) => withSetupComplete(
        view.localeSaved ? config : withLanguage(config, view.locale, view.firstScreenName),
      ));
      window.location.href = address;
      // Keep the buttons waiting until the next page is here.
      await new Promise(() => {});
    });
  }, [run, view.localeSaved, view.locale, view.firstScreenName]);

  const index = view.steps.indexOf(step);
  const goNext = () => {
    const next = view.steps[index + 1];
    if (!next || next === 'done') return finish(stepAddress('done'));
    go(next);
  };
  const goBack = () => go(view.steps[Math.max(0, index - 1)]);
  const skipAll = () => {
    if (plus) forgetPlusLink();
    void finish(plus ? EDITOR_WITH_PLUS : '/');
  };

  if (step === 'done') return <SetupDoneStep view={view} family={family} />;

  const props: SetupStepProps = { view, family, questions, busy, error, setError, run, goNext, goBack, skipAll };
  if (step !== 'welcome') return <div key={`${step}:${view.stamp}`}>{QUESTION_STEPS[step](props)}</div>;

  const changeLanguage = (locale: string) => {
    void run(async () => {
      // The first screen goes back to the name a new hub gives it, so Let's go names it in the language picked.
      await patchConfig((config) => withLanguage(config, locale, FIRST_SCREEN_NAME, view.firstScreenName));
      // The whole page is read again in the new language.
      window.location.reload();
      await new Promise(() => {});
    });
  };
  // Starting makes the language that is showing the household's, and gives
  // the first screen its name in it.
  const start = () => void run(async () => {
    await patchConfig((config) => withLanguage(config, view.locale, view.firstScreenName));
  }, goNext);

  return (
    <StepFrame
      questions={questions}
      center
      pre={<HomeScreensMark className="mx-auto mb-[18px] h-[60px] w-[60px] rounded-[20px] sm:mb-[22px] sm:h-[72px] sm:w-[72px] sm:rounded-3xl" glyphClassName="h-[42px] w-[42px] sm:h-[50px] sm:w-[50px]" />}
      title={t('setup.welcome.title')}
      lede={t('setup.welcome.lede')}
      onSkipAll={skipAll}
      error={error}
    >
      <div className="mb-[18px] text-left">
        <label htmlFor="setup-language" className="mb-[7px] flex items-center gap-[7px] text-[13.5px] font-medium text-hs-text-secondary">
          <Globe className="h-4 w-4 text-hs-text-muted" aria-hidden /> {t('setup.welcome.language')}
        </label>
        <select id="setup-language" value={view.locale} disabled={busy} onChange={(e) => changeLanguage(e.target.value)} className={SETUP_INPUT_CLASS}>
          {view.languages.map((language) => <option key={language.tag} value={language.tag}>{language.name}</option>)}
        </select>
        <p className="mt-[7px] text-[12.5px] text-hs-text-faint">{t(view.localeSaved ? 'setup.welcome.languageHintSaved' : 'setup.welcome.languageHint')}</p>
      </div>
      <div className="mb-6 mt-1 rounded-xl border border-hs-border bg-hs-panel px-[18px] py-4 text-left">
        <div className="mb-2.5 text-xs font-semibold uppercase tracking-[0.06em] text-hs-text-faint">{t('setup.welcome.ahead')}</div>
        <ol className="grid gap-[9px]">
          {questions.map((question) => {
            const Icon = QUESTION_ICONS[question];
            return (
              <li key={question} className="flex items-center gap-[11px] text-sm text-hs-text-secondary">
                <Icon className="h-[17px] w-[17px] flex-none text-hs-text-muted" aria-hidden /> {t(`setup.welcome.asks.${question}`)}
              </li>
            );
          })}
        </ol>
      </div>
      <SetupButton look="primary" size="lg" onClick={start} busy={busy} data-testid="setup-start" className="w-full">
        {t('setup.welcome.start')} <ArrowRight className="h-4 w-4" aria-hidden />
      </SetupButton>
      <p className="mt-[18px] inline-flex flex-wrap items-center justify-center gap-[7px] text-[13.5px] text-hs-text-muted">
        <ArchiveRestore className="h-4 w-4" aria-hidden /> {t('setup.welcome.restoreLead')}
        {/* A plain link: Settings is a full page of the editor, loaded afresh. */}
        <a href={settingsPath({ kind: 'defaults', page: 'data' })} className={`rounded text-hs-accent-hover hover:underline ${FOCUS_RING_CLASS}`}>
          {t('setup.welcome.restoreLink')}
        </a>
      </p>
    </StepFrame>
  );
}
