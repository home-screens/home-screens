'use client';

import { publicFetch } from '@/lib/hub-request';
import { useState } from 'react';
import clsx from 'clsx';
import { Check, Eye, EyeOff, ShieldCheck } from 'lucide-react';
import { useTranslate } from '@/i18n';
import { FOCUS_RING_CLASS } from '@/components/ui/input-classes';
import { MIN_PASSWORD_LENGTH } from '@/lib/password-rules';
import { SETUP_INPUT_CLASS, StepFrame } from './SetupParts';
import type { SetupStepProps } from './setup-context';

/**
 * A password, last on purpose: it is the one step that changes who can get
 * in, so leaving part-way never locks anybody out of a half-made home. The
 * first password needs no old one and signs this browser in.
 */
export default function SetupLockStep({ questions, busy, error, setError, run, goNext, goBack, skipAll }: SetupStepProps) {
  const t = useTranslate('core');
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [shown, setShown] = useState(false);
  const [checked, setChecked] = useState(false);

  const tooShort = password.length < MIN_PASSWORD_LENGTH;
  const mismatch = password !== again;

  const turnOn = () => {
    setChecked(true);
    setError(null);
    if (tooShort || mismatch) return;
    let said: string | null = null;
    void run(async () => {
      // Not `editorFetch`: nobody is signed in yet, and a refusal here is said on this page.
      const res = await publicFetch('/api/auth/password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ newPassword: password }),
      });
      if (res.ok) return;
      const body = (await res.json().catch(() => null)) as { retryAfterMinutes?: number } | null;
      if (res.status === 429) said = t('errors.tooManyTries', { minutes: body?.retryAfterMinutes ?? 15 });
      throw new Error(`Password save failed: ${res.status}`);
    }, goNext).then(() => { if (said) setError(said); });
  };

  const Toggle = shown ? EyeOff : Eye;
  return (
    <StepFrame
      question="lock"
      questions={questions}
      pre={(
        <div className="mb-[18px] flex h-[52px] w-[52px] items-center justify-center rounded-2xl border border-hs-accent-ring bg-hs-accent-soft text-hs-accent-hover" aria-hidden>
          <ShieldCheck className="h-[26px] w-[26px]" />
        </div>
      )}
      title={t('setup.lock.title')}
      lede={t('setup.lock.lede')}
      onSkipAll={skipAll}
      error={error}
      footer={{ onBack: goBack, onSkip: goNext, skipLabel: t('setup.lock.notNow'), skipAsButton: true, onNext: turnOn, nextLabel: t('setup.lock.turnOn'), busy }}
    >
      <form className="text-left" onSubmit={(e) => { e.preventDefault(); turnOn(); }}>
        <label htmlFor="setup-password" className="mb-[7px] block text-[13.5px] font-medium text-hs-text-secondary">{t('setup.lock.password')}</label>
        <div className="relative">
          <input
            id="setup-password"
            type={shown ? 'text' : 'password'}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="new-password"
            aria-describedby="setup-password-hint"
            aria-invalid={checked && tooShort}
            className={clsx(SETUP_INPUT_CLASS, 'pr-12', checked && tooShort && '!border-hs-danger')}
          />
          <button
            type="button"
            onClick={() => setShown((s) => !s)}
            aria-label={t(shown ? 'setup.lock.hide' : 'setup.lock.show')}
            className={clsx('absolute right-0.5 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-md text-hs-text-faint hover:text-hs-text-body', FOCUS_RING_CLASS)}
          >
            <Toggle className="h-[18px] w-[18px]" aria-hidden />
          </button>
        </div>
        <p id="setup-password-hint" className={clsx('mb-[18px] mt-[7px] text-[12.5px]', checked && tooShort ? 'text-hs-danger' : 'text-hs-text-faint')}>
          {t('setup.lock.minHint', { min: MIN_PASSWORD_LENGTH })}
        </p>

        <label htmlFor="setup-password-again" className="mb-[7px] block text-[13.5px] font-medium text-hs-text-secondary">{t('setup.lock.again')}</label>
        <input
          id="setup-password-again"
          type={shown ? 'text' : 'password'}
          value={again}
          onChange={(e) => setAgain(e.target.value)}
          autoComplete="new-password"
          aria-invalid={checked && !tooShort && mismatch}
          className={clsx(SETUP_INPUT_CLASS, checked && !tooShort && mismatch && '!border-hs-danger')}
        />
        {checked && !tooShort && mismatch && <p role="alert" className="mt-[7px] text-[12.5px] text-hs-danger">{t('setup.lock.mismatch')}</p>}
        {/* Enter in either box turns the password on. */}
        <button type="submit" className="hidden" tabIndex={-1} aria-hidden />
      </form>

      <div className="mt-[22px] flex items-start gap-2.5 rounded-xl border border-hs-border bg-hs-panel px-3.5 py-3 text-left text-[13.5px] text-hs-text-secondary">
        <Check className="mt-px h-[17px] w-[17px] flex-none text-hs-success" aria-hidden />
        <span>{t('setup.lock.keeps')}</span>
      </div>
    </StepFrame>
  );
}
