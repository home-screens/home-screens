// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

vi.mock('@/i18n', () => ({ useTranslate: () => (key: string) => key }));

const glance = vi.hoisted(() => ({ value: null as null | { dinner: { name: string | null } | null; notes: number | null; timer: string | null; rewardsWaiting: number } }));
vi.mock('../../hooks/useMoreGlance', () => ({ useMoreGlance: () => ({ glance: glance.value, again: () => {} }) }));

import BottomTabBar from '../BottomTabBar';

/** What the browser would say after laying the row of tabs out. */
let height = 64;
let looked: () => void = () => {};

beforeEach(() => {
  height = 64;
  glance.value = null;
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

const show = () => render(<div className="remote-shell"><BottomTabBar activeTab="lists" onChange={() => {}} onSettings={() => {}} /></div>);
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

  it('shows five tabs and More, and opens the rest and Settings from More', () => {
    const picked: string[] = [];
    render(<div className="remote-shell"><BottomTabBar activeTab="today" onChange={(tab) => picked.push(tab)} onSettings={() => picked.push('settings')} /></div>);
    expect(screen.getAllByRole('button').map((button) => button.getAttribute('aria-label'))).toEqual(['tabs.today', 'tabs.control', 'tabs.calendar', 'tabs.chores', 'tabs.lists', 'tabs.more']);
    fireEvent.click(screen.getByRole('button', { name: 'tabs.more' }));
    expect(screen.queryByTestId('more-control')).toBeNull();
    fireEvent.click(screen.getByTestId('more-meals'));
    expect(picked).toEqual(['meals']);
    expect(screen.queryByTestId('more-sheet')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'tabs.more' }));
    fireEvent.click(screen.getByTestId('more-settings'));
    expect(picked).toEqual(['meals', 'settings']);
    expect(screen.queryByTestId('more-sheet')).toBeNull();
  });

  it('lights More while one of its tabs is open', () => {
    render(<div className="remote-shell"><BottomTabBar activeTab="photos" onChange={() => {}} onSettings={() => {}} /></div>);
    expect(screen.getByRole('button', { name: 'tabs.more' }).className).toContain('text-hs-accent');
    expect(screen.getByRole('button', { name: 'tabs.lists' }).className).not.toContain('text-hs-accent');
  });

  it('puts a dot on More while a timer runs or somebody waits for a reward, and says what is going on in each tile', () => {
    glance.value = { dinner: { name: 'Tacos' }, notes: 3, timer: null, rewardsWaiting: 1 };
    render(<div className="remote-shell"><BottomTabBar activeTab="today" onChange={() => {}} onSettings={() => {}} /></div>);
    expect(screen.getByTestId('more-dot')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'tabs.more' }));
    expect(screen.getByTestId('more-meals').textContent).toContain('more.tonight');
    expect(screen.getByTestId('more-notes').textContent).toContain('more.onTheBoard');
    expect(screen.getByTestId('more-timers').textContent).toContain('more.noTimer');
  });

  it('has no dot on a quiet day', () => {
    glance.value = { dinner: null, notes: 0, timer: null, rewardsWaiting: 0 };
    render(<div className="remote-shell"><BottomTabBar activeTab="today" onChange={() => {}} onSettings={() => {}} /></div>);
    expect(screen.queryByTestId('more-dot')).toBeNull();
  });
});
