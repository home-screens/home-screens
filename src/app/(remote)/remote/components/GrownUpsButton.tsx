'use client';

import { useTranslate } from '@/i18n';
import { PHONE_APP_KID_VIEW_URL } from '@/lib/phone-app';
import { HEADER_BUTTON } from './TabHeader';

/**
 * The way out of kid view, at the top of the kids' page where a grown-up looks
 * first; `KidViewRow` at the end of the page says more. The app asks for the
 * password. Only inside the app, which is what opens the address.
 */
export default function GrownUpsButton() {
  const t = useTranslate('remote');
  return (
    <a
      href={PHONE_APP_KID_VIEW_URL}
      data-testid="phone-grown-ups"
      className="press-scale-sm no-underline"
      style={{ ...HEADER_BUTTON, padding: '0 14px', fontSize: 14, fontWeight: 600, whiteSpace: 'nowrap' }}
    >
      {t('settingsSheet.thisPhone.grownUps')}
    </a>
  );
}
