// @vitest-environment jsdom

/**
 * Where a countdown's picture goes: the page background (today's behaviour)
 * or behind the card. The page side is read through a probe inside the same
 * PageBackgroundProvider, the card side through DayArtLayer's own markers.
 */

import { describe, it, expect, afterEach, vi, beforeEach } from 'vitest';
import { render, cleanup, act } from '@testing-library/react';
import { I18nProvider } from '@/i18n/provider';
import { PageBackgroundProvider, usePageBackground } from '@/contexts/PageBackgroundContext';
import { __resetAuthImageCacheForTests } from '@/components/display/useAuthImage';
import enUSModules from '@/translations/en-US/modules.json';
import { DEFAULT_MODULE_STYLE, type CountdownConfig, type CountdownEvent, type ModuleStyle } from '@/types/config';
import CountdownModule from '../CountdownModule';

// The module reads the current instant through useRealClock. Pin it so the
// distances below are exact.
const clock = vi.hoisted(() => ({ now: new Date('2026-06-10T12:00:00Z') }));
vi.mock('@/hooks/useTZClock', () => ({
  useRealClock: () => clock.now,
}));

const displayFetch = vi.hoisted(() => vi.fn());
vi.mock('@/lib/display-fetch', () => ({ displayFetch, DISPLAY_FETCH_LONG_TIMEOUT_MS: 60_000 }));

const ART = '/starter-day-art/birthday.svg';
const at = (days: number, hours = 0) => new Date(clock.now.getTime() + (days * 24 + hours) * 3_600_000).toISOString();

function Probe() {
  const { overrideBackground } = usePageBackground();
  return <output data-testid="page-bg">{overrideBackground ?? 'none'}</output>;
}

function renderModule(
  events: CountdownEvent[],
  overrides: Partial<CountdownConfig> = {},
  { onEveryScreen, style }: { onEveryScreen?: boolean; style?: Partial<ModuleStyle> } = {},
) {
  const config = { events, showPastEvents: false, scale: 1, view: 'next', format: 'flip', precision: 'auto', ...overrides } as CountdownConfig;
  return render(
    <I18nProvider locale="en-US" blob={{ modules: enUSModules }}>
      <PageBackgroundProvider>
        <Probe />
        <CountdownModule config={config} style={{ ...DEFAULT_MODULE_STYLE, ...style }} timezone="UTC" onEveryScreen={onEveryScreen} />
      </PageBackgroundProvider>
    </I18nProvider>,
  );
}

/** jsdom has no layout engine; the card's size hook only needs the observer to exist. */
class NoopResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

beforeEach(() => {
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = NoopResizeObserver;
  __resetAuthImageCacheForTests();
  displayFetch.mockReset();
  // jsdom has no object URLs; the hook only needs a stable string back.
  URL.createObjectURL = vi.fn(() => 'blob:art');
  URL.revokeObjectURL = vi.fn();
});
afterEach(cleanup);

describe('the words under a centred name', () => {
  it.each(['words', 'wordsTitle', 'units', 'unitsShort'] as const)('centres every line of %s when it wraps', (format) => {
    const { container } = renderModule([{ id: 'a', name: 'Holiday', date: at(189, 21) }], { format, view: 'all' });
    const time = [...container.querySelectorAll<HTMLElement>('*')].filter((el) => !el.children.length && /189/.test(el.textContent ?? ''))[0];
    expect(time.closest('.text-center')).not.toBeNull();
  });
});

