'use client';

import { Suspense, useState, useEffect, useRef } from 'react';
import { useSearchParams } from 'next/navigation';
import { ChevronRight } from 'lucide-react';
import { useTranslate } from '@/i18n';
import HomeScreensLogo from '@/components/brand/HomeScreensLogo';
import {
  RESET_COMMAND,
  AUTH_FILE,
  DOCKER_RESET_COMMAND,
  RESET_COMMAND_AS_ROOT,
  DOCKER_RESET_COMMAND_AS_ROOT,
} from '@/lib/password-reset';
import { settingsPlaceText } from '@/lib/settings-route';
import { publicFetch } from '@/lib/hub-request';
import { isWallPagePath } from '@/lib/wall-page-path';
import { storageProblemText } from '@/hooks/useStorageProblem';

/**
 * Turn a login failure into a sentence in the reader's language.
 *
 * The route's `error` field is an English string meant for non-browser
 * callers; rendering it here left one red line of English in the middle of an
 * otherwise fully translated page. `code` is the contract the page reads, and
 * a rate-limited answer carries the wait so the message can say how long
 * rather than "later": someone who has just been locked out and then types
 * the right password would otherwise read "too many attempts" and conclude
 * their password is wrong.
 */
function messageForFailure(
  data: { code?: unknown; retryAfterSeconds?: unknown; error?: unknown },
  t: ReturnType<typeof useTranslate>,
): string {
  if (data.code === 'invalid_password') return t('login.errors.wrongPassword');
  if (data.code === 'rate_limited') {
    const seconds = typeof data.retryAfterSeconds === 'number' ? data.retryAfterSeconds : 0;
    // Round up, and never say "0 minutes": under a minute still reads as 1.
    const minutes = Math.max(1, Math.ceil(seconds / 60));
    return t('login.errors.tooManyTries', { count: minutes });
  }
  return typeof data.error === 'string' && data.error
    ? data.error
    : t('login.loginFailed');
}

/**
 * Where to go after signing in: a page on this hub, or the editor.
 *
 * The address is resolved the way the browser will resolve it and then
 * compared, because a prefix test is not enough: `/\other.example` and a
 * path with a tab in it both start with one slash and both leave the hub.
 */
function safeReturnPath(raw: string | null): string {
  if (!raw || typeof window === 'undefined') return '/editor';
  try {
    const target = new URL(raw, window.location.origin);
    if (target.origin !== window.location.origin) return '/editor';
    return target.pathname + target.search + target.hash;
  } catch {
    return '/editor';
  }
}

/** How often a turned-away browser asks whether it is allowed again. */
const RESTRICTED_RECHECK_MS = 30_000;
/**
 * How long the page waits on the hub before it shows the form anyway. Shorter
 * than the recheck above, so one ask has ended before the next begins.
 */
const STATUS_TIMEOUT_MS = 15_000;

