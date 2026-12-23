'use client';

import { Smartphone } from 'lucide-react';
import { useTranslate } from '@/i18n';
import { PHONE_APP_SETTINGS_URL } from '@/lib/phone-app';
import SheetRow from './SheetRow';

/** The way from these pages into the app's own settings. Only inside the app, which is what opens the address. */
export default function AppSettingsRow() {
  const t = useTranslate('remote');
  return (
    <SheetRow
      label={t('settingsSheet.thisPhone.heading')}
      description={t('settingsSheet.thisPhone.app.description')}
      href={PHONE_APP_SETTINGS_URL}
      iconBg="bg-hs-card"
      iconColor="text-hs-text-muted"
      icon={<Smartphone size={18} />}
      testId="phone-app-settings"
    />
  );
}
