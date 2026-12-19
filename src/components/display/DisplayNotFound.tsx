'use client';

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useTranslate } from '@/i18n';
import { displayFetch } from '@/lib/display-fetch';
import { getDisplayClientId } from '@/lib/display-client-id';
import { WallButton } from '@/components/modules/shared/WallButton';
import { settingsPlaceText } from '@/lib/settings-route';

interface DisplayNotFoundProps {
  displayId: string;
}

const COMMAND_POLL_MS = 3_000;
const CHECK_POLL_MS = 5_000;
/**
 * Maximum time a stranded display ID sits on DisplayNotFound before we
 * auto-navigate to `/display` (which the server redirects to the current
 * default). 60 s is long enough for a legitimately-bootstrapping new Pi
 * to be adopted from the editor, and short enough that a hub chromium
 * stuck on a dead URL (e.g. after the user renamed the display) recovers
 * itself without a power cycle.
 */
const AUTO_RECOVER_MS = 60_000;

/**
 * Rendered when a display loads `/display/<id>` for an ID that does not
 * exist in the hub's `displays` registry. The page does two things:
 *
 * 1. **Heartbeat / discovery**: polls `/api/display/commands?display=<id>`
 *    every 3 s. The drain endpoint adds the ID to the hub's `knownDisplays`
 *    set even when there are no commands to drain, which makes the display
 *    appear in the editor's "Unadopted Displays" section so the user can
 *    click "Adopt" without typing the ID by hand.
 *
 * 2. **Adoption check**: polls `/api/displays?id=<id>` every 5 s. The
 *    moment that endpoint reports `adopted: true`, the page hard-reloads;
 *    the next render runs through `filterConfigForDisplay` and mounts
 *    `ScreenRotator` instead of this fallback.
 *
 * This is intentionally a fetch-poll, not a full-page reload loop: fewer
 * network round trips, no browser flicker, and the heartbeat keeps flowing
 * the entire time the user is browsing the editor.
 */
