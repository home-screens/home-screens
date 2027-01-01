'use client';

import type { ReactNode } from 'react';
import clsx from 'clsx';
import { ArrowRight, Check, ChevronLeft } from 'lucide-react';
import HomeScreensLogo from '@/components/brand/HomeScreensLogo';
import Spinner from '@/components/ui/Spinner';
import Notice from '@/components/ui/Notice';
import { FOCUS_RING_CLASS } from '@/components/ui/input-classes';
import { useTranslate } from '@/i18n';
import type { SetupQuestion } from '@/lib/setup-wizard';

/** The text boxes of the setup pages: roomier than the editor's, for a thumb as well as a mouse. */
export const SETUP_INPUT_CLASS =
  'h-12 w-full min-w-0 rounded-lg border border-hs-border-strong bg-hs-input px-3.5 sm:h-11 text-[15px] text-hs-text-primary placeholder:text-hs-text-faint focus:border-hs-accent focus:outline-none focus:ring-2 focus:ring-hs-accent-ring';

const BUTTON_BASE = `inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${FOCUS_RING_CLASS}`;
const BUTTON_LOOKS = {
  primary: 'bg-hs-accent text-white hover:bg-hs-accent-hover',
  secondary: 'border border-hs-border-strong bg-hs-card text-hs-text-primary hover:bg-hs-hover',
  ghost: 'text-hs-text-muted hover:text-hs-text-body',
} as const;

/** A button of the setup pages. `lg` is the one big action of a page. */
export function SetupButton({ look = 'secondary', size = 'md', busy = false, className, children, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  look?: keyof typeof BUTTON_LOOKS;
  size?: 'md' | 'lg';
  /** Working on it: a spinner in front, and no second press. */
  busy?: boolean;
}) {
  return (
    <button
      type="button"
      {...rest}
      disabled={rest.disabled || busy}
      className={clsx(BUTTON_BASE, BUTTON_LOOKS[look], size === 'lg' ? 'h-12 px-5 text-[15px]' : 'h-12 px-4 text-sm sm:h-[42px]', className)}
    >
      {busy && <Spinner />}
      {children}
    </button>
  );
}

/** "Step 2 of 5" over a bar with one piece per question. */
function Progress({ index, total, name }: { index: number; total: number; name: string }) {
  const t = useTranslate('core');
  return (
    <div className="mb-6">
      <div className="mb-2 flex justify-between text-[12.5px] text-hs-text-muted">
        <span>{t('setup.stepOf', { n: index + 1, total })}</span>
        <b className="font-semibold text-hs-text-secondary">{name}</b>
      </div>
      <div className="flex gap-1.5" aria-hidden>
        {Array.from({ length: total }, (_, i) => (
          <i key={i} className={clsx('block h-1 flex-1 rounded-full', i < index ? 'bg-hs-accent' : i === index ? 'bg-hs-accent-hover' : 'bg-hs-border-strong')} />
        ))}
      </div>
    </div>
  );
}

export interface StepFooter {
  onBack?: () => void;
  /** "Skip this step", or the step's own way of saying it ("Not now"). */
  onSkip?: () => void;
  skipLabel?: string;
  /** Drawn as a button beside Next instead of a quiet link (the password's "Not now"). */
  skipAsButton?: boolean;
  onNext: () => void;
  nextLabel?: string;
  nextDisabled?: boolean;
  busy?: boolean;
}

/**
 * The frame every setup page sits in: the logo and "Skip setup" on top, one
 * column in the middle, and Back, Skip and Next underneath. On a phone the
 * three sit on a bar at the bottom of the screen, within reach of a thumb.
 */
export function StepFrame({ question, questions, title, lede, pre, center = false, wide = false, onSkipAll, footer, error, children }: {
  /** The question this page asks; none for Welcome and the last page, which carry no progress bar. */
  question?: SetupQuestion;
  questions: readonly SetupQuestion[];
  title: string;
  lede?: string;
  /** Drawn over the title (the logo on Welcome, the tick on the last page). */
  pre?: ReactNode;
  center?: boolean;
  /** Room for the grid of looks. */
  wide?: boolean;
  onSkipAll?: () => void;
  footer?: StepFooter;
  /** What went wrong with the last save, in words. */
  error?: string | null;
  children: ReactNode;
}) {
  const t = useTranslate('core');
  const index = question ? questions.indexOf(question) : -1;
  return (
    <div className="flex min-h-screen flex-col">
      <header className="flex flex-none items-center justify-between gap-3 px-[18px] pb-1.5 pt-2.5 sm:px-8 sm:py-[22px]">
        <HomeScreensLogo />
        {onSkipAll && (
          <button type="button" onClick={onSkipAll} className={clsx('-my-2 min-h-11 min-w-0 rounded text-right text-[13.5px] leading-tight sm:my-0 sm:min-h-0 text-hs-text-muted hover:text-hs-text-body', FOCUS_RING_CLASS)}>
            {t('setup.skipAll')}
          </button>
        )}
      </header>
      <main className={clsx('flex flex-1 justify-center px-[18px] pt-3.5 sm:px-8 sm:pb-6 sm:pt-[18px]', footer ? 'pb-36' : 'pb-8')}>
        <div className={clsx('w-full', wide ? 'sm:max-w-[1000px]' : 'sm:max-w-[560px]', center && 'text-center')}>
          {question && index >= 0 && <Progress index={index} total={questions.length} name={t(`setup.names.${question}`)} />}
          {pre}
          <h1 className="mb-2 text-[23px] font-semibold leading-tight tracking-[-0.01em] text-hs-text-primary sm:text-[26px]">{title}</h1>
          {lede && <p className="mb-5 text-[14.5px] leading-normal text-hs-text-muted sm:mb-[26px] sm:text-[15px]">{lede}</p>}
          {children}
          {error && <Notice tone="danger" role="alert" className="mt-4 text-left">{error}</Notice>}
          {footer && <Footer {...footer} />}
        </div>
      </main>
    </div>
  );
}

