import { describe, it, expect } from 'vitest';
import { layoutLockOf } from '@/lib/layout-lock';

describe('layoutLockOf', () => {
  it('is null when neither the screen nor the module is locked', () => {
    expect(layoutLockOf({}, {})).toBeNull();
    expect(layoutLockOf({ layoutLocked: false }, { locked: false })).toBeNull();
    expect(layoutLockOf(undefined, undefined)).toBeNull();
  });

  it("names the module's own lock", () => {
    expect(layoutLockOf({}, { locked: true })).toBe('module');
  });

  it("names the screen's lock, which wins over the module's", () => {
    expect(layoutLockOf({ layoutLocked: true }, {})).toBe('screen');
    expect(layoutLockOf({ layoutLocked: true }, { locked: true })).toBe('screen');
  });

  it('answers for the screen alone, as adding a module asks', () => {
    expect(layoutLockOf({ layoutLocked: true })).toBe('screen');
    expect(layoutLockOf({})).toBeNull();
  });
});
