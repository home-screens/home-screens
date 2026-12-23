'use client';

import { Smartphone } from 'lucide-react';
import { useTranslate } from '@/i18n';
import { PHONE_APP_SETTINGS_URL } from '@/lib/phone-app';
import SheetRow from './SheetRow';

/** The way from these pages into the app's own settings. Only inside the app, which is what opens the address. `onOpen` puts away what it was opened from, or closing the app's settings would land on another settings sheet. */
export default function AppSettingsRow({ onOpen }: { onOpen?: () => void }) {
  const t = useTranslate('remote');
  return (
    <SheetRow
      label={t('settingsSheet.thisPhone.heading')}
      description={t('settingsSheet.thisPhone.app.description')}
      href={PHONE_APP_SETTINGS_URL}
      onClick={onOpen}
      iconBg="bg-hs-card"
      iconColor="text-hs-text-muted"
      icon={<Smartphone size={18} />}
      testId="phone-app-settings"
    />
  );
}
