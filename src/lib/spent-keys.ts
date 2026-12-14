/**
 * A key still held down after what it pressed has acted is spent: its
 * repeats and its release do nothing more, wherever focus has gone since.
 *
 * On a wall worked from a keyboard or a remote, a held key outlives what it
 * pressed in two places. A hold button acts while Enter or Space is still
 * down (the full-screen timer's Stop, Display Control's Sleep), and a sheet
 * or takeover over the wall hands focus back to the button that opened it as
 * it closes (`wallLayers`). The browser presses a focused button on each
 * repeat of a held Enter and on the release of a held Space, so without this
 * the Timers sheet opens again under the hand that just stopped the timer,
 * and the repeats of the Enter that put the wall to sleep wake it again.
 *
 * Spent keys are held back in the capture phase on the window, before the
 * page or the sleep manager hears them. A fresh press of the same key (not
 * a repeat) is a new press and goes through, so a release the page never saw
 * (the window lost focus) cannot leave a key dead.
 */

/** What is read from a keyboard event. A `KeyboardEvent` or React's fits. */
export interface KeyPressLike {
  key: string;
  code?: string;
}

/** The physical key where the browser says which it was, else what it types. */
function keyId(e: KeyPressLike): string {
  return e.code || e.key;
}

const spent = new Set<string>();

function holdBack(e: KeyboardEvent): void {
  e.preventDefault();
  e.stopPropagation();
}

function onKeyDown(e: KeyboardEvent): void {
  const id = keyId(e);
  if (!spent.has(id)) return;
  if (e.repeat) {
    holdBack(e);
    return;
  }
  release(id);
}

function onKeyUp(e: KeyboardEvent): void {
  const id = keyId(e);
  if (!spent.has(id)) return;
  holdBack(e);
  release(id);
}

/** The window lost focus, so any key let go meanwhile was never heard. */
function onBlur(): void {
  spent.clear();
  listen(false);
}

function listen(on: boolean): void {
  if (on) {
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    window.addEventListener('blur', onBlur);
  } else {
    window.removeEventListener('keydown', onKeyDown, true);
    window.removeEventListener('keyup', onKeyUp, true);
    window.removeEventListener('blur', onBlur);
  }
}

function release(id: string): void {
  spent.delete(id);
  if (spent.size === 0) listen(false);
}

/** The key behind `press` has done its job: hold back its repeats and its release. */
export function spendHeldKey(press: KeyPressLike): void {
  if (typeof window === 'undefined') return;
  const id = keyId(press);
  if (spent.has(id)) return;
  if (spent.size === 0) listen(true);
  spent.add(id);
}
