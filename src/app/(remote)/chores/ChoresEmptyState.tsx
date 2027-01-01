'use client';

import { ListChecks } from 'lucide-react';
import { useTranslate } from '@/i18n';
import KidViewRow from '../remote/components/KidViewRow';

/**
 * What /chores shows when no display has a chore chart yet. A kid opens this
 * page from a fridge QR code or a home-screen icon, so it speaks to the kid
 * and offers no way into the grown-ups' pages. Inside the app it leads to the
 * app's own settings, or a phone in kid view could not be switched back.
 */
export default function ChoresEmptyState({ inApp, inKidView, withPin, turnedOff = false }: { inApp: boolean; inKidView: boolean; withPin: boolean; turnedOff?: boolean }) {
  const t = useTranslate('remote');
  return (
    <div
      className="flex min-h-screen flex-col items-center justify-center bg-hs-body p-6 text-center"
      style={{ paddingBottom: 'calc(24px + env(safe-area-inset-bottom))' }}
    >
      <ListChecks size={44} className="mb-4 text-hs-border-strong" aria-hidden="true" />
      <p className="max-w-xs text-base text-hs-text-body">{t(turnedOff ? 'choresKidView.turnedOff' : 'choresKidView.notConfigured')}</p>
      {inApp && <div className="mt-8 w-full max-w-xs"><KidViewRow inKidView={inKidView} withPin={withPin} /></div>}
    </div>
  );
}