export default function DisplayNotFound({ displayId }: DisplayNotFoundProps) {
  const t = useTranslate('core');

  const reloadingRef = useRef(false);
  const navigatingRef = useRef(false);

  /**
   * When the hub already has at least one registered display, a stranded
   * chromium tab at this URL is almost certainly a stale redirect target,
   * not a brand-new Pi waiting to be adopted. We surface a visible countdown
   * so the user can see self-recovery is pending, plus a tap target for
   * touchscreens that want to recover immediately. `null` means no recovery
   * (single-display hub or bootstrap install with no other displays yet).
   */
  const [recoverDeadline, setRecoverDeadline] = useState<number | null>(null);
  const [msRemaining, setMsRemaining] = useState<number | null>(null);

  const goToDefault = () => {
    if (navigatingRef.current) return;
    navigatingRef.current = true;
    // Navigate to the bare /display entry point so the server-side
    // redirect picks the current default (main or first registered).
    // `replace`, so the wall keeps no history for a sideways swipe to go
    // back through.
    window.location.replace('/display');
  };

  useEffect(() => {
    let mounted = true;
    const commandsUrl = `/api/display/commands?display=${encodeURIComponent(displayId)}`;
    const statusUrl = '/api/display/status';
    const checkUrl = `/api/displays?id=${encodeURIComponent(displayId)}`;

    // One ask of each kind at a time. With the hub away every ask lives its
    // full deadline, and a tick that started another on top would fill the
    // browser's connections to the hub with dead requests; the check that
    // notices the adoption would then wait behind them.
    let beating = false;
    let checking = false;

    async function heartbeat() {
      if (beating) return;
      beating = true;
      try {
        await sendHeartbeat();
      } finally {
        beating = false;
      }
    }

    async function sendHeartbeat() {
      // Drain commands (adds this display to knownDisplays so the editor
      // surfaces it in the "Unadopted Displays" section). We don't care
      // about the response body: the side effect is what matters.
      try {
        await displayFetch(commandsUrl);
      } catch {
        // ignore: keep retrying on the next interval
      }

      // Also POST a stub status with our reported viewport so the editor
      // can pre-fill per-display dimensions when the user clicks "Adopt".
      // `innerWidth`/`innerHeight` are post-rotation, so a 1920×1080 panel
      // with --transform 90 reports as 1080×1920 directly.
      //
      // `clientId` is a stable per-tab UUID: the hub keys viewport reports
      // per (displayId, clientId), so two tabs with the same display ID
      // don't silently flap their viewports in the editor: they both show
      // up as distinct reporters.
      try {
        await displayFetch(statusUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            displayId,
            clientId: getDisplayClientId(),
            currentScreen: { index: 0, id: '', name: '' },
            screenCount: 0,
            activeProfile: null,
            displayState: 'active',
            timestamp: Date.now(),
            reportedViewport: {
              width: window.innerWidth,
              height: window.innerHeight,
            },
          }),
        });
      } catch {
        // ignore
      }
    }

    async function check() {
      if (!mounted || reloadingRef.current || checking) return;
      checking = true;
      try {
        const res = await displayFetch(checkUrl);
        if (!res.ok) return;
        const data = (await res.json()) as { adopted?: boolean };
        if (data.adopted && mounted) {
          reloadingRef.current = true;
          window.location.reload();
        }
      } catch {
        // ignore
      } finally {
        checking = false;
      }
    }

    async function discoverOtherDisplays() {
      // Fetch the full registry so we can tell "bootstrap scenario" (no
      // other displays: wait forever for adoption) apart from "stranded
      // URL" (other displays already exist: auto-recover after 60s).
      try {
        const res = await displayFetch('/api/displays');
        if (!res.ok || !mounted) return;
        const data = (await res.json()) as { displays?: Array<{ id: string }> };
        if (data.displays && data.displays.length > 0 && mounted) {
          setRecoverDeadline(Date.now() + AUTO_RECOVER_MS);
        }
      } catch {
        // ignore: without knowing, we default to waiting indefinitely
      }
    }

    heartbeat();
    check();
    discoverOtherDisplays();
    const heartbeatTimer = setInterval(heartbeat, COMMAND_POLL_MS);
    const checkTimer = setInterval(check, CHECK_POLL_MS);

    // Re-report viewport on orientation/resize changes so the editor sees
    // an updated value if the user rotates the display at runtime.
    const onResize = () => { heartbeat(); };
    window.addEventListener('resize', onResize);

    return () => {
      mounted = false;
      clearInterval(heartbeatTimer);
      clearInterval(checkTimer);
      window.removeEventListener('resize', onResize);
    };
  }, [displayId]);

  // Countdown tick + auto-navigate when the deadline passes. Separate from
  // the heartbeat effect so the heartbeat interval doesn't need to know or
  // care about the countdown state.
  useEffect(() => {
    if (recoverDeadline === null) return;
    const tick = () => {
      const remaining = recoverDeadline - Date.now();
      setMsRemaining(Math.max(0, remaining));
      if (remaining <= 0) {
        goToDefault();
      }
    };
    tick();
    const id = setInterval(tick, 250);
    return () => clearInterval(id);
  }, [recoverDeadline]);

  return (
    <NotAddedYet displayId={displayId}>
      {/* Auto-recovery, only when the hub already has other registered
           displays. A fresh bootstrap install never sees this. */}
      {recoverDeadline !== null && msRemaining !== null && (
        <div
          style={{
            marginTop: 32,
            padding: 20,
            borderRadius: 12,
            backgroundColor: '#171717',
            border: '1px solid #262626',
            textAlign: 'center',
          }}
        >
          <div style={{ fontSize: 13, color: '#a3a3a3', marginBottom: 12, lineHeight: 1.5 }}>
            {t('displayNotFound.recoveryNotice', { seconds: Math.ceil(msRemaining / 1000) })}
          </div>
          <WallButton
            onClick={goToDefault}
            style={{
              display: 'inline-block',
              padding: '10px 20px',
              borderRadius: 8,
              border: '1px solid #3b82f6',
              backgroundColor: '#3b82f6',
              color: '#ffffff',
              fontSize: 14,
              fontWeight: 600,
              cursor: 'pointer',
              fontFamily: 'inherit',
              minHeight: 44,
              minWidth: 44,
            }}
          >
            {t('displayNotFound.goToDefault')}
          </WallButton>
        </div>
      )}
    </NotAddedYet>
  );
}