function Footer({ onBack, onSkip, skipLabel, skipAsButton, onNext, nextLabel, nextDisabled, busy }: StepFooter) {
  const t = useTranslate('core');
  const skipText = skipLabel ?? t('setup.skipStep');
  const skipLink = onSkip && !skipAsButton && (
    <button type="button" onClick={onSkip} disabled={busy} className={clsx('min-h-11 rounded px-3 text-[13.5px] text-hs-text-muted hover:text-hs-text-body sm:min-h-0 sm:px-0', FOCUS_RING_CLASS)}>
      {skipText}
    </button>
  );
  return (
    <div
      data-testid="setup-footer"
      className="fixed inset-x-0 bottom-0 z-10 border-t border-hs-border bg-hs-panel px-[18px] pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-2.5 sm:static sm:mt-[30px] sm:flex sm:items-center sm:gap-3.5 sm:bg-transparent sm:px-0 sm:pb-0 sm:pt-5"
    >
      {/* A phone: the quiet link on its own line, then the buttons across. */}
      {skipLink && <div className="-mt-1.5 mb-1 text-center sm:hidden">{skipLink}</div>}
      <div className="flex gap-2.5 sm:contents">
        {/* A boxed arrow on a phone, the word beside it on anything wider. The
            wrappers do the hiding: the button's own display would win over `hidden`. */}
        {onBack && (
          <span className="flex sm:hidden">
            <SetupButton look="secondary" onClick={onBack} disabled={busy} aria-label={t('setup.back')} className="h-12 w-12 !px-0">
              <ChevronLeft className="h-4 w-4" aria-hidden />
            </SetupButton>
          </span>
        )}
        {onBack && (
          <span className="hidden sm:flex">
            <SetupButton look="ghost" onClick={onBack} disabled={busy} className="!px-2.5">
              <ChevronLeft className="h-4 w-4" aria-hidden /> {t('setup.back')}
            </SetupButton>
          </span>
        )}
        <span className="hidden flex-1 sm:block" />
        {skipLink && <span className="hidden sm:inline">{skipLink}</span>}
        {onSkip && skipAsButton && (
          <SetupButton look="secondary" onClick={onSkip} disabled={busy} className="h-12 flex-1 sm:h-[42px] sm:flex-none">{skipText}</SetupButton>
        )}
        <SetupButton look="primary" onClick={onNext} disabled={nextDisabled} busy={busy} data-testid="setup-next" className="h-12 flex-1 sm:h-[42px] sm:flex-none">
          {nextLabel ?? t('setup.next')}
          {!nextLabel && <ArrowRight className="hidden h-4 w-4 sm:block" aria-hidden />}
        </SetupButton>
      </div>
    </div>
  );
}

/** One of two or more big pick-one cards (which way the screen stands, which look). */
export function ChoiceCard({ selected, onSelect, disabled, className, children, ...rest }: {
  selected: boolean;
  onSelect: () => void;
  disabled?: boolean;
  className?: string;
  children: ReactNode;
} & Pick<React.ButtonHTMLAttributes<HTMLButtonElement>, 'aria-label'> & { 'data-testid'?: string }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      disabled={disabled}
      onClick={onSelect}
      {...rest}
      className={clsx(
        'relative flex flex-col justify-start rounded-xl border text-center transition-colors disabled:opacity-60',
        FOCUS_RING_CLASS,
        selected ? 'border-hs-accent bg-hs-accent-soft ring-1 ring-hs-accent' : 'border-hs-border-strong bg-hs-panel hover:border-hs-text-faint',
        className,
      )}
    >
      {selected && (
        <span className="absolute right-2.5 top-2.5 z-[2] flex h-[22px] w-[22px] items-center justify-center rounded-full bg-hs-accent text-white" aria-hidden>
          <Check className="h-3.5 w-3.5" />
        </span>
      )}
      {children}
    </button>
  );
}

/** Two or three choices side by side, each with a small line under its name (°F over "Fahrenheit"). */
export function SegmentedChoice<T extends string>({ label, value, options, onChange }: {
  label: string;
  value: T;
  options: readonly { value: T; label: string; hint?: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <div>
      <div className="mb-[7px] text-[13.5px] font-medium text-hs-text-secondary">{label}</div>
      <div role="radiogroup" aria-label={label} className="flex gap-[3px] rounded-[10px] border border-hs-border-strong bg-hs-input p-[3px]">
        {options.map((option) => {
          const on = option.value === value;
          return (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => onChange(option.value)}
              className={clsx(
                'flex-1 rounded-[7px] px-2 py-[9px] text-center text-[13.5px] font-medium leading-tight',
                FOCUS_RING_CLASS,
                on ? 'bg-hs-accent-soft text-hs-text-primary ring-1 ring-inset ring-hs-accent' : 'text-hs-text-muted hover:text-hs-text-body',
              )}
            >
              {option.label}
              {option.hint && <small className={clsx('mt-px block text-[11.5px] font-normal', on ? 'text-hs-text-secondary' : 'text-hs-text-faint')}>{option.hint}</small>}
            </button>
          );
        })}
      </div>
    </div>
  );
}
