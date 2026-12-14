// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderHook } from '@testing-library/react';
import { makeTestSettings } from '@/test-utils';
import type { TransitionEffect } from '@/types/config';

/**
 * The modules shown on every screen are captured apart from the page only
 * while a screen change that slides, zooms, turns or blurs the screen runs
 * (`data-pinned-apart` on <html>, and the rule in globals.css that names the
 * pinned layer then). Named all the time, the layer was a backdrop root, and
 * a pinned card's frosted glass blurred nothing: the screen under it read
 * sharp on the wall while the editor's copy blurred it. A fade leaves the
 * layer in the page's own capture, where its glass keeps working.
 */

interface FakeTransition {
  finish: () => void;
  skip: () => void;
}

const started: FakeTransition[] = [];

function installViewTransitions() {
  Object.defineProperty(document, 'startViewTransition', {
    configurable: true,
    value: (update: () => void) => {
      let finish!: () => void;
      let skip!: () => void;
      const finished = new Promise<void>((resolve, reject) => { finish = resolve; skip = () => reject(new DOMException('Skipped', 'AbortError')); });
      // The browser captures the old screen first, then runs the update.
      queueMicrotask(update);
      started.push({ finish, skip });
      return { ready: Promise.resolve(), finished, updateCallbackDone: Promise.resolve() };
    },
  });
  document.documentElement.animate = vi.fn() as unknown as typeof document.documentElement.animate;
}

async function load() {
  vi.resetModules();
  return (await import('../useScreenTransition')).useScreenTransition;
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const marked = () => document.documentElement.hasAttribute('data-pinned-apart');
const hook = async (effect: TransitionEffect) => {
  const useScreenTransition = await load();
  return renderHook(() => useScreenTransition(makeTestSettings({ transitionEffect: effect }))).result;
};

describe('useScreenTransition and the layer of modules shown on every screen', () => {
  beforeEach(() => {
    started.length = 0;
    installViewTransitions();
  });
  afterEach(() => {
    delete (document as { startViewTransition?: unknown }).startViewTransition;
    document.documentElement.removeAttribute('data-pinned-apart');
  });

  it.each<TransitionEffect>(['slide', 'slide-up', 'zoom', 'flip', 'blur'])(
    'holds the layer apart from before the old screen is captured until a %s is over',
    async (effect) => {
      const result = await hook(effect);
      const update = vi.fn(() => { expect(marked()).toBe(true); });
      result.current(update);
      expect(marked()).toBe(true);
      await settle();
      expect(update).toHaveBeenCalledTimes(1);
      expect(marked()).toBe(true);
      started[0].finish();
      await settle();
      expect(marked()).toBe(false);
    },
  );

  it.each<TransitionEffect>(['fade', 'crossfade'])('leaves the layer in the page\'s own capture for a %s', async (effect) => {
    const result = await hook(effect);
    const update = vi.fn();
    result.current(update);
    expect(started).toHaveLength(1);
    expect(marked()).toBe(false);
    await settle();
    expect(update).toHaveBeenCalledTimes(1);
    expect(marked()).toBe(false);
    started[0].finish();
  });

  it('keeps the mark while a change started over a running one is still going', async () => {
    const result = await hook('slide');
    result.current(() => {});
    result.current(() => {});
    // The browser skips the first change when the second starts.
    started[0].skip();
    await settle();
    expect(marked()).toBe(true);
    started[1].finish();
    await settle();
    expect(marked()).toBe(false);
  });

  it('never marks the page for an instant change', async () => {
    const result = await hook('none');
    const update = vi.fn();
    result.current(update);
    expect(update).toHaveBeenCalledTimes(1);
    expect(marked()).toBe(false);
    expect(started).toHaveLength(0);
  });

  it('names the pinned layer in globals.css only while the page is marked', () => {
    const css = readFileSync(join(process.cwd(), 'src/app/globals.css'), 'utf8');
    expect(css).toMatch(/html\[data-pinned-apart\] \[data-pinned-layer\] \{\s*view-transition-name: pinned-modules;\s*\}/);
    // Nowhere else: a name the layer keeps at rest would make it a backdrop root again.
    const named = css.split('\n').filter((line) => /view-transition-name:\s*pinned-modules/.test(line));
    expect(named).toHaveLength(1);
  });

  it('shows only the live picture of the layer, so a ticking clock never shows two seconds', () => {
    const css = readFileSync(join(process.cwd(), 'src/app/globals.css'), 'utf8');
    expect(css).toMatch(/::view-transition-old\(pinned-modules\) \{\s*animation: none;\s*opacity: 0;\s*\}/);
    expect(css).toMatch(/::view-transition-new\(pinned-modules\),\s*::view-transition-group\(pinned-modules\) \{\s*animation: none;\s*\}/);
  });
});
