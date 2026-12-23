'use client';

import { Smartphone } from 'lucide-react';
import { useTranslate } from '@/i18n';
import { PHONE_APP_KID_VIEW_URL, PHONE_APP_SETTINGS_URL } from '@/lib/phone-app';
import SheetRow from './SheetRow';

/**
 * The way from these pages into the app's own settings: kid view, which Home Screens, signing this phone out. Only inside the app, which is what opens the address.
 * On a phone in kid view (`inKidView`) it leads straight to where a grown-up gets the phone back.
 */
export default function AppSettingsRow({ inKidView = false }: { inKidView?: boolean }) {
  const t = useTranslate('remote');
  return (
    <SheetRow
      label={inKidView ? t('settingsSheet.thisPhone.kidViewOff.label') : t('settingsSheet.thisPhone.app.label')}
      description={inKidView ? t('settingsSheet.thisPhone.kidViewOff.description') : t('settingsSheet.thisPhone.app.description')}
      href={inKidView ? PHONE_APP_KID_VIEW_URL : PHONE_APP_SETTINGS_URL}
      iconBg="bg-hs-card"
      iconColor="text-hs-text-muted"
      icon={<Smartphone size={18} />}
      testId="phone-app-settings"
    />
  );
}
