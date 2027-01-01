'use client';

import { useState } from 'react';
import { Plus, RectangleHorizontal, RectangleVertical } from 'lucide-react';
import { useTranslate } from '@/i18n';
import TemplateSketch from '@/components/templates/TemplateSketch';
import { aspectBox } from '@/lib/aspect-box';
import { TEMPLATE_CATALOG, loadTemplate } from '@/lib/templates';
import { applyStarterLayout, withBlankScreen } from '@/lib/setup-wizard';
import { ChoiceCard, StepFrame } from './SetupParts';
import { patchConfig } from './setup-save';
import type { SetupStepProps } from './setup-context';

const BLANK = 'blank';
/** A look that is none of the templates as they come: somebody changed it, so it is left alone unless another is picked. */
const KEPT = 'kept';

/**
 * What the screen shows to begin with: every starter template drawn as a
 * small picture of where its cards sit, for the way this screen stands, or a
 * blank screen.
 */
export default function SetupLookStep({ view, questions, busy, error, run, goNext, goBack, skipAll }: SetupStepProps) {
  const t = useTranslate('core');
  const { orientation } = view.screen;
  // What is on the screen already, when setup put it there on an earlier pass.
  // Known by its cards, never its name: the name is in whatever language it was picked in.
  const saved = view.lookId;
  const [picked, setPicked] = useState<string>(saved ?? (view.lookName ? KEPT : 'family-dashboard'));

  const save = () => {
    if (picked === KEPT) return goNext();
    // The look already there stays as it is, with anything changed on it since,
    // unless the screen was turned after it was picked: then it is put on again for the new shape.
    if (picked === saved && view.lookFits) return goNext();
    if (picked === BLANK && view.lookName === null) return goNext();
    void run(async () => {
      if (picked === BLANK) {
        await patchConfig((config) => withBlankScreen(config, view.firstScreenName));
        return;
      }
      const meta = TEMPLATE_CATALOG.find((tpl) => tpl.id === picked);
      const words = view.templates.find((tpl) => tpl.id === picked)?.words ?? {};
      if (!meta) throw new Error('No such template');
      const layout = await loadTemplate(meta, orientation, (key) => words[key] ?? key);
      await patchConfig((config) => applyStarterLayout(config, layout));
    }, goNext, t('setup.look.failed'));
  };

  const Shape = orientation === 'portrait' ? RectangleVertical : RectangleHorizontal;
  return (
    <StepFrame
      question="look"
      questions={questions}
      title={t('setup.look.title')}
      lede={t('setup.look.lede')}
      wide
      onSkipAll={skipAll}
      error={error}
      footer={{ onBack: goBack, onSkip: goNext, onNext: save, busy }}
    >
      <div className="-mt-2.5 mb-[18px] flex">
        <span className="inline-flex items-center gap-[7px] rounded-full border border-hs-border-strong bg-hs-panel px-[11px] py-[5px] text-[12.5px] text-hs-text-secondary">
          <Shape className="h-3.5 w-3.5 text-hs-text-muted" aria-hidden /> {t(`setup.look.for.${orientation}`)}
        </span>
      </div>
      <div
        role="radiogroup"
        aria-label={t('setup.look.title')}
        className={orientation === 'portrait'
          ? 'grid grid-cols-2 gap-[11px] sm:grid-cols-4 sm:gap-3.5 lg:grid-cols-6'
          : 'grid grid-cols-2 gap-[11px] sm:grid-cols-3 sm:gap-3.5 lg:grid-cols-4'}
      >
        {view.templates.map((template) => {
          const sketch = template[orientation];
          const selected = picked === template.id;
          return (
            <ChoiceCard key={template.id} selected={selected} onSelect={() => setPicked(template.id)} data-testid={`setup-look-${template.id}`} className="px-[9px] pb-[11px] pt-[9px] text-left">
              {sketch
                ? <TemplateSketch sketch={sketch} selected={selected} />
                : <div className="w-full rounded-md border border-hs-border bg-hs-canvas" style={orientation === 'portrait' ? aspectBox(9, 16) : aspectBox(16, 9)} />}
              <div className="mx-0.5 mb-0.5 mt-[9px] text-[13.5px] font-semibold text-hs-text-primary">{template.name}</div>
              <div className="mx-0.5 text-xs leading-snug text-hs-text-muted">{template.description}</div>
            </ChoiceCard>
          );
        })}
        <ChoiceCard selected={picked === BLANK} onSelect={() => setPicked(BLANK)} data-testid="setup-look-blank" className="px-[9px] pb-[11px] pt-[9px] text-left">
          <div
            className="flex w-full items-center justify-center rounded-md border-[1.5px] border-dashed border-hs-border-strong text-hs-text-faint"
            style={orientation === 'portrait' ? aspectBox(9, 16) : aspectBox(16, 9)}
          >
            <Plus className="h-5 w-5" aria-hidden />
          </div>
          <div className="mx-0.5 mb-0.5 mt-[9px] text-[13.5px] font-semibold text-hs-text-primary">{t('setup.look.blank')}</div>
          <div className="mx-0.5 text-xs leading-snug text-hs-text-muted">{t('setup.look.blankHint')}</div>
        </ChoiceCard>
      </div>
    </StepFrame>
  );
}
