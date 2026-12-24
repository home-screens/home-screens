'use client';

import { useState } from 'react';
import { Check, Copy, Lock } from 'lucide-react';
import { useTranslate } from '@/i18n';
import { useOriginStatus } from '@/hooks/useOrigin';
import { phoneSurfaceLabel, phoneSurfaceUrl, type PhoneSurface } from '@/lib/phone-surfaces';
import PhoneSurfaceQrCode from '@/components/phone-surfaces/PhoneSurfaceQrCode';
import BottomSheet from './BottomSheet';
import SegmentedTabs from './SegmentedTabs';
import { GHOST_BUTTON, REMOTE_ACCENT_INK } from './remote-styles';
import { shareOrCopyText } from './share-text';
import { showToast } from '../remote-toast';

/** The code's own size; its white plate adds the quiet edge a camera needs. */
const CODE_SIZE = 196;

/**
 * "Add another phone", opened from the phone's Settings: the code and the
 * address of the Family remote for another grown-up, or of Kids' chores for
 * a kid or a sitter. One code at a time, so a camera held up to the sheet can
 * never pick up the page with no password when the other was meant.
 *
 * The address is the one this phone reached Home Screens on, or the one at
 * home when this phone is using the address for outside: Kids' chores is not
 * open there, and a phone being set up is on the same Wi-Fi. The password is
 * never part of it.
 */
export default function SharePhoneSheet({ passwordSet, onClose }: {
  /** Whether Home Screens asks for a password; `null` until it has answered. */
  passwordSet: boolean | null;
  onClose: () => void;
}) {
  const t = useTranslate('remote');
  const tCore = useTranslate('core');
  const [surface, setSurface] = useState<PhoneSurface>('remote');
  const { origin, addressUnknown, outside, noAnswer } = useOriginStatus();
  // An address that only works on the computer Home Screens runs on makes a
  // code no phone can open, so none is drawn. From outside there may be none.
  const codeOrigin = addressUnknown ? '' : origin;

  const copyLink = async () => {
    const outcome = await shareOrCopyText(phoneSurfaceUrl(surface, codeOrigin));
    if (outcome === 'copied') showToast(t('settingsSheet.share.copied'));
    else if (outcome === 'failed') showToast(t('settingsSheet.share.copyFailed'), 'error');
  };

  const forRemote = surface === 'remote';
  const passwordLine = !forRemote
    ? t('settingsSheet.share.choresNoPassword')
    : passwordSet === false
      ? t('settingsSheet.share.noPasswordSet')
      : passwordSet
        ? t('settingsSheet.share.needsPassword')
        : null;
  const locked = forRemote && passwordSet === true;

  return (
    <BottomSheet title={t('settingsSheet.share.title')} onClose={onClose} layer="sheetOverSheet" testId="share-phone-sheet">
      <SegmentedTabs
        ariaLabel={t('settingsSheet.share.tabsLabel')}
        value={surface}
        onChange={setSurface}
        tabs={[
          { id: 'remote', label: tCore('launcher.remote.title'), testId: 'share-phone-remote' },
          { id: 'chores', label: tCore('launcher.chores.title'), testId: 'share-phone-chores' },
        ]}
        // The tray's usual fill is the sheet's own, so it takes the page's.
        style={{ background: 'var(--hs-bg-body)', borderRadius: 12, margin: '16px 0' }}
      />
      <p style={{ margin: '0 0 14px', fontSize: 14, lineHeight: 1.45, color: 'var(--hs-text-muted)' }}>
        {t(forRemote ? 'settingsSheet.share.remoteLead' : 'settingsSheet.share.choresLead')}
      </p>

      {addressUnknown || noAnswer ? (
        <p role="status" data-testid="share-phone-address-unknown" style={{ margin: '0 0 4px', fontSize: 14, lineHeight: 1.45, color: REMOTE_ACCENT_INK }}>
          {t(noAnswer ? 'settingsSheet.share.noAnswer' : outside ? 'settingsSheet.share.outsideUnknown' : 'settingsSheet.share.addressUnknown')}
        </p>
      ) : (
        <>
          <div style={{ display: 'flex', justifyContent: 'center' }} data-testid="share-phone-code" data-surface={surface}>
            <PhoneSurfaceQrCode surface={surface} origin={codeOrigin} size={CODE_SIZE} roomy />
          </div>
          <div
            data-testid="share-phone-address"
            style={{ textAlign: 'center', fontSize: 13, color: 'var(--hs-text-muted)', marginTop: 12, minHeight: 18, wordBreak: 'break-all', fontVariantNumeric: 'tabular-nums' }}
          >
            {codeOrigin ? phoneSurfaceLabel(surface, codeOrigin) : ''}
          </div>
          {outside && (
            <p data-testid="share-phone-for-home" style={{ margin: '8px 0 0', textAlign: 'center', fontSize: 13, lineHeight: 1.45, color: 'var(--hs-text-muted)' }}>
              {t('settingsSheet.share.outside')}
            </p>
          )}
          <button
            type="button"
            className="press-scale"
            disabled={!codeOrigin}
            onClick={() => void copyLink()}
            data-testid="share-phone-copy"
            style={{ ...GHOST_BUTTON, width: '100%', minHeight: 48, marginTop: 14, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, opacity: codeOrigin ? 1 : 0.5 }}
          >
            <Copy size={16} strokeWidth={2} aria-hidden="true" />
            {t('settingsSheet.share.copyLink')}
          </button>
        </>
      )}

      {passwordLine && (
        <div
          data-testid="share-phone-password"
          style={{
            display: 'flex', gap: 10, alignItems: 'flex-start', marginTop: 14, padding: '11px 12px',
            fontSize: 13, lineHeight: 1.45, borderRadius: 12,
            color: locked ? 'var(--hs-text-secondary)' : 'var(--hs-text-muted)',
            background: 'var(--hs-bg-body)', border: '1px solid var(--hs-border)',
          }}
        >
          {locked
            ? <Lock size={16} strokeWidth={2} aria-hidden="true" style={{ flex: 'none', marginTop: 2, color: REMOTE_ACCENT_INK }} />
            : <Check size={16} strokeWidth={2} aria-hidden="true" style={{ flex: 'none', marginTop: 2, color: 'var(--hs-success)' }} />}
          <span>{passwordLine}</span>
        </div>
      )}
    </BottomSheet>
  );
}
