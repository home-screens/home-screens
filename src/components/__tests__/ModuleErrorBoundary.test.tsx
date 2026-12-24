// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import ModuleErrorBoundary from '../ModuleErrorBoundary';

/** A card that throws for some values of its setting, counting how often it is drawn. */
const drawn = vi.fn();
function Toy({ config }: { config: { mode: string } }) {
  drawn();
  if (config.mode !== 'ok') throw new Error(`${config.mode} boom`);
  return <p>toy ok</p>;
}
const card = (config: { mode: string }) => (
  <ModuleErrorBoundary moduleType="plugin:toy" fallbackText="Toy is not working." retryOn={[config]}>
    <Toy config={config} />
  </ModuleErrorBoundary>
);

beforeEach(() => {
  drawn.mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('a module that crashed', () => {
  it('comes back when the setting that broke it is put right', () => {
    const view = render(card({ mode: 'render' }));
    expect(view.container.textContent).toBe('Toy is not working.');
    view.rerender(card({ mode: 'ok' }));
    expect(view.container.textContent).toBe('toy ok');
  });

  it('comes back after a good setting, a bad one, another bad one and a good one', () => {
    const view = render(card({ mode: 'ok' }));
    for (const [mode, says] of [['render', 'Toy is not working.'], ['other', 'Toy is not working.'], ['ok', 'toy ok']]) {
      view.rerender(card({ mode }));
      expect(view.container.textContent).toBe(says);
    }
  });

  it('is not tried again by a config read with the same settings', () => {
    const view = render(card({ mode: 'render' }));
    const tries = drawn.mock.calls.length;
    for (let i = 0; i < 5; i++) view.rerender(card({ mode: 'render' }));
    expect(drawn).toHaveBeenCalledTimes(tries);
  });

  it('is tried once per change while it keeps crashing', () => {
    const view = render(card({ mode: 'render' }));
    const perTry = drawn.mock.calls.length;
    view.rerender(card({ mode: 'other' }));
    expect(drawn).toHaveBeenCalledTimes(perTry * 2);
  });
});
