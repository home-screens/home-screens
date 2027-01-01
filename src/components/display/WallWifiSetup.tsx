'use client';

import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { ChevronRight, CircleAlert, Eye, EyeOff, Lock, RefreshCw } from 'lucide-react';
import { useTranslate } from '@/i18n';
import { displayFetch } from '@/lib/display-fetch';
import { UI_MONO_STACK, UI_SANS_STACK } from '@/lib/font-registry';
import {
  passwordReady,
  WIFI_NAME_MAX,
  WIFI_PASSWORD_MAX,
  type WallWifiJoin,
  type WallWifiList,
  type WallWifiNetwork,
} from '@/lib/wall-wifi';
import { useWallOverlayScale } from '@/components/modules/shared/useWallOverlayScale';
import { useWallTyping } from '@/components/modules/shared/useWallTyping';
import { WallButton } from '@/components/modules/shared/WallButton';
import { WallKeyboard } from '@/components/modules/shared/WallKeyboard';
import { WallOverlay } from '@/components/modules/shared/WallOverlay';
import { WallTextField } from '@/components/modules/shared/WallTextField';

/** Where the wifi.txt help is, the same address the empty wall prints. */
export const WIFI_HELP_ADDRESS = 'homescreens.dev/docs/troubleshooting';

/** With nobody touching it the sheet closes, so a wall nobody stands at goes back to what it showed. */
const IDLE_CLOSE_MS = 3 * 60_000;
/** Looking takes about five seconds; joining waits up to 55 on the hub. */
const LOOK_TIMEOUT_MS = 30_000;
const JOIN_TIMEOUT_MS = 75_000;

const BG = '#0b0b0d';
const TEXT = '#f5f5f5';
const MUTED = '#a3a3a3';
const FAINT = '#737373';
const EDGE = '#26262a';
const ACCENT = '#3b82f6';
const ERROR = '#fca5a5';

/** The colours the keyboard and the text field read (`wallTypingVars` without a theme: this sheet is always dark). */
const TYPING_VARS = {
  '--wt-bg': '#18181b',
  '--wt-surface': '#2d2d33',
  '--wt-text': TEXT,
  '--wt-text-2': '#d4d4d4',
  '--wt-text-3': FAINT,
  '--wt-border': EDGE,
  '--wt-border-sub': '#1f1f23',
  '--wt-accent': ACCENT,
  '--wt-on-accent': '#fff',
} as CSSProperties;

type Px = (n: number) => number;

/** Which refusal codes have words of their own; anything else says it did not work. */
const REFUSAL_WORDS: Record<string, string> = {
  'wifi.wrongPassword': 'refusals.wifi.wrongPassword',
  'wifi.badPassword': 'refusals.wifi.badPassword',
  'wifi.passwordNeeded': 'refusals.wifi.passwordNeeded',
  'wifi.badName': 'refusals.wifi.badName',
  'wifi.notFound': 'refusals.wifi.notFound',
  'wifi.timedOut': 'refusals.wifi.timedOut',
  'wifi.noAdapter': 'wallWifi.noAdapter',
  'wifi.alreadyOnline': 'wallWifi.alreadyOnline',
  'wifi.cannot': 'wallWifi.cannot',
  'wifi.notThisScreen': 'wallWifi.cannot',
};

/** Codes that mean this screen cannot do it at all, so the list has nothing to offer but Close. */
const DEAD_ENDS = new Set(['wifi.noAdapter', 'wifi.alreadyOnline', 'wifi.cannot', 'wifi.notThisScreen']);

async function codeOf(response: Response): Promise<string> {
  try {
    const body = await response.json() as { code?: unknown };
    return typeof body.code === 'string' ? body.code : '';
  } catch {
    return '';
  }
}

/** Signal as four bars, the lit ones first. */
function Bars({ bars, P }: { bars: number; P: Px }) {
  return (
    <span aria-hidden="true" style={{ display: 'inline-flex', alignItems: 'flex-end', gap: P(5), height: P(46), flexShrink: 0 }}>
      {[1, 2, 3, 4].map((i) => (
        <span key={i} style={{ display: 'block', width: P(9), height: P(10 + i * 9), borderRadius: P(3), background: i <= bars ? '#e5e5e5' : '#3a3a3f' }} />
      ))}
    </span>
  );
}

