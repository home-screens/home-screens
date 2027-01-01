'use client';

import { useState } from 'react';
import { Check, Wifi } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { useTranslate } from '@/i18n';
import { recheckOrigin, useOriginStatus } from '@/hooks/useOrigin';
import { WallButton } from '@/components/modules/shared/WallButton';
import WallWifiSetup, { WIFI_HELP_ADDRESS } from './WallWifiSetup';
import { UI_MONO_STACK, UI_SANS_STACK } from '@/lib/font-registry';
import { settingsPlaceText } from '@/lib/settings-route';

/** Where the first-boot Wi-Fi help is, short enough to type from across a room. */
const HELP_ADDRESS = WIFI_HELP_ADDRESS;

interface EmptyDisplayHintProps {
  /**
   * True when this display had screens before and now has none, or every
   * screen is switched off: someone did this on purpose, so the "want a
   * blank screen instead?" line tells them where the toggle is. On a true
   * first boot there is nothing to hide yet and the line is left out.
   */
  deliberatelyEmpty?: boolean;
  /**
   * The hub is brand new and nobody has set it up yet (`needsSetup`): the
   * same watermark asks for that, a little brighter since it now wants
   * something done. An updated install never carries the mark, so its wall
   * keeps saying the screen is empty.
   */
  setupPending?: boolean;
}

/**
 * What a display shows when it has nothing to render, no screens configured,
 * every screen disabled, or (the fresh-install case) screens with no modules.
 *
 * The state this exists for is the first five minutes of a new install: a Pi
 * boots into chromium, the config has no screens, and the panel is a black
 * rectangle. The single most useful thing to put there is the hub's own
 * address, because that is the one fact the person standing in front of the
 * display cannot look up: they don't yet know whether the hub answers to a
 * hostname, an IP, or which port. `useOrigin` gives the URL this kiosk is
 * already talking to, with a `localhost` origin (a kiosk on the hub Pi itself)
 * swapped for the hub's LAN address. The bare origin is printed rather than
 * `/editor`: `/` lands a laptop on the editor and a phone on the launcher, and
 * it is the shortest thing to type from across a room. A QR code of the same
 * origin saves the typing for anyone with a phone.
 *
 * Deliberately a watermark, not a UI: nothing is brighter than the address
 * (62% white) and the QR code (50%), and `settings.setupHintEnabled: false`
 * removes it entirely for anyone who wants a blank display to be blank. The
 * one button is **Set up Wi-Fi**, on a hub with no cable and no Wi-Fi: with a
 * touchscreen or a mouse the network is joined right here (`WallWifiSetup`),
 * and the wifi.txt way stays printed under it for a screen with neither. That toggle is per-display overridable, so a
 * wall panel can stay dark while a newly-added kiosk still shows the hint.
 *
 * Sizes are in `vmin` because this renders at the raw viewport, outside the
 * `displayW`/`displayH` scaling the rotator applies to real screens: the
 * same markup has to read correctly on a 1080x1920 portrait panel and in a
 * laptop browser tab.
 */
