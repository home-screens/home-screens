'use client';

import { useEffect, useState } from 'react';
import { WifiOff } from 'lucide-react';
import { useTranslate } from '@/i18n';
import { displayFetch } from '@/lib/display-fetch';
import { isLoopbackHost } from '@/lib/loopback-host';
import { recheckOrigin } from '@/hooks/useOrigin';
import { UI_SANS_STACK } from '@/lib/font-registry';
import { LOST_NETWORK_CHECK_MS, offersLostWifi } from '@/lib/wall-wifi';
import type { HubAddressResponse } from '@/app/api/system/address/route';
import { WallButton } from '@/components/modules/shared/WallButton';
import WallWifiSetup from './WallWifiSetup';

/**
 * Since when the hub has had no network at all, as its own screen sees it, or
 * null while it has one or this page is not the hub's own screen. Asked of
 * the hub every half minute: a wall that was on the network when it loaded
 * has to notice by itself that the network went away.
 */
function useNetworkLostSince(): { since: number | null; now: number; checkNow: () => void } {
  const [state, setState] = useState<{ since: number | null; now: number }>({ since: null, now: 0 });
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (!isLoopbackHost(window.location.hostname)) return undefined;
    let cancelled = false;
    const ask = async () => {
      let off = false;
      try {
        const response = await displayFetch('/api/system/address', { cache: 'no-store' });
        if (response.ok) {
          const body = await response.json() as HubAddressResponse;
          off = body.origin === null && !body.unknown && !body.outside;
        }
      } catch {
        // No answer says nothing about the network: the hub is on this computer.
        return;
      }
      if (cancelled) return;
      const now = Date.now();
      setState((current) => ({ since: off ? current.since ?? now : null, now }));
    };
    void ask();
    const timer = setInterval(() => { void ask(); }, LOST_NETWORK_CHECK_MS);
    return () => { cancelled = true; clearInterval(timer); };
  }, [round]);
  return { ...state, checkNow: () => setRound((n) => n + 1) };
}

/**
 * On a wall that is set up: a small chip once the hub has had no cable and no
 * Wi-Fi for two minutes (a new router, a moved house), opening the same Wi-Fi
 * setup the empty wall offers. Only ever on the hub's own screen. Vmin sizes,
 * since it sits outside the screen's own zoom.
 */
export default function LostWifiChip() {
  const t = useTranslate('core');
  const { since, now, checkNow } = useNetworkLostSince();
  const [open, setOpen] = useState(false);
  if (!offersLostWifi(since, now) && !open) return null;
  return (
    <>
      <WallButton
        data-testid="lost-wifi-chip"
        onClick={() => setOpen(true)}
        style={{
          position: 'absolute', left: '50%', bottom: 'clamp(20px, 5.2vmin, 64px)', transform: 'translateX(-50%)', zIndex: 5,
          height: 'clamp(44px, 9.6vmin, 112px)', padding: '0 clamp(16px, 3.7vmin, 44px) 0 clamp(14px, 3.1vmin, 38px)', borderRadius: 999,
          border: '2px solid rgba(251,191,36,0.55)', background: '#141004', color: '#fde68a',
          fontFamily: UI_SANS_STACK, fontSize: 'clamp(13px, 2.8vmin, 32px)', fontWeight: 400, lineHeight: 1,
          display: 'inline-flex', alignItems: 'center', gap: 'clamp(8px, 1.7vmin, 20px)', whiteSpace: 'nowrap',
          boxShadow: '0 14px 50px rgba(0,0,0,0.6)', cursor: 'pointer', touchAction: 'manipulation',
        }}
      >
        <WifiOff aria-hidden="true" style={{ width: 'clamp(18px, 3.7vmin, 44px)', height: 'clamp(18px, 3.7vmin, 44px)', color: '#fbbf24', flexShrink: 0 }} />
        <span>
          <b style={{ fontWeight: 600, color: '#fff', marginRight: '0.35em' }}>{t('wallWifi.lostTitle')}</b>
          {t('wallWifi.lostAction')}
        </span>
      </WallButton>
      {open && (
        <WallWifiSetup
          onClose={() => setOpen(false)}
          onJoined={() => {
            setOpen(false);
            checkNow();
            recheckOrigin();
          }}
        />
      )}
    </>
  );
}
