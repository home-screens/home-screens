'use client';

import { Smartphone } from 'lucide-react';
import { useTranslate } from '@/i18n';
import { PHONE_APP_SETTINGS_URL } from '@/lib/phone-app';
import SheetRow from './SheetRow';

/**
 * The way from these pages into the app's own settings: which Home Screens, kid view, signing this phone out. Only inside the app, which is what opens the address.
 * The kids' page (`forKids`) leaves out what is in there: the app offers no signing out in kid view.
 */
export default function AppSettingsRow({ forKids = false }: { forKids?: boolean }) {
  const t = useTranslate('remote');
  return (
    <SheetRow
      label={t('settingsSheet.thisPhone.app.label')}
      description={forKids ? undefined : t('settingsSheet.thisPhone.app.description')}
      href={PHONE_APP_SETTINGS_URL}
      iconBg="bg-hs-card"
      iconColor="text-hs-text-muted"
      icon={<Smartphone size={18} />}
      testId="phone-app-settings"
    />
  );
}