export default function EmptyDisplayHint({ deliberatelyEmpty = false, setupPending = false }: EmptyDisplayHintProps) {
  const t = useTranslate('core');

  // `''` until resolved after mount: this component is server-rendered as part
  // of the display route, where the origin is not knowable. Rendering the pill
  // only once the origin is in hand costs a frame and avoids a hydration
  // mismatch.
  const { origin, offNetwork, noAnswer } = useOriginStatus();
  // A hub with no cable and no Wi-Fi has only `localhost` to offer, which no
  // phone can open. The wall says what is wrong and what to do instead, and
  // prints where the help is in place of the address. No QR code: there is
  // nothing on this screen a phone could reach.
  const shown = offNetwork ? HELP_ADDRESS : origin;
  const [wifiOpen, setWifiOpen] = useState(false);
  // The network this screen just joined, said over the address until the page is loaded again.
  const [joined, setJoined] = useState<string | null>(null);
  // Off the network comes first: nobody can set anything up until the hub is reachable.
  const asksForSetup = setupPending && !offNetwork;

  return (
    <div
      data-testid="empty-display-hint"
      style={{
        width: '100vw',
        height: '100vh',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        textAlign: 'center',
        gap: 'clamp(14px, 2.6vmin, 30px)',
        padding: 'clamp(24px, 7vmin, 96px)',
        boxSizing: 'border-box',
        backgroundColor: '#000',
        color: '#fff',
        fontFamily: UI_SANS_STACK,
      }}
    >
      {joined && !offNetwork && (
        <div
          data-testid="empty-display-joined"
          style={{
            display: 'inline-flex', alignItems: 'center', gap: 'clamp(6px, 1.3vmin, 14px)',
            fontSize: 'clamp(13px, 2.8vmin, 30px)', fontWeight: 500, color: '#4ade80', background: 'rgba(34,197,94,0.12)',
            borderRadius: 999, padding: 'clamp(6px, 1.3vmin, 14px) clamp(14px, 2.8vmin, 30px)',
          }}
        >
          <Check aria-hidden="true" style={{ width: 'clamp(16px, 3.1vmin, 34px)', height: 'clamp(16px, 3.1vmin, 34px)' }} />
          {t('wallWifi.joined', { name: joined })}
        </div>
      )}

      {/* Once joined, the green line stands where the name stood. */}
      {!joined && <div
        style={{
          fontSize: 'clamp(10px, 2vmin, 24px)',
          fontWeight: 600,
          letterSpacing: '0.32em',
          textTransform: 'uppercase',
          opacity: 0.34,
        }}
      >
        {t('emptyDisplay.eyebrow')}
      </div>}

      <div
        data-testid="empty-display-headline"
        style={{ fontSize: 'clamp(26px, 5.9vmin, 78px)', fontWeight: asksForSetup ? 300 : 200, letterSpacing: '-0.01em', opacity: asksForSetup ? 0.7 : 0.55 }}
      >
        {t(offNetwork ? 'emptyDisplay.offNetworkHeadline' : asksForSetup ? 'emptyDisplay.setupHeadline' : 'emptyDisplay.headline')}
      </div>

      {/* It ends on the address below it, so it waits for one with it. */}
      {!noAnswer && (
        <div style={{ fontSize: 'clamp(14px, 2.8vmin, 32px)', fontWeight: 300, lineHeight: 1.4, opacity: 0.4, maxWidth: '24em' }}>
          {t(offNetwork ? 'emptyDisplay.offNetworkBodyTouch' : asksForSetup ? 'emptyDisplay.setupBody' : 'emptyDisplay.body')}
        </div>
      )}

      {offNetwork && (
        <>
          <WallButton
            data-testid="empty-display-wifi"
            onClick={() => setWifiOpen(true)}
            style={{
              marginTop: 'clamp(4px, 0.9vmin, 10px)', height: 'clamp(56px, 12.2vmin, 132px)', padding: '0 clamp(26px, 5.9vmin, 64px)',
              borderRadius: 'clamp(12px, 2.6vmin, 28px)', border: 0, background: '#3b82f6', color: '#fff',
              fontFamily: UI_SANS_STACK, fontSize: 'clamp(18px, 4.1vmin, 44px)', fontWeight: 600, lineHeight: 1,
              display: 'inline-flex', alignItems: 'center', gap: 'clamp(9px, 2vmin, 22px)', cursor: 'pointer', touchAction: 'manipulation',
            }}
          >
            <Wifi aria-hidden="true" style={{ width: 'clamp(22px, 4.8vmin, 52px)', height: 'clamp(22px, 4.8vmin, 52px)' }} />
            {t('wallWifi.setUp')}
          </WallButton>
          <div style={{ fontSize: 'clamp(11px, 2.2vmin, 24px)', fontWeight: 300, lineHeight: 1.45, opacity: 0.34, maxWidth: '30em', marginTop: 'clamp(12px, 3.1vmin, 34px)' }}>
            {t('emptyDisplay.offNetworkNoTouch')}
          </div>
        </>
      )}

      {shown && (
        <>
          <div
            data-testid={offNetwork ? 'empty-display-help' : 'empty-display-origin'}
            style={{
              fontFamily: UI_MONO_STACK,
              // The help address is the small print under the button; a hub's own address is the headline.
              fontSize: offNetwork ? 'clamp(10px, 2vmin, 22px)' : 'clamp(12px, 2.5vmin, 32px)',
              color: offNetwork ? 'rgba(255,255,255,0.5)' : 'rgba(255,255,255,0.62)',
              border: offNetwork ? '1.5px solid rgba(255,255,255,0.28)' : '2px solid rgba(255,255,255,0.35)',
              borderRadius: 999,
              padding: offNetwork ? 'clamp(5px, 1vmin, 11px) clamp(10px, 2vmin, 22px)' : 'clamp(7px, 1.4vmin, 18px) clamp(14px, 2.6vmin, 34px)',
              wordBreak: 'break-all',
            }}
          >
            {shown}
          </div>
          {!offNetwork && <QRCodeSVG
            value={origin}
            marginSize={2}
            bgColor="rgba(255,255,255,0.5)"
            fgColor="rgba(0,0,0,0.9)"
            style={{ width: 'clamp(96px, 21vmin, 230px)', height: 'auto', borderRadius: 8 }}
          />}
        </>
      )}

      {wifiOpen && (
        <WallWifiSetup
          onClose={() => setWifiOpen(false)}
          onJoined={(ssid) => {
            setWifiOpen(false);
            setJoined(ssid);
            // The hub has an address now: ask for it at once instead of at the next recheck.
            recheckOrigin();
          }}
        />
      )}

      {deliberatelyEmpty && (
        <div style={{ fontSize: 'clamp(10px, 1.85vmin, 20px)', fontWeight: 300, opacity: 0.28 }}>
          {t('emptyDisplay.hideHint', { place: settingsPlaceText(t, 'screen') })}
        </div>
      )}
    </div>
  );
}
