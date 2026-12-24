import { hasAccentColor, INK } from '@/lib/constants';
import { mixSafe } from '@/lib/color-mix-safe';
import type { DayPart } from '@/lib/day-part';
import { relativeLuminance } from '@/lib/fullscreen-themes';
import type { GreetingConfig } from '@/types/config';

/**
 * The colour the greeting is written in. It follows the time of day unless an
 * accent colour was chosen, and it comes in two sets, so a greeting whose text
 * was switched to a dark colour stays readable on its light card.
 */

/** With light text, the look a new module starts with. */
const LIGHT_INKS: Record<DayPart, string> = {
  morning: '#fbbf24',
  // Near the card's own ink (#f9fafb on white text), not a fixed near-white:
  // an afternoon greeting on a light card has to stay readable.
  afternoon: mixSafe(`color-mix(in srgb, ${INK} 96%, rgb(105 130 155))`),
  evening: '#f97316',
  night: '#93c5fd',
};

/** The same amber, orange and blue, deep enough for a light card. */
const DARK_INKS: Record<DayPart, string> = {
  morning: '#78350f',
  afternoon: LIGHT_INKS.afternoon,
  evening: '#7c2d12',
  night: '#1e3a8a',
};

/**
 * Below this a text colour reads better on white than on black. In between
 * grey and white the light set stays: such a card may well be a dark one.
 */
const DARK_TEXT_LUMINANCE = 0.179;

export function greetingInk(part: DayPart, accentColor: GreetingConfig['accentColor'], textColor: string): string {
  if (hasAccentColor(accentColor)) return accentColor;
  const dark = (relativeLuminance(textColor) ?? 1) < DARK_TEXT_LUMINANCE;
  return (dark ? DARK_INKS : LIGHT_INKS)[part];
}
