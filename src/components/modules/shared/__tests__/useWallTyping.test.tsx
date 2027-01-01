// @vitest-environment jsdom

import { describe, expect, it } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useWallTyping, type WallTypingOptions } from '../useWallTyping';

function typing(options?: WallTypingOptions) {
  const hook = renderHook(() => useWallTyping(options));
  const type = (keys: string) => {
    for (const key of [...keys]) act(() => hook.result.current.onKey(key));
  };
  return { hook, type, now: () => hook.result.current };
}

describe('useWallTyping for a password (exact)', () => {
  it('keeps every space as typed: before the first letter, doubled, and at the end', () => {
    const { type, now } = typing({ exact: true, maxLength: 63 });
    type(' my  pass ');
    expect(now().text).toBe(' my  pass ');
  });

  it('tidies spaces for words, as it always did', () => {
    const { type, now } = typing({ maxLength: 63 });
    type(' my  pass ');
    expect(now().text).toBe('my pass ');
  });

  it('keeps two keys typed in one go, each building on the last', () => {
    const { hook, now } = typing({ exact: true, maxLength: 63 });
    act(() => {
      hook.result.current.onKey(' ');
      hook.result.current.onKey(' ');
      hook.result.current.onKey('x');
    });
    expect(now().text).toBe('  x');
  });

  it('stops at the cap, spaces counted, and says how many are left near it', () => {
    const { type, now } = typing({ exact: true, maxLength: 12 });
    type('abc def  ');
    expect(now().left).toBe(3);
    type('12345');
    expect(now().text).toBe('abc def  123');
    expect(now().left).toBe(0);
  });

  it('never lights Shift by itself, at the start or after a full stop', () => {
    const { type, now } = typing({ exact: true, maxLength: 63 });
    expect(now().shift).toBe(false);
    type('end. ');
    expect(now().shift).toBe(false);
  });

  it('lights Shift for one key when it is tapped, then lets go', () => {
    const { type, now } = typing({ exact: true, maxLength: 63 });
    act(() => now().onShift());
    expect(now().shift).toBe(true);
    type('A');
    expect(now().shift).toBe(false);
  });

  it('deletes one character at a time, a space like any other', () => {
    const { type, now } = typing({ exact: true, maxLength: 63 });
    type('a  ');
    act(() => now().onDelete());
    expect(now().text).toBe('a ');
  });
});