describe('CountdownModule picture placement', () => {
  it('with no new fields the picture fills the page and nothing is painted in the card', async () => {
    const { container, getByTestId } = renderModule([{ id: 'e1', name: 'Trip', date: at(3), backgroundImage: ART }]);
    await act(async () => {});
    expect(getByTestId('page-bg').textContent).toBe(ART);
    expect(container.querySelector('[data-day-art]')).toBeNull();
  });

  it('with the switch off the picture stays behind the card and the page keeps its own background', async () => {
    const { container, getByTestId } = renderModule([{ id: 'e1', name: 'Trip', date: at(3), backgroundImage: ART, backgroundFullscreen: false }]);
    await act(async () => {});
    expect(getByTestId('page-bg').textContent).toBe('none');
    const art = container.querySelector('[data-module-card] [data-day-art]') as HTMLElement | null;
    expect(art).not.toBeNull();
    const img = art!.querySelector('[data-day-art-image]') as HTMLElement;
    expect(img.style.backgroundImage).toBe(`url("${ART}")`);
  });

  it('a window far from the event keeps the picture behind the card until the Days card reads N', async () => {
    const far = renderModule([{ id: 'e1', name: 'Trip', date: at(15), backgroundImage: ART, backgroundFullscreenFromDays: 14 }]);
    await act(async () => {});
    expect(far.getByTestId('page-bg').textContent).toBe('none');
    expect(far.container.querySelector('[data-day-art]')).not.toBeNull();
    far.unmount();

    const near = renderModule([{ id: 'e1', name: 'Trip', date: at(14, 23), backgroundImage: ART, backgroundFullscreenFromDays: 14 }]);
    await act(async () => {});
    expect(near.getByTestId('page-bg').textContent).toBe(ART);
    expect(near.container.querySelector('[data-day-art]')).toBeNull();
  });

  it('only the next event decides: a later event with a picture changes nothing', async () => {
    const { container, getByTestId } = renderModule([
      { id: 'e1', name: 'First', date: at(3) },
      { id: 'e2', name: 'Later', date: at(9), backgroundImage: ART },
    ]);
    await act(async () => {});
    expect(getByTestId('page-bg').textContent).toBe('none');
    expect(container.querySelector('[data-day-art]')).toBeNull();
  });

  it('the next event takes over once the first has passed', async () => {
    // Past events are hidden by default, so the second event is the next one.
    const { container, getByTestId } = renderModule([
      { id: 'e1', name: 'Gone', date: at(-3) },
      { id: 'e2', name: 'Next', date: at(5), backgroundImage: ART },
    ]);
    await act(async () => {});
    expect(getByTestId('page-bg').textContent).toBe(ART);
    expect(container.querySelector('[data-day-art]')).toBeNull();
  });

  it('listing every event, the picture sits behind the next event and no other, not behind the whole card', async () => {
    const { container, getByTestId } = renderModule([
      { id: 'e2', name: 'Later', date: at(9) },
      { id: 'e1', name: 'Birthday', date: at(3), backgroundImage: ART, backgroundFullscreen: false },
      { id: 'e3', name: 'Last', date: at(30), backgroundImage: ART, backgroundFullscreen: false },
    ], { view: 'all' });
    await act(async () => {});
    expect(getByTestId('page-bg').textContent).toBe('none');
    const layers = [...container.querySelectorAll('[data-day-art]')];
    expect(layers).toHaveLength(1);
    const row = layers[0].parentElement as HTMLElement;
    expect(row.hasAttribute('data-countdown-event')).toBe(true);
    expect(row.textContent).toContain('Birthday');
    // The row is the layer's positioned anchor and stacking context.
    expect(row.className).toContain('relative');
    expect(row.className).toContain('isolate');
    // The card itself is left as a card with no underlay.
    expect((container.querySelector('[data-module-card]') as HTMLElement).className).not.toContain('isolate');
    const rows = [...container.querySelectorAll('[data-countdown-event]')];
    expect(rows).toHaveLength(3);
    expect(rows[1].className).not.toContain('isolate');
  });

  it('listing every event, a picture that fills the screen paints nothing in the list', async () => {
    const { container, getByTestId } = renderModule([
      { id: 'e1', name: 'Birthday', date: at(3), backgroundImage: ART },
      { id: 'e2', name: 'Later', date: at(9) },
    ], { view: 'all' });
    await act(async () => {});
    expect(getByTestId('page-bg').textContent).toBe(ART);
    expect(container.querySelector('[data-day-art]')).toBeNull();
  });

  it('on every screen a picture that would fill the screen sits behind the card, in either view', async () => {
    const next = renderModule([{ id: 'e1', name: 'Trip', date: at(3), backgroundImage: ART }], {}, { onEveryScreen: true });
    await act(async () => {});
    expect(next.getByTestId('page-bg').textContent).toBe('none');
    expect(next.container.querySelector('[data-module-card] > [data-day-art]')).not.toBeNull();
    next.unmount();

    const all = renderModule([
      { id: 'e1', name: 'Trip', date: at(3), backgroundImage: ART, backgroundFullscreenFromDays: 14 },
      { id: 'e2', name: 'Later', date: at(9) },
    ], { view: 'all' }, { onEveryScreen: true });
    await act(async () => {});
    expect(all.getByTestId('page-bg').textContent).toBe('none');
    const layer = all.container.querySelector('[data-day-art]') as HTMLElement;
    expect((layer.parentElement as HTMLElement).textContent).toContain('Trip');
  });

  it('the picture behind the card meets the inside of its border, rounded less by the border width', async () => {
    const thick = renderModule(
      [{ id: 'e1', name: 'Trip', date: at(3), backgroundImage: ART, backgroundFullscreen: false }],
      {},
      { style: { borderRadius: 80, borderWidth: 20 } },
    );
    await act(async () => {});
    expect((thick.container.querySelector('[data-day-art]') as HTMLElement).style.borderRadius).toBe('60px');
    thick.unmount();

    const thin = renderModule(
      [{ id: 'e1', name: 'Trip', date: at(3), backgroundImage: ART, backgroundFullscreen: false }],
      {},
      { style: { borderRadius: 4, borderWidth: 12 } },
    );
    await act(async () => {});
    expect((thin.container.querySelector('[data-day-art]') as HTMLElement).style.borderRadius).toBe('0px');
  });

  it('a picture the wall cannot fetch paints nothing in the card', async () => {
    displayFetch.mockResolvedValue({ ok: false });
    const { container } = renderModule([
      { id: 'e1', name: 'Trip', date: at(3), backgroundImage: '/api/backgrounds/serve?file=x.png', backgroundFullscreen: false },
    ]);
    await act(async () => {});
    expect(container.querySelector('[data-day-art]')).toBeNull();
  });

  it('no events shows the empty state and registers nothing', async () => {
    const { getByTestId, container } = renderModule([]);
    await act(async () => {});
    expect(getByTestId('page-bg').textContent).toBe('none');
    expect(container.querySelector('[data-day-art]')).toBeNull();
  });
});