function plainButton(P: Px, quiet = false): CSSProperties {
  return {
    height: P(88), padding: `0 ${P(36)}px`, borderRadius: P(20), flexShrink: 0, cursor: 'pointer',
    border: `${P(2)}px solid ${quiet ? 'transparent' : '#3a3a3f'}`, background: quiet ? 'transparent' : '#1a1a1d',
    color: quiet ? MUTED : TEXT, font: 'inherit', fontSize: P(30), fontWeight: 500,
    display: 'inline-flex', alignItems: 'center', gap: P(14), touchAction: 'manipulation',
  };
}

function Head({ P, title, sub, right, compact }: { P: Px; title: string; sub?: string; right?: ReactNode; compact: boolean }) {
  return (
    <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: P(24), margin: `0 ${P(8)}px ${P(compact ? 24 : 36)}px` }}>
      <div style={{ minWidth: 0 }}>
        <div data-testid="wall-wifi-title" style={{ fontSize: P(compact ? 46 : 56), fontWeight: 600, letterSpacing: '-0.01em', lineHeight: 1.15, overflowWrap: 'anywhere' }}>{title}</div>
        {sub && <div style={{ fontSize: P(30), color: MUTED, marginTop: P(12), lineHeight: 1.3 }}>{sub}</div>}
      </div>
      {right}
    </div>
  );
}

function ErrorLine({ P, children }: { P: Px; children: ReactNode }) {
  return (
    <div role="alert" data-testid="wall-wifi-error" style={{ fontSize: P(30), color: ERROR, margin: `${P(24)}px ${P(8)}px 0`, display: 'flex', alignItems: 'center', gap: P(14), lineHeight: 1.3 }}>
      <CircleAlert aria-hidden="true" style={{ width: P(36), height: P(36), flexShrink: 0 }} />
      <span>{children}</span>
    </div>
  );
}

type Page =
  | { at: 'list' }
  | { at: 'name' }
  | { at: 'password'; network: WallWifiNetwork; hidden: boolean; error?: string }
  | { at: 'joining'; network: WallWifiNetwork; hidden: boolean };

export interface WallWifiSetupProps {
  onClose: () => void;
  /** The hub is on this network now. */
  onJoined: (ssid: string) => void;
}

/**
 * Wi-Fi setup on the wall's own touchscreen: choose a network, type its
 * password on the wall's keyboard, join. Opened from the hub's own screen
 * while the hub has no cable and no Wi-Fi (`EmptyDisplayHint`, `LostWifiChip`);
 * the hub refuses it from anywhere else (`/api/display/wifi`).
 *
 * The password is shown as it is typed, with Hide beside it: it is typed
 * once, by hand, and dots make a long router password close to impossible.
 * A plugged-in keyboard types into it too, and a mouse works every button.
 */
