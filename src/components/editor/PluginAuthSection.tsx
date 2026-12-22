'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { editorFetch } from '@/lib/editor-fetch';
import { useDeviceCodeSignIn, type DeviceCodePoll } from '@/hooks/useDeviceCodeSignIn';
import Button from '@/components/ui/Button';
import StatusDot from '@/components/ui/StatusDot';
import { DeviceCodeButton, DeviceCodeLink } from './DeviceCodeParts';
import type { PluginAuth } from '@/types/plugins';
import { useTranslate } from '@/i18n';
import { logger } from '@/lib/logger';
import { SETTINGS_INPUT_CLASS } from '@/components/ui/input-classes';
import FieldHint from '@/components/ui/FieldHint';
import { refusalSentence } from '@/lib/hub-request';

const log = logger('plugin-auth-ui');

interface AuthStatus {
  connected: boolean;
  expiresAt?: number;
  pending?: boolean;
}

/**
 * The "Connection" panel for a plugin declaring a server-side auth adapter.
 * The rendered controls depend on the manifest's flow:
 *   - authorization_code: shows the redirect URL to register + a popup Connect
 *   - device_code: shows a user code + verification URL, polls to completion
 *   - client_credentials: a single Connect button (secrets only)
 *   - garmin: email/password, with a first-class one-time-code (MFA) step
 */
