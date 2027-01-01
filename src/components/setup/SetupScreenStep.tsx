'use client';

import { useState } from 'react';
import clsx from 'clsx';
import { Lightbulb, Monitor } from 'lucide-react';
import { useTranslate } from '@/i18n';
import { CHECKBOX_CLASS } from '@/components/ui/input-classes';
import { withScreenOrientation, type ScreenOrientation } from '@/lib/setup-wizard';
import { ChoiceCard, StepFrame } from './SetupParts';
import { patchConfig } from './setup-save';
import type { SetupStepProps } from './setup-context';

/** A small picture of a screen standing up or lying down. */
function ScreenPicture({ orientation, selected }: { orientation: ScreenOrientation; selected: boolean }) {
  const bars = orientation === 'portrait' ? 6 : 4;
  return (
    <div className="mb-3 flex h-[104px] items-center justify-center sm:h-32" aria-hidden>
      <div
        className={clsx(
          'flex flex-col gap-1.5 rounded-lg border-[3px] bg-hs-canvas p-2 sm:p-2.5',
          selected ? 'border-hs-accent-hover' : 'border-hs-border-strong',
          orientation === 'portrait' ? 'h-24 w-14 sm:h-[118px] sm:w-[70px]' : 'h-[70px] w-[118px] sm:h-[88px] sm:w-[150px]',
        )}
      >
        {Array.from({ length: bars }, (_, i) => (
          <i key={i} className={clsx('block rounded-[3px] bg-hs-border-strong', i === 0 ? 'h-4 w-[70%]' : 'h-[7px]', i === 2 && 'w-3/5')} />
        ))}
      </div>
    </div>
  );
}

/**
 * Which way the screen stands. Each pick is saved as it is made, so a panel
 * plugged into the hub turns while the family is looking at it.
 */
export default function SetupScreenStep({ view, questions, busy, error, run, goNext, goBack, skipAll }: SetupStepProps) {
  const t = useTranslate('core');
  const [orientation, setOrientation] = useState<ScreenOrientation>(view.screen.orientation);
  const [flipped, setFlipped] = useState(view.screen.flipped);

  const save = (next: ScreenOrientation, nextFlipped: boolean, then?: () => void) =>
    run(async () => { await patchConfig((config) => withScreenOrientation(config, next, nextFlipped)); }, then);
  const pick = (next: ScreenOrientation) => {
    if (next === orientation) return;
    setOrientation(next);
    void save(next, flipped);
  };
  const flip = (next: boolean) => {
    setFlipped(next);
    void save(orientation, next);
  };

  const size = orientation === 'portrait'
    ? { width: Math.min(view.screen.width, view.screen.height), height: Math.max(view.screen.width, view.screen.height) }
    : { width: Math.max(view.screen.width, view.screen.height), height: Math.min(view.screen.width, view.screen.height) };

  return (
    <StepFrame
      question="screen"
      questions={questions}
      title={t('setup.screen.title')}
      lede={t('setup.screen.lede')}
      onSkipAll={skipAll}
      error={error}
      // Next saves what is showing, so a size nobody had read yet is settled too.
      footer={{ onBack: goBack, onSkip: goNext, onNext: () => void save(orientation, flipped, goNext), busy }}
    >
      <div role="radiogroup" aria-label={t('setup.screen.title')} className="mb-4 grid grid-cols-2 gap-3.5">
        {(['portrait', 'landscape'] as const).map((option) => (
          <ChoiceCard key={option} selected={orientation === option} onSelect={() => pick(option)} data-testid={`setup-orientation-${option}`} className="px-4 pb-4 pt-[18px]">
            <ScreenPicture orientation={option} selected={orientation === option} />
            <div className="text-[15.5px] font-semibold text-hs-text-primary">{t(`setup.screen.${option}`)}</div>
            <div className="mt-0.5 text-[13px] text-hs-text-muted">{t(`setup.screen.${option}Hint`)}</div>
          </ChoiceCard>
        ))}
      </div>
      {/* Only a screen plugged into the hub is turned from here; any other turns itself. */}
      {view.hubScreen && (
        <>
          <label className="mb-3.5 flex cursor-pointer items-start gap-3 rounded-xl border border-hs-border bg-hs-panel px-3.5 py-[13px] text-left">
            <input type="checkbox" checked={flipped} onChange={(e) => flip(e.target.checked)} className={clsx(CHECKBOX_CLASS, 'mt-0.5 !size-5')} />
            <span>
              <b className="text-sm font-medium text-hs-text-primary">{t('setup.screen.flipped')}</b>
              <br />
              <span className="text-[12.5px] text-hs-text-faint">{t('setup.screen.flippedHint')}</span>
            </span>
          </label>
          <div className="flex items-start gap-2.5 rounded-xl border border-hs-warning/30 bg-hs-warning/5 px-3.5 py-3 text-left text-[13.5px] text-hs-text-secondary">
            <Lightbulb className="mt-px h-[17px] w-[17px] flex-none text-hs-warning" aria-hidden />
            <span>{t('setup.screen.tip')}</span>
          </div>
        </>
      )}
      {size.width > 0 && size.height > 0 && (
        <p className="mt-3.5 flex items-center gap-2 text-[12.5px] text-hs-text-faint">
          <Monitor className="h-3.5 w-3.5" aria-hidden /> {t('setup.screen.size', { width: size.width, height: size.height })}
        </p>
      )}
    </StepFrame>
  );
}