export default function WallWifiSetup({ onClose, onJoined }: WallWifiSetupProps) {
  const t = useTranslate('core');
  const { P, landscape, w } = useWallOverlayScale();
  const [page, setPage] = useState<Page>({ at: 'list' });
  const [networks, setNetworks] = useState<WallWifiNetwork[] | null>(null);
  const [looking, setLooking] = useState(true);
  const [listProblem, setListProblem] = useState<string | null>(null);
  const [shown, setShown] = useState(true);
  const name = useWallTyping({ maxLength: WIFI_NAME_MAX, exact: true });
  const password = useWallTyping({ maxLength: WIFI_PASSWORD_MAX, exact: true });
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);

  const look = useCallback(async () => {
    setLooking(true);
    setListProblem(null);
    try {
      const response = await displayFetch('/api/display/wifi', { timeoutMs: LOOK_TIMEOUT_MS, cache: 'no-store' });
      if (!alive.current) return;
      if (!response.ok) {
        setListProblem((await codeOf(response)) || 'look');
        setNetworks([]);
      } else {
        setNetworks(((await response.json()) as WallWifiList).networks);
      }
    } catch {
      if (alive.current) setListProblem('look');
    } finally {
      if (alive.current) setLooking(false);
    }
  }, []);
  // The first look starts with the sheet.
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void look();
  }, [look]);

  const join = useCallback(async (network: WallWifiNetwork, hidden: boolean, typed: string) => {
    setPage({ at: 'joining', network, hidden });
    // A name typed by hand comes with no security: the hub looks that up itself.
    const body: WallWifiJoin = { ssid: network.ssid, ...(hidden ? {} : { security: network.security }), hidden, ...(typed ? { password: typed } : {}) };
    let code = '';
    try {
      const response = await displayFetch('/api/display/wifi', {
        method: 'POST', timeoutMs: JOIN_TIMEOUT_MS, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      if (!alive.current) return;
      if (response.ok) {
        onJoined(network.ssid);
        return;
      }
      code = (await codeOf(response)) || 'failed';
    } catch {
      code = 'failed';
    }
    if (alive.current) setPage({ at: 'password', network, hidden, error: code });
  }, [onJoined]);

  const choose = (network: WallWifiNetwork) => {
    password.clear();
    setShown(true);
    if (network.secured) setPage({ at: 'password', network, hidden: false });
    else void join(network, false, '');
  };

  const words = (code: string) => (REFUSAL_WORDS[code] ? t(REFUSAL_WORDS[code], { address: WIFI_HELP_ADDRESS }) : t('wallWifi.failed'));
  const keyboardWidth = landscape ? Math.min(w, P(1240)) : undefined;
  const keyHeight = landscape ? 78 : 104;
  const pad = `${P(landscape ? 40 : 72)}px ${P(56)}px 0`;

  let body: ReactNode;
  let keyboard: ReactNode = null;

  if (page.at === 'list') {
    const deadEnd = listProblem !== null && DEAD_ENDS.has(listProblem);
    body = (
      <>
        <Head
          P={P}
          compact={landscape}
          title={t('wallWifi.chooseTitle')}
          sub={deadEnd ? undefined : t('wallWifi.chooseSub')}
          right={!deadEnd && (
            <WallButton data-testid="wall-wifi-look" disabled={looking} onClick={() => void look()} style={{ ...plainButton(P, true), opacity: looking ? 0.5 : 1 }}>
              <RefreshCw aria-hidden="true" style={{ width: P(32), height: P(32), animation: looking ? 'wall-turn 1s linear infinite' : undefined }} />
              {t(looking ? 'wallWifi.looking' : 'wallWifi.lookAgain')}
            </WallButton>
          )}
        />
        {listProblem && <ErrorLine P={P}>{listProblem === 'look' ? t('wallWifi.lookFailed') : words(listProblem)}</ErrorLine>}
        {!deadEnd && (
          <div
            data-testid="wall-wifi-list"
            style={{
              display: landscape ? 'grid' : 'flex', flexDirection: 'column', gridTemplateColumns: landscape ? '1fr 1fr' : undefined,
              gap: P(14), marginTop: listProblem ? P(28) : 0, minHeight: 0, overflowY: 'auto',
            }}
          >
            {(networks ?? []).map((network) => (
              <WallButton
                key={network.ssid}
                row
                data-testid="wall-wifi-network"
                aria-label={`${network.ssid}. ${t(network.secured ? 'wallWifi.needsPassword' : 'wallWifi.noPassword')}. ${t('wallWifi.signal', { count: network.bars })}`}
                onClick={() => choose(network)}
                style={{
                  height: P(landscape ? 104 : 124), borderRadius: P(24), border: `${P(2)}px solid ${EDGE}`, background: '#17171a', color: TEXT,
                  display: 'flex', alignItems: 'center', gap: P(24), padding: `0 ${P(36)}px`, font: 'inherit', fontSize: P(38), fontWeight: 500,
                  textAlign: 'left', cursor: 'pointer', flexShrink: 0, touchAction: 'manipulation',
                }}
              >
                <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{network.ssid}</span>
                {network.secured
                  ? <Lock aria-hidden="true" style={{ width: P(32), height: P(32), color: FAINT, flexShrink: 0 }} />
                  : <span style={{ fontSize: P(24), color: FAINT, fontWeight: 400, flexShrink: 0 }}>{t('wallWifi.noPassword')}</span>}
                <Bars bars={network.bars} P={P} />
              </WallButton>
            ))}
            {networks !== null && networks.length === 0 && !looking && !listProblem && (
              <div data-testid="wall-wifi-none" style={{ fontSize: P(30), color: MUTED, margin: `${P(12)}px ${P(8)}px`, lineHeight: 1.35 }}>{t('wallWifi.noneFound')}</div>
            )}
            {networks !== null && (
              <WallButton
                row
                data-testid="wall-wifi-other"
                onClick={() => { name.clear(); setPage({ at: 'name' }); }}
                style={{
                  height: P(landscape ? 104 : 124), borderRadius: P(24), border: `${P(2)}px dashed #3a3a3f`, background: 'transparent', color: '#d4d4d4',
                  display: 'flex', alignItems: 'center', gap: P(24), padding: `0 ${P(36)}px`, font: 'inherit', fontSize: P(38), fontWeight: 400,
                  textAlign: 'left', cursor: 'pointer', flexShrink: 0, touchAction: 'manipulation',
                }}
              >
                <span style={{ flex: 1, minWidth: 0 }}>{t('wallWifi.notInList')}</span>
                <ChevronRight aria-hidden="true" style={{ width: P(36), height: P(36), color: FAINT, flexShrink: 0 }} />
              </WallButton>
            )}
          </div>
        )}
        <div style={{ marginTop: 'auto', display: 'flex', justifyContent: 'center', padding: `${P(28)}px 0 ${P(56)}px` }}>
          <WallButton data-testid="wall-wifi-cancel" onClick={onClose} style={plainButton(P)}>{t(deadEnd ? 'wallWifi.close' : 'wallWifi.cancel')}</WallButton>
        </div>
      </>
    );
  } else if (page.at === 'name') {
    const ready = name.text.trim() !== '';
    const next = () => {
      if (!ready) return;
      password.clear();
      setShown(true);
      // A name typed by hand may belong to a network that does not say its name. Whether it
      // needs a password is not known here, so the next page asks and offers "No password".
      setPage({ at: 'password', network: { ssid: name.text.trim(), bars: 1, secured: true, security: '' }, hidden: true });
    };
    body = (
      <>
        <Head
          P={P}
          compact={landscape}
          title={t('wallWifi.nameTitle')}
          sub={landscape ? undefined : t('wallWifi.nameSub')}
          right={<WallButton data-testid="wall-wifi-back" onClick={() => setPage({ at: 'list' })} style={plainButton(P)}>{t('wallWifi.back')}</WallButton>}
        />
        <WallTextField P={P} text={name.text} placeholder={t('wallWifi.namePlaceholder')} left={name.left} fontSize={landscape ? 44 : 52} minHeight={landscape ? 104 : 128} testId="wall-wifi-name" />
      </>
    );
    keyboard = (
      <WallKeyboard
        kind="password" P={P} maxWidth={keyboardWidth} keyHeight={keyHeight}
        onKey={name.onKey} onDelete={name.onDelete} shift={name.shift} onShift={name.onShift} round={name.round}
        onAction={next} actionLabel={t('wallWifi.next')} actionDisabled={!ready}
      />
    );
  } else if (page.at === 'password') {
    const { network, hidden, error } = page;
    const ready = passwordReady(network.secured, password.text);
    const back = () => setPage(hidden ? { at: 'name' } : { at: 'list' });
    body = (
      <>
        <Head
          P={P}
          compact={landscape}
          title={t('wallWifi.passwordTitle', { name: network.ssid })}
          sub={landscape ? undefined : t('wallWifi.passwordSub')}
          right={<WallButton data-testid="wall-wifi-back" onClick={back} style={plainButton(P)}>{t('wallWifi.back')}</WallButton>}
        />
        <WallTextField
          P={P}
          text={shown ? password.text : '\u2022'.repeat(password.text.length)}
          placeholder=""
          left={password.left}
          fontSize={landscape ? 44 : 52}
          minHeight={landscape ? 104 : 128}
          fontFamily={UI_MONO_STACK}
          error={!!error}
          testId="wall-wifi-password"
          trailing={(
            <WallButton
              data-testid="wall-wifi-hide"
              aria-pressed={!shown}
              onClick={() => setShown((v) => !v)}
              style={{
                height: P(84), padding: `0 ${P(26)}px`, borderRadius: P(18), border: 0, background: EDGE, color: '#d4d4d4', flexShrink: 0,
                font: 'inherit', fontFamily: UI_SANS_STACK, fontSize: P(28), fontWeight: 500, display: 'inline-flex', alignItems: 'center', gap: P(12),
                cursor: 'pointer', touchAction: 'manipulation',
              }}
            >
              {shown ? <EyeOff aria-hidden="true" style={{ width: P(32), height: P(32) }} /> : <Eye aria-hidden="true" style={{ width: P(32), height: P(32) }} />}
              {t(shown ? 'wallWifi.hide' : 'wallWifi.show')}
            </WallButton>
          )}
        />
        {error
          ? <ErrorLine P={P}>{words(error)}</ErrorLine>
          : <div style={{ fontSize: P(landscape ? 24 : 26), color: FAINT, margin: `${P(landscape ? 14 : 22)}px ${P(8)}px 0` }}>{t('wallWifi.passwordNote')}</div>}
        {hidden && password.text === '' && (
          <WallButton
            data-testid="wall-wifi-open"
            onClick={() => void join(network, hidden, '')}
            style={{ ...plainButton(P), alignSelf: 'flex-start', marginTop: P(landscape ? 14 : 26) }}
          >
            {t('wallWifi.noPassword')}
          </WallButton>
        )}
      </>
    );
    keyboard = (
      <WallKeyboard
        kind="password" P={P} maxWidth={keyboardWidth} keyHeight={keyHeight}
        onKey={password.onKey} onDelete={password.onDelete} shift={password.shift} onShift={password.onShift} round={password.round}
        onAction={() => { if (ready) void join(network, hidden, password.text); }} actionLabel={t('wallWifi.join')} actionDisabled={!ready}
      />
    );
  } else {
    body = (
      <div data-testid="wall-wifi-joining" style={{ margin: 'auto', textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: P(8) }}>
        <span
          aria-hidden="true"
          style={{
            width: P(110), height: P(110), borderRadius: '50%', border: `${P(9)}px solid ${EDGE}`, borderTopColor: '#60a5fa',
            marginBottom: P(40), animation: 'wall-turn 1s linear infinite', boxSizing: 'border-box',
          }}
        />
        <div role="status" style={{ fontSize: P(56), fontWeight: 600, letterSpacing: '-0.01em', lineHeight: 1.15, overflowWrap: 'anywhere' }}>{t('wallWifi.joiningTitle', { name: page.network.ssid })}</div>
        <div style={{ fontSize: P(30), color: MUTED, marginTop: P(12) }}>{t('wallWifi.joiningSub')}</div>
      </div>
    );
  }

  return (
    <WallOverlay
      label={t('wallWifi.label')}
      testId="wall-wifi"
      onClose={onClose}
      autoCloseMs={IDLE_CLOSE_MS}
      // The hub is busy on the radio: nobody is expected to touch anything until it answers.
      paused={looking || page.at === 'joining'}
      closeOnScrim={false}
      scrim={BG}
      style={{ ...TYPING_VARS, color: TEXT, fontFamily: UI_SANS_STACK, cursor: 'default' }}
    >
      <div data-page={page.at} style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, display: 'flex', flexDirection: 'column' }}>
        <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', padding: pad, boxSizing: 'border-box' }}>{body}</div>
        {keyboard}
      </div>
    </WallOverlay>
  );
}
