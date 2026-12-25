'use client';

import { useEffect } from 'react';

/** The part of a wake lock this hook uses, so an old browser's own shape fits. */
interface HeldLock {
  released?: boolean;
  release: () => Promise<void> | void;
}

interface WakeLockSource {
  request: (type: 'screen') => Promise<HeldLock> | HeldLock;
}

/** The browser's wake lock, or null where it has none (or hides it, as on a page not served securely). */
function wakeLockSource(): WakeLockSource | null {
  if (typeof navigator === 'undefined') return null;
  try {
    const source = (navigator as { wakeLock?: Partial<WakeLockSource> }).wakeLock;
    return source && typeof source.request === 'function' ? (source as WakeLockSource) : null;
  } catch {
    return null;
  }
}

function letGo(lock: HeldLock) {
  try {
    const done = lock.release();
    if (done && typeof done.then === 'function') done.then(undefined, () => {});
  } catch {
    // Already gone.
  }
}

/**
 * Asks the browser to keep the screen on while the wall is showing, so a
 * tablet or a TV running the wall in its own browser does not lock itself or
 * start its screensaver. The kiosk on a Pi never sleeps anyway, and its panel
 * is switched off by the power agent, which a held lock does not stop.
 *
 * Held while the wall is asleep too. Sleep is a black layer over the page: a
 * device that locked itself then could not be woken by the schedule, a touch
 * on the wall or the phone, because the page would no longer be running.
 *
 * The browser drops the lock whenever the page is hidden, so it is asked for
 * again each time the page comes back. A browser without the API, or one that
 * says no, is left alone: nothing is thrown and nothing is logged.
 */
export function useWallWakeLock(enabled = true): void {
  useEffect(() => {
    if (!enabled) return;
    const source = wakeLockSource();
    if (!source) return;

    let lock: HeldLock | null = null;
    let asking = false;
    let stopped = false;

    const ask = () => {
      if (stopped || asking) return;
      if (document.visibilityState !== 'visible') return;
      if (lock && lock.released !== true) return;
      lock = null;
      asking = true;
      let answer: Promise<HeldLock>;
      try {
        answer = Promise.resolve(source.request('screen'));
      } catch {
        asking = false;
        return;
      }
      answer.then(
        (held) => {
          asking = false;
          // The wall went away while the browser was still answering.
          if (stopped) letGo(held);
          else lock = held;
        },
        () => {
          // Refused (low battery, a browser setting, a page not in front).
          // The next time the page becomes visible asks again.
          asking = false;
        },
      );
    };

    ask();
    document.addEventListener('visibilitychange', ask);
    return () => {
      stopped = true;
      document.removeEventListener('visibilitychange', ask);
      if (lock) letGo(lock);
      lock = null;
    };
  }, [enabled]);
}
