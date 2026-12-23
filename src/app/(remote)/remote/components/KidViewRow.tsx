'use client';

import { Baby } from 'lucide-react';
import { useTranslate } from '@/i18n';
import { PHONE_APP_KID_VIEW_URL } from '@/lib/phone-app';
import SheetRow from './SheetRow';

/**
 * Hands the phone to a child, or on a phone in kid view (`inKidView`) gives it
 * back. The app asks whose chores to show, or for the password. Only inside
 * the app, which is what opens the address.
 */
export default function KidViewRow({ inKidView = false }: { inKidView?: boolean }) {
  const t = useTranslate('remote');
  return (
    <SheetRow
      label={inKidView ? t('settingsSheet.thisPhone.kidViewOff.label') : t('settingsSheet.thisPhone.kidViewOn.label')}
      description={inKidView ? t('settingsSheet.thisPhone.kidViewOff.description') : t('settingsSheet.thisPhone.kidViewOn.description')}
      href={PHONE_APP_KID_VIEW_URL}
      iconBg="bg-hs-accent-soft"
      iconColor="text-hs-accent"
      icon={<Baby size={18} />}
      testId="phone-kid-view"
    />
  );
}
