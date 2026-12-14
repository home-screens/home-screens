// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { spendHeldKey } from '../spent-keys';

/** A key event as the browser sends it, at whatever has focus. */
function key(type: 'keydown' | 'keyup', init: KeyboardEventInit) {
  const event = new KeyboardEvent(type, { bubbles: true, cancelable: true, ...init });
  (document.activeElement ?? document.body).dispatchEvent(event);
  return event;
}

const heard = vi.fn();
window.addEventListener('keydown', heard);
window.addEventListener('keyup', heard);

afterEach(() => {
  // Let go of anything a test left spent.
  key('keyup', { key: 'Enter' });
  key('keyup', { key: ' ' });
  heard.mockClear();
});

describe('spendHeldKey', () => {
  it('holds back the repeats and the release of a key that has done its job', () => {
    spendHeldKey({ key: 'Enter' });
    const repeat = key('keydown', { key: 'Enter', repeat: true });
    expect(repeat.defaultPrevented).toBe(true);
    const up = key('keyup', { key: 'Enter' });
    expect(up.defaultPrevented).toBe(true);
    // Nothing on the page heard either: not the button, not the sleep manager.
    expect(heard).not.toHaveBeenCalled();
  });

  it('lets the next press of the same key through once it has come up', () => {
    spendHeldKey({ key: ' ' });
    key('keyup', { key: ' ' });
    const next = key('keydown', { key: ' ' });
    expect(next.defaultPrevented).toBe(false);
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it('takes a fresh press (not a repeat) as a new one, so a release it never heard leaves no key dead', () => {
    spendHeldKey({ key: 'Enter' });
    const fresh = key('keydown', { key: 'Enter' });
    expect(fresh.defaultPrevented).toBe(false);
    expect(key('keydown', { key: 'Enter', repeat: true }).defaultPrevented).toBe(false);
  });

  it('forgets every spent key when the window loses focus', () => {
    spendHeldKey({ key: 'Enter' });
    window.dispatchEvent(new Event('blur'));
    expect(key('keydown', { key: 'Enter', repeat: true }).defaultPrevented).toBe(false);
  });

  it('leaves other keys alone, and tells keys apart by where they are on the keyboard', () => {
    spendHeldKey({ key: 'Enter', code: 'NumpadEnter' });
    expect(key('keydown', { key: 'a', code: 'KeyA', repeat: true }).defaultPrevented).toBe(false);
    expect(key('keydown', { key: 'Enter', code: 'Enter', repeat: true }).defaultPrevented).toBe(false);
    expect(key('keydown', { key: 'Enter', code: 'NumpadEnter', repeat: true }).defaultPrevented).toBe(true);
    key('keyup', { key: 'Enter', code: 'NumpadEnter' });
  });
});