function LoginForm() {
  const t = useTranslate('core');
  const searchParams = useSearchParams();
  const from = safeReturnPath(searchParams.get('from'));
  // A phone signed in with its own key asked for something that takes the
  // password, so being signed in already is no reason to go straight back.
  const needsPassword = searchParams.get('needs') === 'password';
  // Only a wall sent here goes back to the wall. Offered to a phone that came
  // to sign in for /remote, the link turned that phone into a wall waiting
  // to be let in.
  const fromPath = from.split(/[?#]/)[0];
  const fromWall = isWallPagePath(fromPath);
  // Someone on their way to the Family remote, often a second grown-up or a
  // sitter who scanned a code: the page says which door this is, and points
  // the one who only needs the chores at the page with no password.
  const fromRemote = fromPath === '/remote' || fromPath.startsWith('/remote/');

  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [checking, setChecking] = useState(true);
  const [ipRestricted, setIpRestricted] = useState(false);
  // Home Screens answered that it cannot open its own password file, so
  // nobody can sign in until someone fixes it on the computer it runs on.
  const [authUnreadable, setAuthUnreadable] = useState(false);
  // Opened from outside the home, where Kids' chores is not open to anybody
  // without the password.
  const [fromOutside, setFromOutside] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  // If already authenticated or auth is disabled, redirect immediately.
  // IMPORTANT: check ipRestricted BEFORE the authenticated redirect, otherwise
  // an authenticated user whose IP just got restricted would infinite-loop
  // between /editor and /login.
  // The reset advice differs in Docker, where the reset command is not installed.
  const [inDocker, setInDocker] = useState(false);
  // The whole data folder belongs to another account, not only that file:
  // clearing the password would not help, since nothing could be saved.
  const [cannotWrite, setCannotWrite] = useState(false);
  useEffect(() => {
    publicFetch('/api/health', { timeoutMs: STATUS_TIMEOUT_MS })
      .then((res) => (res.ok ? res.json() : null))
      .then((body: { install?: string; storage?: string } | null) => {
        setInDocker(body?.install === 'docker');
        setCannotWrite(body?.storage === 'cannot-write');
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    async function checkStatus() {
      try {
        const res = await publicFetch('/api/auth/status', { timeoutMs: STATUS_TIMEOUT_MS });
        if (!res.ok) {
          // The route reads only the password file, so its own refusal (a
          // JSON body with an error) means that file cannot be opened: owned
          // by another account, or damaged. Going on to `from` would only be
          // sent back here, round and round. A page from something in front
          // of the hub is not JSON, and the form shows as if unreachable.
          const body: unknown = await res.json().catch(() => null);
          if (body && typeof (body as { error?: unknown }).error === 'string') setAuthUnreadable(true);
        } else {
          const data = await res.json();
          setFromOutside(data.fromOutside === true);
          if (data.ipRestricted) {
            setIpRestricted(true);
          } else if (!data.authEnabled || (data.authenticated && !(needsPassword && data.byPhoneKey))) {
            window.location.href = from;
            return;
          }
        }
      } catch {
        // If status check fails, show the login form
      }
      setChecking(false);
      setTimeout(() => inputRef.current?.focus(), 50);
    }
    checkStatus();
  }, [from, needsPassword]);

  // While this address is turned away, keep asking: once a grown-up adds it
  // (the screen plugged into the hub, after "Add it and save"), go back to
  // the page it was sent here from. Nobody is at that screen's keyboard.
  useEffect(() => {
    if (!ipRestricted) return;
    const timer = setInterval(async () => {
      try {
        const data = await (await publicFetch('/api/auth/status', { timeoutMs: STATUS_TIMEOUT_MS })).json();
        if (!data.ipRestricted) window.location.href = from;
      } catch {
        // The hub is restarting or unreachable; ask again next time.
      }
    }, RESTRICTED_RECHECK_MS);
    return () => clearInterval(timer);
  }, [ipRestricted, from]);

  // Once the file is fixed, carry on by itself: the person who fixed it is
  // at the other computer, and this page may be a wall nobody is touching.
  useEffect(() => {
    if (!authUnreadable) return;
    const timer = setInterval(async () => {
      try {
        const res = await publicFetch('/api/auth/status', { timeoutMs: STATUS_TIMEOUT_MS });
        if (res.ok) window.location.reload();
      } catch {
        // The hub is restarting or unreachable; ask again next time.
      }
    }, RESTRICTED_RECHECK_MS);
    return () => clearInterval(timer);
  }, [authUnreadable]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!password.trim() || loading) return;

    setLoading(true);
    setError(null);

    try {
      const res = await publicFetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password, rememberMe }),
      });

      if (res.ok) {
        window.location.href = from;
        return;
      }

      const data = await res.json();
      // Turned off since this page opened: there is nothing left to sign in to.
      if (data.code === 'phone.noPassword') {
        window.location.href = from;
        return;
      }
      setError(messageForFailure(data, t));
      setPassword('');
    } catch {
      setError(t('login.unreachable'));
    } finally {
      setLoading(false);
    }
  }

  if (checking) {
    return (
      <div className="h-screen flex items-center justify-center text-hs-text-faint text-sm">
        {t('login.checkingAuth')}
      </div>
    );
  }

  return (
    // Scrolls in its own right: the auth layout clips at the viewport, and the
    // reset-password panel below can push the card past the fold on a phone.
    // The card centres itself with its margins, so that a card taller than the
    // screen starts at the top and can be scrolled to its end, and the room at
    // the bottom counts the phone's own bar where the page can measure it.
    // A phone on its side has little height: the room around the card shrinks
    // there, so that the card and its Back link are in view as the page opens.
    <div className="h-screen overflow-y-auto flex justify-center px-4 pt-8 pb-[calc(2rem+env(safe-area-inset-bottom))] [@media(max-height:500px)]:pt-2 [@media(max-height:500px)]:pb-[calc(0.5rem+env(safe-area-inset-bottom))]">
      <div className="w-full max-w-sm my-auto">
        <div className="flex flex-col items-center mb-8 [@media(max-height:500px)]:mb-4">
          <HomeScreensLogo className="mb-4" />
          {fromRemote && !authUnreadable && !ipRestricted && (
            <h1 className="text-xl font-bold text-hs-text-primary mb-1.5" data-testid="login-remote-title">
              {t(needsPassword ? 'login.moreSettings' : 'launcher.remote.title')}
            </h1>
          )}
          {!authUnreadable && (
            <p className="text-sm text-hs-text-faint text-center">
              {ipRestricted
                ? t('login.ipBlocked')
                : t(needsPassword ? 'login.needsPassword' : fromRemote ? 'login.enterHubPassword' : 'login.enterPasswordToContinue')}
            </p>
          )}
        </div>

        {ipRestricted && (
          <div className="rounded-lg bg-hs-danger/10 border border-hs-danger/30 px-4 py-3 mb-4">
            <p className="text-sm font-medium text-hs-danger">{t('login.accessRestricted')}</p>
            <p className="text-xs text-hs-text-muted mt-1">
              {t('login.accessRestrictedDescription')}
            </p>
          </div>
        )}

        {/* Signing in reads the same file, so the form would only fail too. */}
        {authUnreadable && (
          <div
            data-testid="login-auth-unreadable"
            className="rounded-lg bg-hs-danger/10 border border-hs-danger/30 px-4 py-3 mb-4 space-y-2"
          >
            <p className="text-sm font-medium text-hs-danger">{t('login.unreadable.title')}</p>
            {cannotWrite ? (
              <p className="text-xs text-hs-text-muted">
                {storageProblemText({ problem: 'cannot-write', install: inDocker ? 'docker' : 'device' }, t)}
              </p>
            ) : (
              <>
                <p className="text-xs text-hs-text-muted">
                  {inDocker ? t('login.unreadable.dockerBody') : t('login.unreadable.body')}
                </p>
                <code className="block text-xs text-hs-text-body bg-hs-input rounded px-2 py-1.5 break-all">
                  {inDocker ? DOCKER_RESET_COMMAND_AS_ROOT : RESET_COMMAND_AS_ROOT}
                </code>
                <p className="text-xs text-hs-text-faint">
                  {t('login.unreadable.after', { place: settingsPlaceText(t, 'security') })}
                </p>
              </>
            )}
          </div>
        )}

        {!ipRestricted && !authUnreadable && <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            {/* 16px letters: below that iPhones zoom in on the box, and the page runs off the side. */}
            <input
              ref={inputRef}
              type="password"
              value={password}
              onChange={(e) => { setPassword(e.target.value); setError(null); }}
              placeholder={t('login.passwordPlaceholder')}
              autoComplete="current-password"
              className="w-full rounded-lg bg-hs-input border border-hs-border-strong text-hs-text-body px-4 py-3 text-base focus:outline-none focus:border-hs-accent placeholder:text-hs-text-faint"
            />
          </div>

          {/* On a phone's own pages the password lasts an hour, whatever is ticked. */}
          {!needsPassword && <label className="flex items-center gap-2 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={rememberMe}
              onChange={(e) => setRememberMe(e.target.checked)}
              className="accent-hs-accent rounded"
            />
            <span className="text-sm text-hs-text-muted">{t('login.rememberMe')}</span>
          </label>}

          {error && (
            <p className="text-sm text-hs-danger text-center">{error}</p>
          )}

          <button
            type="submit"
            disabled={!password.trim() || loading}
            // Amber on the way to the remote, whose buttons all are.
            className={`w-full rounded-lg font-medium py-3 text-sm transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
              fromRemote ? 'bg-[#f59e0b] hover:bg-amber-400 text-hs-on-warning' : 'bg-hs-accent hover:bg-hs-accent-hover text-white'
            }`}
          >
            {loading ? t('login.signingIn') : t('login.unlock')}
          </button>
        </form>}

        {/* Recovery lives here rather than only on the Security page, which is
            behind the very password this explains how to clear. */}
        {!ipRestricted && !authUnreadable && (
          <details className="group mt-4">
            <summary className="flex min-h-11 items-center justify-center gap-1 list-none [&::-webkit-details-marker]:hidden text-sm text-hs-text-secondary hover:text-hs-text-muted transition-colors cursor-pointer">
              {/* Drawn here: an iPhone shows the browser's own mark as an emoji. */}
              <ChevronRight size={16} aria-hidden="true" className="shrink-0 transition-transform group-open:rotate-90" />
              {t('login.forgotPassword.link')}
            </summary>
            <div className="mt-3 rounded-lg bg-hs-card border border-hs-border-strong px-4 py-3 space-y-2">
              <p className="text-sm font-medium text-hs-text-body">
                {t('login.forgotPassword.title')}
              </p>
              {inDocker ? (
                // The image has no command on the path; the same script runs through Docker.
                <>
                  <p className="text-xs text-hs-text-muted">{t('login.forgotPassword.dockerBody')}</p>
                  <code
                    className="block text-xs text-hs-text-body bg-hs-input rounded px-2 py-1.5 break-all"
                    data-testid="forgot-password-docker"
                  >
                    {DOCKER_RESET_COMMAND}
                  </code>
                </>
              ) : (
                <>
                  <p className="text-xs text-hs-text-muted">{t('login.forgotPassword.body')}</p>
                  <code className="block text-xs text-hs-text-body bg-hs-input rounded px-2 py-1.5 break-all">
                    {RESET_COMMAND}
                  </code>
                  <p className="text-xs text-hs-text-faint">
                    {t('login.forgotPassword.fallback', { file: AUTH_FILE })}
                  </p>
                </>
              )}
              <p className="text-xs text-hs-text-faint">{t('login.forgotPassword.after', { place: settingsPlaceText(t, 'security') })}</p>
            </div>
          </details>
        )}

        {fromRemote && !needsPassword && !fromOutside && !ipRestricted && !authUnreadable && (
          <div className="mt-6 pt-5 border-t border-hs-border text-center" data-testid="login-only-chores">
            <p className="text-sm text-hs-text-muted">{t('login.onlyChores')}</p>
            {/* A plain link: Kids' chores is another page, loaded fresh. */}
            <a
              href="/chores"
              className="mt-1.5 flex items-center justify-center min-h-11 rounded-lg border border-hs-border-strong text-sm font-semibold text-hs-text-body hover:bg-hs-hover transition-colors"
            >
              {t('login.openChores')}
            </a>
            <p className="text-xs text-hs-text-faint mt-2">{t('login.choresNoPassword')}</p>
          </div>
        )}

        {needsPassword && (
          <div className="text-center mt-6">
            <a href="/remote?tab=control" className="inline-flex items-center min-h-11 px-4 text-sm text-hs-text-secondary hover:text-hs-text-muted transition-colors">
              {t('actions.back')}
            </a>
          </div>
        )}

        {fromWall && (
          <div className="text-center mt-6">
            {/* A whole page load, not a soft one: this page's own
                Content-Security-Policy lets nothing in from another address,
                and a wall reached without a reload would keep it. */}
            <a
              href={from}
              className="text-xs text-hs-text-secondary hover:text-hs-text-muted transition-colors"
            >
              {t('login.backToDisplay')}
            </a>
          </div>
        )}
      </div>
    </div>
  );
}

function LoadingFallback() {
  const t = useTranslate('core');
  return (
    <div className="h-screen flex items-center justify-center text-hs-text-faint text-sm">
      {t('login.loading')}
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<LoadingFallback />}>
      <LoginForm />
    </Suspense>
  );
}
