// @vitest-environment jsdom

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, act, fireEvent } from '@testing-library/react';
import type { ReactNode } from 'react';
import { DEFAULT_MODULE_STYLE, type FullscreenPhotoConfig, type MediaListItem, type ModuleStyle } from '@/types/config';
import { I18nProvider } from '@/i18n/provider';
import enUSModules from '@/translations/en-US/modules.json';
import enUSCore from '@/translations/en-US/core.json';

let mockData: MediaListItem[] | null = null;
vi.mock('@/hooks/useFetchData', () => ({
  useFetchData: () => [mockData, null],
}));

vi.mock('@/components/display/useAuthImage', () => ({
  useAuthImage: (src?: string) => src,
  useAuthImageState: (src?: string) => ({ url: src, status: src ? 'ready' : 'idle' }),
}));

import FullscreenPhotoModule from '../fullscreen-photo/FullscreenPhotoModule';
import { CollageArrangingContext, type CollageArranging } from '../fullscreen-photo/collage-arranging';

const style: ModuleStyle = { ...DEFAULT_MODULE_STYLE };
const pictures: MediaListItem[] = Array.from({ length: 30 }, (_, i) => ({ type: 'image', url: `/api/backgrounds/serve?file=p${i}.jpg` }));

function Wrapper({ children }: { children: ReactNode }) {
  return <I18nProvider locale="en-US" blob={{ modules: enUSModules, core: enUSCore }}>{children}</I18nProvider>;
}

function collage(overrides: Partial<FullscreenPhotoConfig>) {
  const config: FullscreenPhotoConfig = {
    photoSource: { kind: 'library', folder: '' }, intervalMs: 10_000, transition: 'fade', objectFit: 'cover',
    shuffle: false, showClock: false, kenBurns: false, collage: true, ...overrides,
  };
  const view = (id: string) => <FullscreenPhotoModule config={config} style={style} screenId="s1" moduleId={id} boxSize={{ w: 1920, h: 1080 }} />;
  return { view, ...render(view('m'), { wrapper: Wrapper }) };
}

const prints = (container: HTMLElement) => container.querySelectorAll('[data-testid="collage-print"]');

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-26T18:30:47Z'));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  mockData = null;
});

describe('photo collage', () => {
  it('puts a one-at-a-time collage up once when its list arrives after it is drawn', () => {
    // A step is a tenth of the minute here, so 47 seconds in is step 7 of
    // this round by the right count and nowhere near it by the minute.
    mockData = null;
    const { container, rerender, view } = collage({ collageChange: 'one', collageCount: 10, collageEveryMs: 60_000 });
    expect(prints(container)).toHaveLength(0);
    mockData = pictures;
    act(() => rerender(view('m')));
    act(() => { vi.advanceTimersByTime(0); });
    // Ten prints, with none on their way out: nothing was dealt and then replaced.
    expect(prints(container)).toHaveLength(10);
  });

  it('puts a whole collage up in one go, with no print waiting its turn', () => {
    mockData = pictures;
    const { container } = collage({ collageCount: 12 });
    act(() => { vi.advanceTimersByTime(0); });
    const up = prints(container);
    expect(up).toHaveLength(12);
    for (const print of up) expect(print.querySelector('img')?.getAttribute('src')).toBeTruthy();
  });
});

