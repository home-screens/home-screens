// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';

vi.mock('@/i18n', () => ({ useTranslate: () => (key: string) => key }));

import BottomTabBar from '../BottomTabBar';

/** What the browser would say after laying the row of tabs out. */
let height = 64;
let looked: () => void = () => {};

beforeEach(() => {
  height = 64;
  vi.stubGlobal('ResizeObserver', class {
    constructor(look: () => void) { looked = look; }
    observe() { looked(); }
    disconnect() {}
  });
  for (const name of ['offsetHeight', 'clientHeight'] as const) vi.spyOn(HTMLElement.prototype, name, 'get').mockImplementation(() => height);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const show = () => render(<div className="remote-shell"><BottomTabBar activeTab="lists" onChange={() => {}} /></div>);
const room = (container: HTMLElement) => container.querySelector<HTMLElement>('.remote-shell')!.style.getPropertyValue('--remote-tabs-bottom');
const becomes = (px: number) => act(() => { height = px; looked(); });

describe('BottomTabBar', () => {
  it('leaves the usual room above itself to the stylesheet', () => {
    expect(room(show().container)).toBe('');
  });

  it('asks for more room when large text makes it taller, and gives it back', () => {
    const { container } = show();
    becomes(75);
    expect(room(container)).toBe('75px');
    becomes(64);
    expect(room(container)).toBe('');
  });

  it('asks for none beside the side list, where it is hidden', () => {
    const { container } = show();
    becomes(75);
    becomes(0);
    expect(room(container)).toBe('');
  });
});