/**
 * The words a display shows while it waits to be added, with room below
 * them for whatever the caller has to add. Shared with `WallGate`, which
 * shows the same thing to a browser that has not been let in yet.
 */
export function NotAddedYet({ displayId, children }: { displayId: string; children?: ReactNode }) {
  const t = useTranslate('core');
  return (
    <WallNoticePage>
      <div
        style={{
          fontSize: 13,
          fontWeight: 600,
          letterSpacing: '0.18em',
          textTransform: 'uppercase',
          color: '#737373',
          marginBottom: 12,
        }}
      >
        {t('displayNotFound.notRegistered')}
      </div>
      <h1 style={{ ...WALL_NOTICE_TITLE, fontSize: 48, wordBreak: 'break-word' }}>{displayId}</h1>
      <p style={WALL_NOTICE_BODY}>
        {t('displayNotFound.adoptionLine1')}{' '}
        {t('displayNotFound.adoptionLine2')}{' '}
        <strong>{settingsPlaceText(t, 'displays')}</strong>,{' '}
        {t('displayNotFound.andClick')} <strong>{t('displayNotFound.adoptLabel')}</strong>{' '}
        {t('displayNotFound.nextTo')}{' '}
        <code
          style={{
            padding: '2px 8px',
            borderRadius: 4,
            backgroundColor: '#262626',
            color: '#e5e5e5',
            fontSize: 16,
          }}
        >
          {displayId}
        </code>
        .
      </p>
      <WaitingPill>{t('displayNotFound.waitingForAdoption')}</WaitingPill>

      {children}
    </WallNoticePage>
  );
}

/**
 * The dark page a wall shows in place of a layout while it waits for a
 * grown-up: its words in one narrow column in the middle of the screen.
 */
export function WallNoticePage({ children }: { children: ReactNode }) {
  return (
    <div
      style={{
        width: '100vw',
        height: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: '#0a0a0a',
        color: '#e5e5e5',
        fontFamily: 'var(--font-inter), Inter, system-ui, sans-serif',
        padding: 32,
        textAlign: 'center',
      }}
    >
      <div style={{ maxWidth: 540 }}>{children}</div>
      {/* The pill's dot pulses with this, so it lives with the page the pill sits on. */}
      <style>{`
        @keyframes hs-pulse {
          0%, 100% { opacity: 0.4; transform: scale(0.9); }
          50%      { opacity: 1;   transform: scale(1.15); }
        }
      `}</style>
    </div>
  );
}

/** The heading of a `WallNoticePage`. */
export const WALL_NOTICE_TITLE: CSSProperties = { fontSize: 40, fontWeight: 600, margin: '0 0 24px', color: '#fafafa' };

/** The sentence under it. */
export const WALL_NOTICE_BODY: CSSProperties = { fontSize: 18, lineHeight: 1.5, color: '#a3a3a3', margin: '0 0 32px' };

/** "Still waiting", with a slow green dot to show the page is alive. Only inside a `WallNoticePage`. */
export function WaitingPill({ children }: { children: ReactNode }) {
  return (
    <div
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 10,
        padding: '10px 16px',
        borderRadius: 999,
        backgroundColor: '#171717',
        border: '1px solid #262626',
        fontSize: 13,
        color: '#737373',
      }}
    >
      <span
        style={{
          display: 'inline-block',
          width: 8,
          height: 8,
          borderRadius: '50%',
          backgroundColor: '#22c55e',
          animation: 'hs-pulse 1.6s ease-in-out infinite',
        }}
      />
      {children}
    </div>
  );
}
