'use client';

import { useRef, useCallback, useEffect } from 'react';
import { editorFetch } from '@/lib/editor-fetch';
import { useTranslate } from '@/i18n';
import { useDisplayTarget } from '../display-target';
import { usePendingCommand } from '../hooks';
import { CONFIRM_TIMEOUT_MS } from '@/lib/display-liveness';
import { NO_VALUE } from '@/lib/constants';
import { displayCommandRequest } from '@/lib/display-dispatch';
import { REMOTE_ACCENT } from './remote-styles';

interface BrightnessCardProps {
  /**
   * The brightness the target displays that are answering all report, or
   * null when it is not known (`agreedBrightness`): in All mode two displays
   * at different levels read as `NO_VALUE` rather than either number. The slider
   * seeds from this instead of assuming 100%: reopening the remote after
   * setting 40% must show 40%, and a "little nudge" must not jump the wall
   * to 95%.
   */
  reported: number | null;
  /** No online display to talk to. */
  disabled: boolean;
  /** Fires after a value is sent, so the parent can speed up its status polls. */
  onSent: () => void;
  /** Called when the display never confirms the value (name of the target for the message). */
  onNoConfirm: (value: number) => void;
}

export default function BrightnessCard({ reported, disabled, onSent, onNoConfirm }: BrightnessCardProps) {
  const t = useTranslate('remote');
  const debounceRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  const { target } = useDisplayTarget();
  const pending = usePendingCommand<number>(CONFIRM_TIMEOUT_MS, onNoConfirm);

  useEffect(() => () => clearTimeout(debounceRef.current), []);

  // Settle the pending value once every answering target reports it.
  const { expected, settle } = pending;
  useEffect(() => {
    if (expected !== null && reported === expected) settle();
  }, [reported, expected, settle]);

  const shown = expected ?? reported;
  const known = shown !== null;
  // The track is drawn from `shown`; with nothing known it sits at 100 so
  // the first drag starts from "fully lit", the safest guess.
  const sliderValue = shown ?? 100;

  const sendBrightness = useCallback((value: number) => {
    pending.start(value);
    clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      const { url, init } = displayCommandRequest('brightness', target, { value });
      editorFetch(url, init).catch(() => {});
      onSent();
    }, 300);
  }, [target, pending, onSent]);

  return (
    <div className={`mx-5 mt-4 p-4 bg-hs-card border border-hs-border rounded-[14px] ${disabled ? 'opacity-40' : ''}`}>
      <div className="flex items-center justify-between mb-3.5">
        <div className="flex items-center gap-2 text-sm font-semibold text-hs-text-primary">
          <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.8} stroke="currentColor" className="w-[18px] h-[18px] text-hs-warning-ink">
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 3v2.25m6.364.386l-1.591 1.591M21 12h-2.25m-.386 6.364l-1.591-1.591M12 18.75V21m-4.773-4.227l-1.591 1.591M5.25 12H3m4.227-4.773L5.636 5.636M15.75 12a3.75 3.75 0 11-7.5 0 3.75 3.75 0 017.5 0z" />
          </svg>
          {t('brightnessCard.label')}
        </div>
        <span
          data-testid="brightness-value"
          className={`text-sm font-semibold tabular-nums ${expected !== null ? 'text-hs-text-faint animate-pulse' : 'text-hs-text-muted'}`}
        >
          {known ? `${shown}%` : NO_VALUE}
        </span>
      </div>

      {/* A finger needs more than the track's own height to land on, so the
          slider is as tall as a button and the track is drawn inside it. The
          margins give the card back its height. */}
      <div className="relative h-11 -my-[18px]">
        <div
          aria-hidden="true"
          className="absolute inset-x-0 top-1/2 h-2 -translate-y-1/2 rounded-full pointer-events-none"
          style={{
            background: known
              ? `linear-gradient(to right, ${REMOTE_ACCENT} ${sliderValue}%, var(--hs-border-strong) ${sliderValue}%)`
              : 'var(--hs-border-strong)',
          }}
        />
        <input
          type="range"
          min={0}
          max={100}
          step={5}
          value={sliderValue}
          disabled={disabled}
          onChange={(e) => sendBrightness(Number(e.target.value))}
          className="absolute inset-0 w-full h-11 m-0 bg-transparent appearance-none cursor-pointer disabled:cursor-default touch-pan-y
            [&::-webkit-slider-runnable-track]:h-11 [&::-webkit-slider-runnable-track]:bg-transparent
            [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-7 [&::-webkit-slider-thumb]:h-7 [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-white [&::-webkit-slider-thumb]:shadow-[0_2px_8px_rgba(0,0,0,0.3)] [&::-webkit-slider-thumb]:mt-2
            [&::-moz-range-track]:h-11 [&::-moz-range-track]:bg-transparent
            [&::-moz-range-thumb]:w-7 [&::-moz-range-thumb]:h-7 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:bg-white [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:shadow-[0_2px_8px_rgba(0,0,0,0.3)]"
          aria-label={known ? t('brightnessCard.valueAriaLabel', { percent: shown }) : t('brightnessCard.unknownAriaLabel')}
        />
      </div>
    </div>
  );
}