export default function PluginAuthSection({
  pluginId,
  auth,
  memberId,
  onStatusChange,
}: {
  pluginId: string;
  auth: PluginAuth;
  /** Whose sign-in this is, for a plugin with one per person. The caller keys the panel on it, so nothing typed for one person carries over to the next. */
  memberId?: string;
  /** Told after a sign-in or a disconnect, so a list of who is connected can catch up. */
  onStatusChange?: () => void;
}) {
  const t = useTranslate('editor');
  const tCore = useTranslate('core');
  const [status, setStatus] = useState<AuthStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // Garmin fields
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [mfaRequired, setMfaRequired] = useState(false);
  const [mfaCode, setMfaCode] = useState('');

  // Popup (authorization_code) bookkeeping, ref-tracked so unmount can tear
  // both down: a function-local interval/listener would leak past unmount.
  const popupCloseCheck = useRef<ReturnType<typeof setInterval> | null>(null);
  const popupListener = useRef<((event: MessageEvent) => void) | null>(null);

  const cleanupPopupWatch = useCallback(() => {
    if (popupCloseCheck.current) {
      clearInterval(popupCloseCheck.current);
      popupCloseCheck.current = null;
    }
    if (popupListener.current) {
      window.removeEventListener('message', popupListener.current);
      popupListener.current = null;
    }
  }, []);

  const base = `/api/plugins/auth/${encodeURIComponent(pluginId)}`;

  const person = memberId === undefined ? '' : `?memberId=${encodeURIComponent(memberId)}`;

  const readStatus = useCallback(async () => {
    try {
      const res = await editorFetch(`${base}/status${person}`);
      if (res.ok) setStatus(await res.json());
    } catch (err) {
      log.debug('Failed to fetch plugin auth status:', err);
    }
  }, [base, person]);

  /** Read it again after something changed it, and say so. */
  const fetchStatus = useCallback(async () => {
    await readStatus();
    onStatusChange?.();
  }, [readStatus, onStatusChange]);

  useEffect(() => {
    readStatus();
    return cleanupPopupWatch;
  }, [readStatus, cleanupPopupWatch]);

  // --- OAuth2 device_code ---
  // A sign-in that ended is said in our words: the hub's refusal code when it
  // names one, else the generic line. The provider's own English stays in the
  // hub's log.
  const deviceSignIn = useDeviceCodeSignIn({
    start: async () => {
      const res = await editorFetch(`${base}/start${person}`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(refusalSentence(data, tCore) ?? t('settings.pluginAuth.errorGeneric'));
      return {
        userCode: data.userCode,
        verificationUrl: data.verificationUrl,
        intervalMs: (data.interval ?? 5) * 1000,
        expiresInMs: (data.expiresIn ?? 600) * 1000,
      };
    },
    poll: async (): Promise<DeviceCodePoll> => {
      const res = await editorFetch(`${base}/poll${person}`, { method: 'PUT' });
      const data = await res.json();
      if (data.status === 'connected') return { status: 'connected' };
      if (data.status === 'pending') return { status: 'pending', slowDown: data.slowDown === true };
      return { status: 'ended', message: refusalSentence(data, tCore) ?? t('settings.pluginAuth.errorGeneric') };
    },
    onConnected: fetchStatus,
    words: {
      codeExpired: t('deviceSignIn.codeExpired'),
      hubUnreachable: tCore('refusals.unreachable'),
    },
  });

  const cancelDeviceSignIn = deviceSignIn.cancel;
  const clearDeviceSignInError = deviceSignIn.clearError;
  const resetTransient = useCallback(() => {
    setError('');
    setMfaRequired(false);
    setMfaCode('');
    cancelDeviceSignIn();
    clearDeviceSignInError();
  }, [cancelDeviceSignIn, clearDeviceSignInError]);

  // --- OAuth2 authorization_code popup ---
  const connectAuthCode = useCallback(async () => {
    resetTransient();
    setBusy(true);
    try {
      const res = await editorFetch(`${base}/start${person}`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok) {
        setError(refusalSentence(data, tCore) ?? t('settings.pluginAuth.errorGeneric'));
        setBusy(false);
        return;
      }
      const popup = window.open(data.authUrl, 'plugin-auth', 'width=520,height=680');
      // A blocked popup returns null: `popup?.closed` would stay undefined
      // forever, so bail now instead of hanging on "Connecting…".
      if (!popup) {
        setError(t('settings.pluginAuth.popupBlocked'));
        setBusy(false);
        return;
      }
      // Replace any prior watch before arming a new one.
      cleanupPopupWatch();
      const onMessage = (event: MessageEvent) => {
        // Only trust messages from our own callback page.
        if (event.origin !== window.location.origin) return;
        const msg = event.data;
        if (!msg || typeof msg !== 'object') return;
        if (msg.type === 'plugin-auth-success') {
          cleanupPopupWatch();
          setBusy(false);
          fetchStatus();
        } else if (msg.type === 'plugin-auth-error') {
          cleanupPopupWatch();
          setError(t('settings.pluginAuth.errorGeneric'));
          setBusy(false);
        }
      };
      popupListener.current = onMessage;
      window.addEventListener('message', onMessage);
      // If the user closes the popup without finishing, stop showing "busy".
      popupCloseCheck.current = setInterval(() => {
        if (popup.closed) {
          cleanupPopupWatch();
          setBusy(false);
          fetchStatus();
        }
      }, 800);
    } catch (err) {
      log.debug('Auth-code connect failed:', err);
      setBusy(false);
    }
  }, [base, person, fetchStatus, t, cleanupPopupWatch, resetTransient, tCore]);

  const startDeviceSignIn = deviceSignIn.start;
  const connectDevice = useCallback(async () => {
    resetTransient();
    await startDeviceSignIn();
  }, [resetTransient, startDeviceSignIn]);

  // --- OAuth2 client_credentials ---
  const connectClientCredentials = useCallback(async () => {
    resetTransient();
    setBusy(true);
    try {
      const res = await editorFetch(`${base}/start${person}`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok) setError(refusalSentence(data, tCore) ?? t('settings.pluginAuth.errorGeneric'));
      await fetchStatus();
    } catch (err) {
      log.debug('Client-credentials connect failed:', err);
    } finally {
      setBusy(false);
    }
  }, [base, person, fetchStatus, t, resetTransient, tCore]);

  // --- Garmin sign-in ---
  const signInGarmin = useCallback(async () => {
    if (!email.trim() || !password) return;
    setError('');
    setBusy(true);
    try {
      const res = await editorFetch(`${base}/start${person}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim(), password }),
        // Signing in is several calls to Garmin in a row, each under the hub's own limits.
        timeoutMs: null,
      });
      const data = await res.json();
      if (!res.ok) {
        setError(refusalSentence(data, tCore) ?? t('settings.pluginAuth.errorGeneric'));
        return;
      }
      if (data.status === 'mfa_required') {
        setMfaRequired(true);
        setPassword('');
        return;
      }
      // connected
      setPassword('');
      await fetchStatus();
    } catch (err) {
      log.debug('Garmin sign-in failed:', err);
    } finally {
      setBusy(false);
    }
  }, [base, person, email, password, fetchStatus, t, tCore]);

  const submitMfa = useCallback(async () => {
    if (!mfaCode.trim()) return;
    setError('');
    setBusy(true);
    try {
      const res = await editorFetch(`${base}/poll${person}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mfaCode: mfaCode.trim() }),
      });
      const data = await res.json();
      if (data.status === 'connected') {
        setMfaRequired(false);
        setMfaCode('');
        setEmail('');
        await fetchStatus();
        return;
      }
      // still mfa_required (wrong code) or error
      setError(refusalSentence(data, tCore) ?? t('settings.pluginAuth.errorGeneric'));
    } catch (err) {
      log.debug('MFA submit failed:', err);
    } finally {
      setBusy(false);
    }
  }, [base, person, mfaCode, fetchStatus, t, tCore]);

  const disconnect = useCallback(async () => {
    resetTransient();
    setBusy(true);
    try {
      await editorFetch(`${base}/disconnect${person}`, { method: 'DELETE' });
      setEmail('');
      setPassword('');
      await fetchStatus();
    } catch (err) {
      log.debug('Disconnect failed:', err);
    } finally {
      setBusy(false);
    }
  }, [base, person, fetchStatus, resetTransient]);

  // Trigger connect from a plugin's own embedded button (__HS_SDK__.startAuth).
  const startConnect = useCallback(() => {
    if (auth.type === 'garmin') return; // needs credentials typed into the panel
    if (auth.flow === 'authorization_code') return connectAuthCode();
    if (auth.flow === 'device_code') return connectDevice();
    return connectClientCredentials();
  }, [auth, connectAuthCode, connectDevice, connectClientCredentials]);

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (detail?.pluginId === pluginId) startConnect();
    };
    window.addEventListener('hs-plugin-start-auth', handler);
    return () => window.removeEventListener('hs-plugin-start-auth', handler);
  }, [pluginId, startConnect]);

  // ── Rendering ──────────────────────────────────────────────
  if (status === null) {
    return <FieldHint>{t('settings.pluginAuth.loading')}</FieldHint>;
  }

  if (status.connected) {
    return (
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-2 text-sm text-hs-text-body">
            <StatusDot tone="success" />
            {t('settings.pluginAuth.connectedLabel')}
          </span>
          <Button variant="ghost" size="sm" onClick={disconnect} disabled={busy}>
            {t('settings.pluginAuth.disconnectButton')}
          </Button>
        </div>
        <FieldHint>{t('settings.pluginAuth.autoRenewNote')}</FieldHint>
      </div>
    );
  }

  const redirectUri =
    typeof window !== 'undefined' ? `${window.location.origin}/api/plugins/auth/callback` : '';

  return (
    <div className="space-y-3">
      {auth.type === 'garmin' ? (
        <div className="space-y-2">
          <FieldHint>{t('settings.pluginAuth.garmin.intro')}</FieldHint>
          {!mfaRequired ? (
            <>
              <input
                type="email"
                value={email}
                autoComplete="off"
                onChange={(e) => setEmail(e.target.value)}
                placeholder={t('settings.pluginAuth.garmin.emailPlaceholder')}
                className={`w-full ${SETTINGS_INPUT_CLASS}`}
              />
              <input
                type="password"
                value={password}
                autoComplete="new-password"
                onChange={(e) => setPassword(e.target.value)}
                placeholder={t('settings.pluginAuth.garmin.passwordPlaceholder')}
                className={`w-full ${SETTINGS_INPUT_CLASS}`}
              />
              <Button
                variant="primary"
                size="sm"
                onClick={signInGarmin}
                disabled={busy || !email.trim() || !password}
              >
                {busy ? t('settings.pluginAuth.connecting') : t('settings.pluginAuth.garmin.signInButton')}
              </Button>
            </>
          ) : (
            <>
              <FieldHint>{t('settings.pluginAuth.garmin.mfaSent')}</FieldHint>
              <input
                type="text"
                inputMode="numeric"
                value={mfaCode}
                onChange={(e) => setMfaCode(e.target.value)}
                placeholder={t('settings.pluginAuth.garmin.mfaPlaceholder')}
                className={`w-full ${SETTINGS_INPUT_CLASS}`}
              />
              <Button variant="primary" size="sm" onClick={submitMfa} disabled={busy || !mfaCode.trim()}>
                {busy ? t('settings.pluginAuth.connecting') : t('settings.pluginAuth.garmin.mfaButton')}
              </Button>
            </>
          )}
        </div>
      ) : auth.flow === 'device_code' && deviceSignIn.code ? (
        <div className="space-y-2">
          <FieldHint>
            {t('settings.pluginAuth.deviceCodeIntro')}
          </FieldHint>
          <DeviceCodeLink
            url={deviceSignIn.code.verificationUrl}
            className="block text-xs text-hs-accent underline break-all"
          />
          <DeviceCodeButton
            code={deviceSignIn.code.userCode}
            testId="plugin-device-code"
            className="group flex w-full items-center justify-center gap-3 font-mono text-lg tracking-widest text-hs-text-body bg-hs-card border border-hs-border-strong rounded-md py-2 hover:border-hs-accent transition-colors cursor-pointer"
            labelClassName="font-sans text-xs tracking-normal text-hs-text-faint group-hover:text-hs-accent"
          />
          <div className="flex items-center justify-between gap-2">
            <FieldHint>{t('settings.pluginAuth.devicePolling')}</FieldHint>
            <Button variant="ghost" size="sm" onClick={deviceSignIn.cancel}>
              {t('settings.pluginAuth.cancelButton')}
            </Button>
          </div>
        </div>
      ) : (
        <div className="space-y-2">
          {auth.type === 'oauth2' && auth.flow === 'authorization_code' && (
            <div className="space-y-1">
              <FieldHint>{t('settings.pluginAuth.redirectUriLabel')}</FieldHint>
              <code className="block text-[11px] text-hs-text-body bg-hs-card border border-hs-border-strong rounded-md px-2 py-1.5 break-all">
                {redirectUri}
              </code>
            </div>
          )}
          <Button
            variant="primary"
            size="sm"
            onClick={startConnect}
            disabled={busy || deviceSignIn.busy}
          >
            {busy || deviceSignIn.busy ? t('settings.pluginAuth.connecting') : t('settings.pluginAuth.connectButton')}
          </Button>
        </div>
      )}
      {(error || deviceSignIn.error) && <p className="text-xs text-hs-danger">{error || deviceSignIn.error}</p>}
    </div>
  );
}