describe('photo collage arranged by hand', () => {
  const spots = [
    { x: 0.25, y: 0.25, size: 0.3, tilt: 0, z: 1 },
    { x: 0.75, y: 0.25, size: 0.3, tilt: 10, z: 2 },
    { x: 0.25, y: 0.75, size: 0.3, tilt: 0, z: 3 },
    { x: 0.75, y: 0.75, size: 0.3, tilt: 0, z: 4 },
  ];
  const config = { collageLayout: 'arranged' as const, collageCount: 4, collageSpots: spots };

  function arranging(overrides: Partial<CollageArranging> = {}): CollageArranging {
    return { picked: null, scale: 0.5, spotLabel: (slot) => `Picture ${slot + 1}`, pick: vi.fn(), change: vi.fn(), ...overrides };
  }

  function renderArranging(value: CollageArranging | null) {
    mockData = pictures;
    const view = collage(config);
    act(() => view.rerender(<CollageArrangingContext.Provider value={value}>{view.view('m')}</CollageArrangingContext.Provider>));
    act(() => { vi.advanceTimersByTime(0); });
    for (const img of view.container.querySelectorAll('img')) fireEvent.load(img);
    act(() => { vi.advanceTimersByTime(50); });
    return view;
  }

  it('puts each print on its place and gives a wall nothing to drag', () => {
    const { container } = renderArranging(null);
    expect(container.querySelector('[data-testid="photo-collage"]')?.getAttribute('data-collage-layout')).toBe('arranged');
    expect(prints(container)).toHaveLength(4);
    expect(container.querySelectorAll('[data-testid="collage-arrange-box"]')).toHaveLength(0);
    expect(container.querySelector('[data-testid="collage-arrange-board"]')).toBeNull();
    const turned = [...prints(container)].filter((print) => (print as HTMLElement).style.transform === 'rotate(10deg)');
    expect(turned).toHaveLength(1);
  });

  it('gives every print a box to drag while it is being arranged, with handles on the chosen one only', () => {
    const { container } = renderArranging(arranging({ picked: 1 }));
    const boxes = container.querySelectorAll('[data-testid="collage-arrange-box"]');
    expect(boxes).toHaveLength(4);
    expect([...boxes].map((box) => box.getAttribute('aria-label')).sort()).toEqual(['Picture 1', 'Picture 2', 'Picture 3', 'Picture 4']);
    expect(container.querySelectorAll('[data-collage-grip]')).toHaveLength(2);
    expect(container.querySelector('[data-picked="true"]')?.getAttribute('data-collage-slot')).toBe('1');
  });

  it('moves a picture by a drag, measured against the collage, and never lets the press through to the module', () => {
    const value = arranging();
    const onModulePress = vi.fn();
    mockData = pictures;
    const view = collage(config);
    act(() => view.rerender(
      <div onPointerDown={onModulePress}>
        <CollageArrangingContext.Provider value={value}>{view.view('m')}</CollageArrangingContext.Provider>
      </div>,
    ));
    act(() => { vi.advanceTimersByTime(0); });
    for (const img of view.container.querySelectorAll('img')) fireEvent.load(img);
    act(() => { vi.advanceTimersByTime(50); });
    const root = view.container.querySelector<HTMLElement>('[data-testid="photo-collage"]')!;
    root.getBoundingClientRect = () => ({ left: 100, top: 50, width: 400, height: 200, right: 500, bottom: 250, x: 100, y: 50, toJSON: () => ({}) });
    const box = view.container.querySelector<HTMLElement>('[data-collage-slot="0"]')!;
    // Its middle is at a quarter of the collage: (200, 100) on the page.
    fireEvent.pointerDown(box, { button: 0, clientX: 210, clientY: 105, pointerId: 1 });
    expect(value.pick).toHaveBeenCalledWith(0);
    expect(onModulePress).not.toHaveBeenCalled();
    fireEvent.pointerMove(window, { clientX: 310, clientY: 155, pointerId: 1 });
    const [slot, change] = vi.mocked(value.change).mock.calls.at(-1)!;
    expect(slot).toBe(0);
    expect(change.x).toBeCloseTo(0.5, 5);
    expect(change.y).toBeCloseTo(0.5, 5);
    fireEvent.pointerUp(window, { pointerId: 1 });
    vi.mocked(value.change).mockClear();
    fireEvent.pointerMove(window, { clientX: 400, clientY: 200, pointerId: 1 });
    expect(value.change).not.toHaveBeenCalled();
  });

  it('nudges the chosen picture with the arrow keys and claims the key', () => {
    const value = arranging({ picked: 2 });
    const { container } = renderArranging(value);
    const box = container.querySelector<HTMLElement>('[data-collage-slot="2"]')!;
    const notPrevented = fireEvent.keyDown(box, { key: 'ArrowRight' });
    expect(notPrevented).toBe(false);
    expect(vi.mocked(value.change).mock.calls.at(-1)).toEqual([2, { x: 0.26 }]);
  });
});
