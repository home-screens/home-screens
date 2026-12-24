'use client';

import Notice from '@/components/ui/Notice';
import FieldHint from '@/components/ui/FieldHint';
import { useTranslate } from '@/i18n';
import type { OriginStatus } from '@/hooks/useOrigin';

interface HubAddressUnknownNoticeProps {
  /** What `useOriginStatus()` answered: the loopback origin, or none and `outside`. */
  hub: Pick<OriginStatus, 'origin' | 'outside' | 'noAnswer'>;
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
 * With the page open from outside the home there is no address to show at
 * all, and what helps is opening it at home.
 */
export default function HubAddressUnknownNotice({ hub, codesHidden = false, audience = 'phone', size = 'md', className }: HubAddressUnknownNoticeProps) {
  const t = useTranslate('editor');
  if (hub.noAnswer) {
    return (
      <Notice tone="warning" size={size} className={className} testId="hub-address-no-answer" title={t('phoneSurfaces.noAnswer.title')}>
        <p>{t('phoneSurfaces.noAnswer.body')}</p>
      </Notice>
    );
  }
  if (hub.outside) {
    return (
      <Notice tone="warning" size={size} className={className} testId="hub-address-unknown" title={t('phoneSurfaces.outside.title')}>
        <p>{t('phoneSurfaces.outside.body', { address: window.location.host })}</p>
      </Notice>
    );
  }
  const address = hub.origin.replace(/^https?:\/\//, '');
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

/**
 * Said beside links, codes and commands that carry the address at home while
 * the editor is open from outside, where they do not open. Draws nothing at
 * home, or where `HubAddressUnknownNotice` already says why there are none.
 */
export function ForHomeHint({ hub, className }: { hub: Pick<OriginStatus, 'outside' | 'addressUnknown'>; className?: string }) {
  const t = useTranslate('editor');
  if (!hub.outside || hub.addressUnknown) return null;
  return <FieldHint className={className} data-testid="hub-address-for-home">{t('phoneSurfaces.outside.hint')}</FieldHint>;
}
