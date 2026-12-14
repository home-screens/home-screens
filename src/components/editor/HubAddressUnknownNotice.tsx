'use client';

import Notice from '@/components/ui/Notice';
import { useTranslate } from '@/i18n';

interface HubAddressUnknownNoticeProps {
  /** The loopback origin the editor is open at (`useOriginStatus().origin`). */
  origin: string;
  /** The caller left out its scan codes, so the notice says when they come back. */
  codesHidden?: boolean;
  /**
   * Who would use the address: a phone (links and scan codes, the default) or
   * a display's Pi (the setup command the caller left out).
   */
  audience?: 'phone' | 'display';
  size?: 'sm' | 'md';
  className?: string;
}

/**
 * Said beside phone links and codes, or in place of a display's setup
 * command, that the editor can only build from this computer's own address,
 * when the hub cannot tell what the rest of the home calls it
 * (`useOriginStatus().addressUnknown`): a phone or a display cannot open
 * them, so the household is told why and how to give the hub its address.
 */
export default function HubAddressUnknownNotice({ origin, codesHidden = false, audience = 'phone', size = 'md', className }: HubAddressUnknownNoticeProps) {
  const t = useTranslate('editor');
  const address = origin.replace(/^https?:\/\//, '');
  const forDisplay = audience === 'display';
  return (
    <Notice
      tone="warning"
      size={size}
      className={className}
      testId="hub-address-unknown"
      title={t(forDisplay ? 'phoneSurfaces.addressUnknown.displayTitle' : 'phoneSurfaces.addressUnknown.title')}
    >
      <p>{t(forDisplay ? 'phoneSurfaces.addressUnknown.displayBody' : 'phoneSurfaces.addressUnknown.body', { address })}</p>
      {codesHidden && <p className="mt-1">{t('phoneSurfaces.addressUnknown.codes')}</p>}
    </Notice>
  );
}
