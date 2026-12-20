'use client';

import { QRCodeSVG } from 'qrcode.react';
import { phoneSurfaceUrl, type PhoneContext, type PhoneSurface } from '@/lib/phone-surfaces';

interface PhoneSurfaceQrCodeProps {
  surface: PhoneSurface;
  /** Sends the code to the tab this link is advertised from. */
  context?: PhoneContext;
  /** Origin the page was reached on; `''` before mount (see `useOrigin`). */
  origin: string;
  size: number;
  /**
   * A wider white edge and rounder corners, for a code shown large on the
   * phone's dark sheet, where the plate is all the quiet space a camera gets.
   */
  roomy?: boolean;
}

/**
 * The scannable code for one phone surface, on the white plate a camera needs.
 * Drawn by the editor (Settings > On your phone, the phone link chips) and by
 * the phone's own "Add another phone" sheet.
 *
 * Always light, never themed: a QR code is read by contrast, and inverting it
 * for dark mode is the one "theme-aware" choice that stops phones scanning it.
 *
 * Renders nothing until `origin` is known: a code encoding a bare `/chores`
 * path scans to something unopenable, which is worse than a code appearing a
 * tick late.
 */
export default function PhoneSurfaceQrCode({ surface, context, origin, size, roomy = false }: PhoneSurfaceQrCodeProps) {
  const edge = roomy ? 24 : 12;
  if (!origin) {
    return (
      <div
        className={`shrink-0 border border-dashed border-hs-border-strong ${roomy ? 'rounded-[14px]' : 'rounded-md'}`}
        style={{ width: size + edge, height: size + edge }}
        aria-hidden="true"
      />
    );
  }

  return (
    <div className={`shrink-0 bg-white leading-none ${roomy ? 'rounded-[14px] p-3' : 'rounded-md p-1.5'}`}>
      <QRCodeSVG
        value={phoneSurfaceUrl(surface, origin, context)}
        size={size}
        level="M"
        bgColor="#ffffff"
        fgColor="#0a0a0a"
      />
    </div>
  );
}
