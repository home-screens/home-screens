// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { sortForAttention, type HealthAnswer, type HealthComputer, type HealthReadings, type HealthSample } from '@/lib/system-health';
import { DEFAULT_MODULE_STYLE, type SystemHealthConfig } from '@/types/config';
import { I18nWrapper, installResizeObserverStub } from '../../__tests__/helpers/harness';
import { ModuleSurfaceProvider } from '../../module-surface';
import SystemHealthModule from '../SystemHealthModule';
import { atText } from '../parts';

const NOW = Date.UTC(2026, 11, 13, 18, 0);
const mock = vi.hoisted(() => ({ answer: null as unknown }));

vi.mock('@/hooks/useFetchData', () => ({ useFetchData: () => [mock.answer, null] }));
vi.mock('@/hooks/useEpochMinute', () => ({ useEpochMinute: () => NOW / 60_000 }));

const GB = 1024 ** 3;
const MIN = 60_000;

function readings(over: Partial<HealthReadings> = {}): HealthReadings {
  return {
    tempC: 55, busy: 12, memoryUsed: 1.4 * GB, memoryTotal: 4 * GB, storageFree: 41 * GB, storageTotal: 58 * GB,
    powerWeak: false, slowedForHeat: false, uptimeSeconds: 14 * 86_400, model: 'Raspberry Pi 5', ...over,
  };
}

function computer(id: string, over: Partial<HealthComputer> = {}, r: Partial<HealthReadings> = {}): HealthComputer {
  return {
    id, name: id[0].toUpperCase() + id.slice(1), isHub: false, freshness: 'live',
    reportedAt: new Date(NOW - 20_000).toISOString(), readings: readings(r), ...over,
  };
}

/** A computer that answered once, 12 minutes ago, and has been quiet since. */
function quiet(id: string, r: Partial<HealthReadings> = {}): HealthComputer {
  return computer(id, { freshness: 'stale', reportedAt: new Date(NOW - 12 * MIN).toISOString() }, r);
}

function history(points: number, endAgoMs = 0): HealthSample[] {
  return Array.from({ length: points }, (_, i) => ({ t: NOW - endAgoMs - (points - 1 - i) * 5 * MIN, tempC: 55, busy: 12, memory: 34 }));
}

function show(config: Partial<SystemHealthConfig>, answer: HealthAnswer, surface: 'display' | 'editor' = 'display') {
  mock.answer = answer;
  return render(
    <I18nWrapper>
      <ModuleSurfaceProvider value={surface}>
        <SystemHealthModule config={config} style={DEFAULT_MODULE_STYLE} units="metric" timezone="UTC" timeFormat="24h" />
      </ModuleSurfaceProvider>
    </I18nWrapper>,
  );
}

beforeEach(() => installResizeObserverStub());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** jsdom lays nothing out; the gauge draws its ring only once its area has a size. */
function giveEveryBoxASize(px = 320) {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(px);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(px);
}

describe('a computer that has gone quiet', () => {
  const LAST_HEARD = 'Last heard 12 minutes ago';

  it.each(['tiles', 'list', 'chart', 'thermometer', 'hours', 'gauge', 'face'] as const)('the %s view says when it was last heard from', (view) => {
    giveEveryBoxASize();
    show({ view }, { computer: quiet('basement'), history: history(60, 12 * MIN) });
    expect(screen.getByTestId('system-health').textContent).toContain(LAST_HEARD);
  });

  it.each(['compact', 'number'] as const)('the %s view, with room for a word only, says it is not answering', (view) => {
    show({ view }, { computer: quiet('basement') });
    expect(screen.getByTestId('system-health').textContent).toContain('Not answering');
    // Its band word gives way: a reading from 12 minutes ago is not "Normal" now.
    expect(screen.getByTestId('system-health').textContent).not.toContain('Normal');
  });

  it('puts the quiet line ahead of any other notice, so old advice does not read as news', () => {
    show({ view: 'list' }, { computer: quiet('garage', { tempC: 82.6, slowedForHeat: true }), history: history(60, 12 * MIN) });
    const text = screen.getByTestId('system-health').textContent;
    expect(text).toContain(LAST_HEARD);
    expect(text).not.toContain('Give it some air');
  });

  it('never promises a trend that fills in when nothing is coming', () => {
    giveEveryBoxASize();
    for (const view of ['gauge', 'chart'] as const) {
      show({ view, trend: '6h' }, { computer: quiet('basement'), history: history(1, 12 * MIN) });
      expect(screen.getByTestId('system-health').textContent).not.toContain('fills in');
      cleanup();
    }
  });

  it('still promises it for a computer that has just started answering', () => {
    show({ view: 'chart' }, { computer: computer('kitchen'), history: history(1) });
    expect(screen.getByTestId('system-health').textContent).toContain('The history fills in over the next few minutes');
  });

  it('is said in the same words on its row in Every display, however long ago that was', () => {
    show({ view: 'displays' }, { computer: computer('kitchen'), displays: [quiet('basement'), computer('kitchen')] });
    expect(screen.getByTestId('system-health-display-basement').textContent).toContain(LAST_HEARD);
  });
});

describe('a view the computer has no reading for', () => {
  const hub = computer('hub', { isHub: true, name: null }, { tempC: null, model: null, powerWeak: null, slowedForHeat: null });

  it.each(['thermometer', 'hours'] as const)('the %s view points to another view, not to a reading it has no choice of', (view) => {
    show({ view, computer: 'hub' }, { computer: hub, history: history(60) });
    const text = screen.getByTestId('system-health').textContent;
    expect(text).toContain('Pick another view in the editor.');
    expect(text).not.toContain('Pick another reading');
  });

  it('the gauge, which has a reading choice, points to it', () => {
    giveEveryBoxASize();
    show({ view: 'gauge', computer: 'hub' }, { computer: hub, history: [] });
    expect(screen.getByTestId('system-health').textContent).toContain('Pick another reading in the editor.');
  });

  it('a smart TV wall, which cannot share its own, points to Home Screens by the name the editor offers', () => {
    giveEveryBoxASize();
    show({ view: 'gauge' }, { computer: computer('playroom', { freshness: 'none', reportedAt: null, readings: null }) });
    expect(screen.getByTestId('system-health').textContent).toContain("This wall can't share its readings, but Home Screens can. Choose it in the editor.");
  });
});

describe('the Every display summary', () => {
  const hot = (id: string) => computer(id, {}, { tempC: 83, slowedForHeat: true });
  /** The displays in the order the hub answers with them. */
  const answer = (displays: HealthComputer[]): HealthAnswer => ({ computer: displays[0], displays: sortForAttention(displays) });

  it('names two of five that need a look and counts the rest, so it reads on any card', () => {
    show({ view: 'displays' }, answer([quiet('basement'), quiet('attic'), hot('garage'), hot('den'), hot('loft'), computer('kitchen')]));
    expect(screen.getByTestId('system-health-headline').textContent).toBe('5 need a look');
    const summary = screen.getByTestId('system-health-summary').textContent;
    expect(summary).toBe('Den: Too hot · Garage: Too hot · 3 more need a look · 1 is fine');
  });

  it('names a Pi that is too hot or under-powered now before displays that have gone quiet, in the summary and the rows', () => {
    const weak = computer('hallway', {}, { powerWeak: true });
    show({ view: 'displays' }, answer([quiet('attic'), quiet('basement'), hot('garage'), weak, computer('kitchen')]));
    expect(screen.getByTestId('system-health-summary').textContent)
      .toBe('Garage: Too hot · Hallway: Power too weak · 2 more need a look · 1 is fine');
    const rows = screen.getAllByTestId(/^system-health-display-/).map((row) => row.dataset.testid);
    expect(rows.slice(0, 2)).toEqual(['system-health-display-garage', 'system-health-display-hallway']);
  });

  it('names a third rather than saying "1 more"', () => {
    show({ view: 'displays' }, answer([quiet('basement'), quiet('attic'), hot('garage'), computer('kitchen')]));
    expect(screen.getByTestId('system-health-summary').textContent)
      .toBe('Garage: Too hot · Attic: Not answering · Basement: Not answering · 1 is fine');
  });
});

describe('"Only when something needs a look"', () => {
  const config = { view: 'gauge', onlyWhenAttention: true, trend: '6h' } as const;

  it('shows nothing on the wall while all is well', () => {
    const { container } = show(config, { computer: computer('kitchen'), history: history(60) });
    expect(container.textContent).toBe('');
  });

  it('says so in the editor on a line of its own under the view, not over the view\'s own bottom line', () => {
    show(config, { computer: computer('kitchen'), history: history(60) }, 'editor');
    const card = screen.getByTestId('system-health');
    const note = within(card).getByTestId('system-health-hidden-note');
    expect(note.textContent).toBe('Hidden on the wall while all is well');
    expect(note.style.position).not.toBe('absolute');
    // After the view in the card's column, never inside it.
    expect(note.previousElementSibling?.contains(screen.getByTestId('system-health-gauge'))).toBe(true);
  });
});

/**
 * Lays the card out by hand: jsdom lays nothing out, so each element is given
 * the size `sizeOf` says, and zero for the rest.
 */
function layOut(sizeOf: (el: HTMLElement) => { w: number; h: number } | undefined) {
  const dim = (key: 'w' | 'h') => function size(this: HTMLElement) { return sizeOf(this)?.[key] ?? 0; };
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(dim('w'));
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(dim('w'));
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(dim('h'));
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(dim('h'));
}

/** The words a notice shows, without the copy of its words measured out of sight. */
function noticeWords(el: Element): string {
  return el.querySelector('[data-testid$="-text"]')?.textContent ?? '';
}

/** Sizes the wrapper a view measures each notice by: four lines whole, one in its few words. */
function noticeBox(el: HTMLElement, w: number) {
  const notice = el.firstElementChild;
  if (notice?.getAttribute('role') !== 'status') return undefined;
  return { w, h: noticeWords(notice).length > 20 ? 91 : 39 };
}

describe('a card too small for everything', () => {
  const garage = computer('garage', {}, { tempC: 82.6, slowedForHeat: true });

  it('a 160 x 160 gauge with a notice draws the reading in words and the notice short, never one over the other', () => {
    layOut((el) => {
      if (el.dataset.testid === 'system-health-gauge') return { w: 124, h: 124 };
      if (el.textContent === 'Too hot') return { w: 40, h: 14 };
      return noticeBox(el, 124);
    });
    show({ view: 'gauge', trend: 'off' }, { computer: garage });
    const gauge = screen.getByTestId('system-health-gauge');
    expect(gauge.dataset.ring).toBe('hidden');
    expect(within(gauge).getByTestId('system-health-gauge-words').textContent).toContain('Too hot');
    expect(noticeWords(screen.getByTestId('system-health-notice'))).toBe('Slowing down');
  });

  it('a 120 x 120 gauge keeps the number and "Too hot" rather than the advice', () => {
    layOut((el) => (el.dataset.testid === 'system-health-gauge' ? { w: 86, h: 86 } : noticeBox(el, 86)));
    show({ view: 'gauge', trend: 'off' }, { computer: garage });
    const words = within(screen.getByTestId('system-health-gauge')).getByTestId('system-health-gauge-words');
    expect(within(words).getByTestId('system-health-value').textContent).toBe('83');
    expect(within(words).getByTestId('system-health-word').textContent).toBe('Too hot');
    // Both forms of the notice stay in the page to be measured, out of sight.
    expect(screen.queryByTestId('system-health-notice')).toBeNull();
  });

  it('a 120 x 120 gauge with a weak power supply says so where the word goes, rather than hiding it', () => {
    layOut((el) => (el.dataset.testid === 'system-health-gauge' ? { w: 86, h: 86 } : noticeBox(el, 86)));
    show({ view: 'gauge', trend: 'off', extras: ['power'] }, { computer: computer('hallway', {}, { tempC: 73.1, powerWeak: true }) });
    expect(screen.getByTestId('system-health-word').textContent).toBe('Power too weak');
    expect(screen.queryByTestId('system-health-notice')).toBeNull();
  });

  it('a thermometer too short for its drawing shows the reading in words, not an empty band', () => {
    // 160 x 160 inside the padding: under the header, room for the words and the short notice.
    layOut((el) => (el.dataset.testid === 'system-health-thermometer' ? { w: 126, h: 126 } : noticeBox(el, 126)));
    show({ view: 'thermometer' }, { computer: garage, history: history(60) });
    const card = screen.getByTestId('system-health-thermometer');
    expect(card.dataset.drawing).toBe('hidden');
    expect(within(card).getByTestId('system-health-thermometer-words').textContent).toContain('Too hot');
    expect(noticeWords(screen.getByTestId('system-health-notice'))).toBe('Slowing down');
    // The column measured out of sight carries no test ids of its own.
    expect(within(card).getAllByTestId('system-health-value')).toHaveLength(1);
  });

  it('a tile line too wide for its room is left out whole, never cut', () => {
    const lineIn = (el: HTMLElement) => el.querySelector(':scope > [aria-hidden="true"]')?.textContent;
    for (const [room, shown] of [[40, false], [70, true]] as const) {
      layOut((el) => {
        if (el.dataset.testid === 'system-health-tiles') return { w: 526, h: 222 };
        // "1.4 of 4 GB" is 60 px at its own size; 9 px is its least.
        if (el.getAttribute('aria-hidden') === 'true' && el.textContent === '1.4 of 4 GB') return { w: 60, h: 14 };
        if (lineIn(el) === '1.4 of 4 GB') return { w: room, h: 14 };
        return undefined;
      });
      show({ view: 'tiles' }, { computer: computer('kitchen') });
      const line = screen.queryByTestId('system-health-tile-line-memory');
      expect(line?.textContent ?? null).toBe(shown ? '1.4 of 4 GB' : null);
      cleanup();
    }
  });

  /** A no-readings message laid out in a chip whose content box is `h` high. */
  function chip(h: number, shortHeights: Record<string, number>) {
    layOut((el) => {
      if (el.dataset.testid === 'system-health-no-readings') return { w: 234, h };
      if (el.tagName === 'P' && el.textContent?.startsWith("This wall can't")) return { w: 234, h: 57 };
      if (el.tagName === 'P' && el.style.visibility === 'hidden') return { w: 234, h: shortHeights[el.style.fontSize] ?? 57 };
      return undefined;
    });
    show({ view: 'compact' }, { computer: computer('playroom', { freshness: 'none', reportedAt: null, readings: null }) });
    return Array.from(screen.getByTestId('system-health-no-readings').querySelectorAll('p')).filter((p) => !p.getAttribute('aria-hidden'));
  }

  it('a Compact chip on a wall that shares no readings says what to do, using half the card\'s padding', () => {
    // 300 x 66: 32 px inside the padding, 48 with half of it; two lines at their own size take 38.
    const shown = chip(32, { '0.85em': 38, '0.76em': 34, '0.68em': 30 });
    expect(shown.map((p) => p.textContent)).toEqual(['Choose Home Screens in the editor to see readings']);
    expect(shown[0].style.fontSize).toBe('0.85em');
  });

  it('a smaller chip says it in smaller type rather than cutting it', () => {
    // 200 x 50: 16 px inside, 32 with half the padding; only the smallest size takes two lines there.
    const shown = chip(16, { '0.85em': 57, '0.76em': 51, '0.68em': 30 });
    expect(shown.map((p) => p.textContent)).toEqual(['Choose Home Screens in the editor to see readings']);
    expect(shown[0].style.fontSize).toBe('0.68em');
  });

  it('a chip too small for the sentence says two words beside an icon', () => {
    // 300 x 40: 6 px inside, 22 with half the padding, one line.
    const shown = chip(6, { '0.85em': 38, '0.76em': 34, '0.68em': 30 });
    expect(shown.map((p) => p.textContent)).toEqual(['No readings']);
  });

  it('a card with room says it whole', () => {
    layOut((el) => (el.dataset.testid === 'system-health-no-readings' ? { w: 300, h: 300 } : el.tagName === 'P' ? { w: 245, h: 57 } : undefined));
    show({ view: 'tiles' }, { computer: computer('playroom', { freshness: 'none', reportedAt: null, readings: null }) });
    expect(screen.getByTestId('system-health-no-readings').textContent).toBe("This wall can't share its readings, but Home Screens can. Choose it in the editor.");
  });

  it('a card narrower than the longest of the few words shows the icon alone, and still says the words', () => {
    layOut((el) => {
      if (el.dataset.testid === 'system-health-no-readings') return { w: 20, h: 6 };
      if (el.style.width === 'min-content') return { w: 34, h: 10 };
      if (el.tagName === 'P') return { w: 20, h: 90 };
      return { w: 60, h: 12 };
    });
    show({ view: 'compact' }, { computer: computer('playroom', { freshness: 'none', reportedAt: null, readings: null }) });
    const icon = screen.getByTestId('system-health-message-icon');
    expect(icon.getAttribute('aria-label')).toBe('No readings');
    expect(icon.textContent).toBe('');
    expect(screen.queryByTestId('system-health-message-tiny')).toBeNull();
  });

  /** A gauge with no readings whose ring area is `side` square and whose sentence is `wordsH` high inside it. */
  function emptyGauge(side: number, wordsH: number) {
    layOut((el) => {
      if (el.style.marginTop === '0.3em') return { w: side, h: side };
      if (el.dataset.testid === 'system-health-message' && el.tagName === 'DIV') return { w: side, h: side };
      if (el.tagName === 'P') return { w: side, h: wordsH };
      return undefined;
    });
    show({ view: 'gauge' }, { computer: computer('playroom', { freshness: 'none', reportedAt: null, readings: null }) });
    return screen.getByTestId('system-health-gauge');
  }

  it('a gauge with room says why it is empty inside its ring', () => {
    const gauge = emptyGauge(240, 57);
    expect(gauge.getAttribute('aria-hidden')).toBeNull();
    expect(screen.getByTestId('system-health-message').textContent).toBe("This wall can't share its readings, but Home Screens can. Choose it in the editor.");
  });

  it('a gauge too small for the sentence gives the whole card to it, never a cut ring', () => {
    for (const [side, wordsH] of [[30, 57], [90, 80]]) {
      const gauge = emptyGauge(side, wordsH);
      expect(gauge.getAttribute('aria-hidden')).toBe('true');
      expect(gauge.style.visibility).toBe('hidden');
      // The plain message, with its own shorter forms, is what is shown.
      const shown = screen.getByTestId('system-health-message');
      expect(shown.tagName).toBe('DIV');
      expect(gauge.contains(shown)).toBe(false);
      cleanup();
    }
  });
});

describe('every view on a card too small for its notice', () => {
  const garage = computer('garage', {}, { tempC: 82.6, slowedForHeat: true });
  const hallway = computer('hallway', {}, { tempC: 73.1, powerWeak: true });

  /**
   * A notice in a card so narrow its words have 18 px beside the icon, where
   * its longest word needs 30 even at its least size: it cannot be shown
   * without breaking a word into pieces.
   */
  function narrowNotice(el: HTMLElement) {
    if (el.parentElement?.getAttribute('role') !== 'status') return noticeBox(el, 56);
    if (el.dataset.testid?.endsWith('-text')) return { w: 18, h: 120 };
    if (el.getAttribute('aria-hidden') === 'true') return { w: 38, h: 120 };
    return undefined;
  }

  it.each([
    ['list', 'system-health-list', { w: 56, h: 166 }, garage, 'Too hot'],
    ['list', 'system-health-list', { w: 66, h: 206 }, hallway, 'Power too weak'],
    ['tiles', 'system-health-tiles', { w: 126, h: 86 }, garage, 'Too hot'],
    ['tiles', 'system-health-tiles', { w: 126, h: 86 }, hallway, 'Power too weak'],
  ] as const)('the %s view names the trouble in the reading\'s word, never a notice in pieces', (view, root, size, pc, word) => {
    layOut((el) => (el.dataset.testid === root ? size : narrowNotice(el)));
    show({ view, extras: ['power'] }, { computer: pc });
    const words = screen.getByTestId(`${root}-words`);
    expect(within(words).getByTestId('system-health-word').textContent).toBe(word);
    expect(within(words).getByTestId('system-health-value')).toBeTruthy();
    expect(screen.queryByTestId('system-health-notice')).toBeNull();
    expect(screen.queryAllByTestId(/^system-health-(row|tile)-/)).toHaveLength(0);
  });

  it('a 160 x 90 List with no room for its rows keeps the number and its word over the advice', () => {
    layOut((el) => (el.dataset.testid === 'system-health-list' ? { w: 126, h: 56 } : noticeBox(el, 126)));
    show({ view: 'list', extras: ['power'] }, { computer: hallway });
    expect(screen.getByTestId('system-health-word').textContent).toBe('Power too weak');
    expect(screen.queryByTestId('system-health-notice')).toBeNull();
  });

  it('a 90 x 90 Gauge with a weak power supply gives up its title for the number and "Power too weak", never a short notice it has no room for', () => {
    // 56 x 56 inside the padding: under the header only the word fits (33.7 of 38 for the number over it), the whole card holds both.
    layOut((el) => {
      if (el.dataset.testid === 'system-health-gauge') return { w: 56, h: 56 };
      if (el.style.paddingTop === '0.2em' && el.textContent === 'Power too weak') return { w: 56, h: 22.3 };
      if (el.classList.contains('tabular-nums') && el.style.fontSize === '24.8px') return { w: 59, h: 25 };
      return noticeBox(el, 56);
    });
    show({ view: 'gauge', trend: 'off', extras: ['power'] }, { computer: hallway });
    const words = screen.getByTestId('system-health-words');
    expect(within(words).getByTestId('system-health-word').textContent).toBe('Power too weak');
    expect(within(words).getByTestId('system-health-value')).toBeTruthy();
    expect(screen.queryByTestId('system-health-notice')).toBeNull();
    expect(screen.getByText('Temperature').closest('[aria-hidden="true"]')).toBeTruthy();
  });

  it('a 90 x 90 Gauge for a computer gone quiet says "Not answering" alone where nothing else fits, even without its title', () => {
    // 56 x 30: the number over the word needs 38, the word alone 22.3, the header 22.3 over it.
    layOut((el) => {
      if (el.dataset.testid === 'system-health-gauge') return { w: 56, h: 30 };
      if (el.style.paddingTop === '0.2em' && el.textContent === 'Not answering') return { w: 56, h: 22.3 };
      if (el.classList.contains('tabular-nums') && el.style.fontSize === '24.8px') return { w: 59, h: 25 };
      return undefined;
    });
    show({ view: 'gauge', trend: 'off' }, { computer: quiet('basement') });
    const words = screen.getByTestId('system-health-words');
    expect(within(words).getByTestId('system-health-word').textContent).toBe('Not answering');
    expect(within(words).queryByTestId('system-health-value')).toBeNull();
  });

  it('a tile word too long for one line beside its number takes two, in the number\'s own height', () => {
    // A tile only 7 px taller than its lines, as on a 420 x 180 card in Portuguese: no room for a line under the number.
    layOut((el) => {
      if (el.dataset.testid === 'system-health-tiles') return { w: 386, h: 146 };
      if (el.firstElementChild?.getAttribute('role') === 'status') return { w: 386, h: noticeWords(el.firstElementChild).length > 20 ? 55.4 : 39 };
      const tile = el.closest('[data-testid="system-health-tile-temperature"]');
      if (!tile) return undefined;
      // The room beside 83 °C, and "Too hot" as it measures: 31 px even at its least, 16 for its longest word, two lines when wrapped.
      if (el.classList.contains('flex-1') && el.classList.contains('relative')) return { w: 30, h: 14 };
      if (el.tagName === 'SPAN' && el.getAttribute('aria-hidden') === 'true' && el.textContent === 'Too hot') return { w: 3.5 * parseFloat(el.style.fontSize), h: 14 };
      if (el.style.lineHeight === '1.2' && el.textContent === 'Too hot') return { w: 30, h: 2 * 0.56 * 16 * 1.2 };
      if (el.classList.contains('w-max') && el.textContent === 'Toohot') return { w: 1.8 * parseFloat(el.style.fontSize), h: 20 };
      return undefined;
    });
    show({ view: 'tiles', extras: [] }, { computer: garage });
    const line = screen.getByTestId('system-health-tile-line-temperature');
    expect(line.textContent).toBe('Too hot');
    expect(line.className).not.toContain('whitespace-nowrap');
    expect(line.style.lineHeight).toBe('1.2');
  });
});

describe('the Face', () => {
  const garage = computer('garage', {}, { tempC: 82.6, slowedForHeat: true });

  /** The Face's area under the header, `h` high, its word 27.6 and the line under it two lines of 14.9. */
  function face(h: number) {
    layOut((el) => {
      if (el.closest('[data-testid="system-health-face"]') && el.classList.contains('flex-1') && el.classList.contains('items-center')) return { w: 76, h };
      if (el.tagName === 'DIV' && el.textContent === 'Too hot!') return { w: 76, h: 27.6 };
      if (el.tagName === 'DIV' && el.style.visibility === 'hidden' && el.textContent?.startsWith('Slowing down')) return { w: 76, h: 29.8 };
      return undefined;
    });
    show({ view: 'face' }, { computer: garage });
    return screen.queryByTestId('system-health-face-hot');
  }

  it('draws its face only in the height the words under it leave, so the steam never reaches the header', () => {
    // 110 x 130: 72 px under the header. The line under the word gives way first.
    const drawn = face(72);
    expect(drawn).toBeTruthy();
    const size = Number(drawn!.getAttribute('height'));
    expect(size + 27.6 + 0.55 * 1.15 * 16).toBeLessThanOrEqual(72);
    expect(screen.queryByTestId('system-health-face-line')).toBeNull();
  });

  it('leaves the face out, keeping its word, where even a small face does not fit', () => {
    expect(face(40)).toBeNull();
    expect(screen.getByTestId('system-health-word').textContent).toBe('Too hot!');
  });

  it('keeps its word under the title on a 160 x 90 card, where only the header used to show', () => {
    // 32 px under the header: the word's 27.6 fits; the gap a face would need under it does not count without one.
    expect(face(32)).toBeNull();
    expect(screen.getByTestId('system-health-word').textContent).toBe('Too hot!');
    expect(screen.getByText('Garage').closest('[aria-hidden="true"]')).toBeNull();
  });

  it('keeps everything on a card with room for it', () => {
    expect(face(260)).toBeTruthy();
    expect(screen.getByTestId('system-health-face-line').textContent).toContain('Slowing down to cool off');
  });
});

describe('a Face too small for its own words says what every other view says there', () => {
  const garage = computer('garage', {}, { tempC: 82.6, slowedForHeat: true });
  const hallway = computer('hallway', {}, { tempC: 73.1, powerWeak: true });
  const basement = quiet('basement', { tempC: 59.4 });
  const kitchen = computer('kitchen', {}, { tempC: 55 });

  /**
   * A Face `w` x `h` inside its padding. Its own word is one line of 27.6,
   * and its longest word, at the least size of 13.6 px, fits the card only
   * when `ownFits`. The word naming the trouble, at the reading's size and
   * the card's width, is `shortH` high.
   */
  function faceAt(w: number, h: number, { said, shortH, ownFits }: { said: string; shortH: number; ownFits: boolean }) {
    layOut((el) => {
      if (el.dataset.testid === 'system-health-face') return { w, h };
      if (el.closest('[data-testid="system-health-face"]') && el.classList.contains('flex-1') && el.classList.contains('items-center')) return { w, h: h - FACE_TOP_PX };
      if (el.style.paddingTop === '0.2em' && el.textContent === said) return { w, h: shortH };
      if (el.style.lineHeight === '1.5' && el.classList.contains('text-center') && !el.style.paddingTop) return { w, h: 27.6 };
      if (el.classList.contains('w-max') && el.style.fontSize === '13.6px') return { w: ownFits ? 10 : 2 * w, h: 20 };
      return undefined;
    });
  }
  /** The Face's header and the gap under it at 16 px type (`FACE_TOP_EM`). */
  const FACE_TOP_PX = (0.78 * 1.4 + 0.4) * 16;
  const iconClass = () => within(screen.getByTestId('system-health-bare')).getByTestId('system-health-icon').querySelector('svg')?.getAttribute('class');

  it('a 200 x 60 strip too short for "Too hot!" says "Too hot" on one line, with no icon', () => {
    // 166 x 26: the face's word needs 27.6, the trouble's word 15.5.
    faceAt(166, 26, { said: 'Too hot', shortH: 15.5, ownFits: true });
    show({ view: 'face' }, { computer: garage });
    const words = within(screen.getByTestId('system-health-bare')).getByTestId('system-health-words');
    expect(within(words).getByTestId('system-health-word').textContent).toBe('Too hot');
    expect(screen.queryByTestId('system-health-icon')).toBeNull();
  });

  it.each([
    ['hallway', 'Power too weak', hallway],
    ['basement', 'Not answering', basement],
  ] as const)('a 90 x 90 card of the %s keeps its title over "%s" where the face\'s own word is too wide', (name, said, who) => {
    // 56 x 56: 32 under the header, where the trouble's word on two lines, 22.5, fits.
    faceAt(56, 56, { said, shortH: 22.5, ownFits: false });
    show({ view: 'face' }, { computer: who });
    const word = screen.getAllByTestId('system-health-word').filter((el) => !el.closest('[aria-hidden="true"]'));
    expect(word.map((el) => el.textContent)).toEqual([said]);
    expect(screen.queryByTestId('system-health-bare')).toBeNull();
    expect(screen.getByText(name[0].toUpperCase() + name.slice(1)).closest('[aria-hidden="true"]')).toBeNull();
    expect(screen.queryByTestId('system-health-icon')).toBeNull();
  });

  it.each([
    ['too hot', garage, 'Too hot', 'lucide-thermometer'],
    ['with power too weak', hallway, 'Power too weak', 'lucide-zap'],
    ['gone quiet', basement, 'Not answering', 'lucide-wifi-off'],
  ] as const)('a 60 x 60 card of a computer %s shows the trouble\'s own icon, as the other views do', (_, who, said, icon) => {
    // 26 x 26: even the trouble's word, 40 high on three lines, is taller than the card.
    faceAt(26, 26, { said, shortH: 40, ownFits: false });
    show({ view: 'face' }, { computer: who });
    expect(iconClass()).toContain(icon);
    expect(screen.queryByTestId('system-health-words')).toBeNull();
  });

  it('a 60 x 60 card of a computer that is fine keeps the chip, with no trouble to name', () => {
    faceAt(26, 26, { said: 'Normal', shortH: 15.5, ownFits: false });
    show({ view: 'face' }, { computer: kitchen });
    expect(iconClass()).toContain('lucide-cpu');
    expect(screen.queryByTestId('system-health-words')).toBeNull();
  });
});

describe('how much memory is used', () => {
  /** The memory tile's line on a card with room for it. */
  function line(r: Partial<HealthReadings>) {
    layOut((el) => {
      if (el.dataset.testid === 'system-health-tiles') return { w: 526, h: 222 };
      if (el.getAttribute('aria-hidden') === 'true' && el.textContent?.includes(' of ')) return { w: 60, h: 14 };
      if (el.querySelector(':scope > [aria-hidden="true"]')?.textContent?.includes(' of ')) return { w: 120, h: 14 };
      return undefined;
    });
    show({ view: 'tiles' }, { computer: computer('kitchen', {}, r) });
    return screen.getByTestId('system-health-tile-line-memory').textContent;
  }

  it('writes the unit once where both amounts read in it, and a whole total without its ".0"', () => {
    expect(line({ memoryUsed: 1.4 * GB, memoryTotal: 4 * GB })).toBe('1.4 of 4 GB');
  });

  it('keeps the smaller amount\'s own unit where it differs, so it never reads as gigabytes', () => {
    expect(line({ memoryUsed: 900 * 1024 ** 2, memoryTotal: 1.9 * GB })).toBe('900 MB of 1.9 GB');
  });
});

describe('a card at or near the editor\'s 60 px floor', () => {
  const hot = computer('garage', {}, { tempC: 82.6 });
  const weak = computer('hallway', {}, { tempC: 73.1, powerWeak: true });
  /** The reading in words as measured: "83 °C" 59 px wide at its own 24.8 px, "Too hot" in `word` px of height, on one line beside the number 107 px. */
  function reading(el: HTMLElement, word: { text: string; h: number }) {
    if (el.style.paddingTop === '0.2em' && el.textContent === word.text) return { w: 26, h: word.h };
    if (el.classList.contains('tabular-nums') && el.style.fontSize === '24.8px') return { w: 59, h: 25 };
    if (el.classList.contains('w-max') && el.classList.contains('items-baseline')) return { w: 107, h: 17 };
    return undefined;
  }
  /** The view's parts (title, picture, notice) laid out but out of sight. */
  const partsHidden = (text: string) => screen.getByText(text).closest('[aria-hidden="true"]') !== null;

  it.each([
    ['gauge', 'system-health-gauge', 'Temperature'],
    ['thermometer', 'system-health-thermometer', 'Temperature'],
    ['list', 'system-health-list', 'Garage'],
    ['tiles', 'system-health-tiles', 'Garage'],
    ['chart', 'system-health-chart', 'Temperature'],
    ['hours', 'system-health-hours', 'Temperature, hour by hour'],
  ] as const)('a 60 x 60 %s gives up its title for the whole word naming the trouble, never a title and half a letter', (view, root, title) => {
    // 26 x 26 inside the padding: "Too / hot" on two lines takes 22.5; no number fits 26 px across.
    layOut((el) => (el.dataset.testid === root ? { w: 26, h: 26 } : reading(el, { text: 'Too hot', h: 22.5 })));
    show({ view, trend: '24h' }, { computer: hot, history: history(60) });
    const words = within(screen.getByTestId('system-health-bare')).getByTestId('system-health-words');
    expect(within(words).getByTestId('system-health-word').textContent).toBe('Too hot');
    expect(within(words).queryByTestId('system-health-value')).toBeNull();
    expect(partsHidden(title)).toBe(true);
  });

  it('a 60 x 60 card with no room even for the word shows a whole icon in the colour of the trouble, and nothing else', () => {
    // "Power too weak" is 40 px high on three lines: taller than the card.
    layOut((el) => (el.dataset.testid === 'system-health-gauge' ? { w: 26, h: 26 } : reading(el, { text: 'Power too weak', h: 40 }) ?? noticeBox(el, 26)));
    const { container } = show({ view: 'gauge', trend: 'off', extras: ['power'] }, { computer: weak });
    const icon = within(screen.getByTestId('system-health-bare')).getByTestId('system-health-icon');
    expect(Number.parseFloat(icon.style.width)).toBe(26);
    expect(icon.querySelector('svg')?.getAttribute('class')).toContain('lucide-zap');
    expect(screen.queryByTestId('system-health-words')).toBeNull();
    expect(partsHidden('Temperature')).toBe(true);
    expect(within(container).queryAllByText('Power too weak').filter((el) => !el.closest('[aria-hidden="true"]'))).toHaveLength(0);
  });

  it('a card too small even for an 18 px icon is left empty rather than show a speck', () => {
    layOut((el) => (el.dataset.testid === 'system-health-gauge' ? { w: 16, h: 16 } : reading(el, { text: 'Power too weak', h: 40 }) ?? noticeBox(el, 16)));
    show({ view: 'gauge', trend: 'off', extras: ['power'] }, { computer: weak });
    expect(screen.queryByTestId('system-health-icon')).toBeNull();
    expect(screen.queryByTestId('system-health-words')).toBeNull();
  });

  it('a 200 x 60 strip puts the number beside its word on one line, with no title', () => {
    // 166 x 26: the two lines need 31.5 at least, the one line 17.
    layOut((el) => (el.dataset.testid === 'system-health-gauge' ? { w: 166, h: 26 } : reading(el, { text: 'Too hot', h: 15.5 })));
    show({ view: 'gauge', trend: 'off' }, { computer: hot });
    const words = within(screen.getByTestId('system-health-bare')).getByTestId('system-health-words');
    expect(within(words).getByTestId('system-health-value').textContent).toBe('83');
    expect(within(words).getByTestId('system-health-word').textContent).toBe('Too hot');
    expect(within(words).getByTestId('system-health-word').parentElement?.classList.contains('items-baseline')).toBe(true);
  });

  it('a 160 x 90 Chart of a computer too hot with no advice keeps its title over the number and its word, not the title alone', () => {
    // 126 x 56: 30.5 under the header, where the one line of 17 fits.
    layOut((el) => (el.dataset.testid === 'system-health-chart' ? { w: 126, h: 56 } : reading(el, { text: 'Too hot', h: 15.5 })));
    show({ view: 'chart', trend: '24h' }, { computer: hot, history: history(60) });
    const words = screen.getByTestId('system-health-chart-words');
    expect(within(words).getByTestId('system-health-value').textContent).toBe('83');
    expect(within(words).getByTestId('system-health-word').textContent).toBe('Too hot');
    expect(partsHidden('Temperature')).toBe(false);
  });

  it('a header with less room than its name\'s first letter leaves the name out whole, keeping its place', () => {
    layOut((el) => {
      if (el.dataset.testid === 'system-health-gauge') return { w: 26, h: 166 };
      if (el.textContent === 'T\u2026') return { w: 18, h: 17 };
      if (el.classList.contains('truncate') && el.textContent === 'Temperature') return { w: 6, h: 17 };
      return reading(el, { text: 'Too hot', h: 22.5 });
    });
    show({ view: 'gauge', trend: 'off' }, { computer: hot });
    const name = screen.getAllByText('Temperature').find((el) => el.classList.contains('truncate'))!;
    expect(name.style.visibility).toBe('hidden');
  });
});

describe('a narrow card', () => {
  const hot = computer('garage', {}, { tempC: 82.6 });

  it('an Hour by hour card too narrow for 24 cells shows the reading in words in the strip\'s place', () => {
    // 90 x 200: 56 px across, where the cells were not drawn and the number was cut sideways.
    layOut((el) => (el.dataset.testid === 'system-health-hours' ? { w: 56, h: 166 } : undefined));
    show({ view: 'hours' }, { computer: hot, history: history(289) });
    expect(screen.queryAllByTestId('system-health-hour')).toHaveLength(0);
    expect(within(screen.getByTestId('system-health-hours-words')).getByTestId('system-health-word').textContent).toBe('Too hot');
  });

  it('an Hour by hour card too narrow for the number beside its word shows the words, not a reading cut at the edge', () => {
    layOut((el) => {
      if (el.dataset.testid === 'system-health-hours') return { w: 126, h: 166 };
      if (el.classList.contains('w-max') && el.style.gap === '0.6em') return { w: 135, h: 35 };
      return undefined;
    });
    show({ view: 'hours' }, { computer: hot, history: history(289) });
    expect(screen.queryAllByTestId('system-health-hour')).toHaveLength(0);
  });

  it('an Hour by hour card just wide enough draws its 24 cells with the gaps closed up, and leaves out labels that do not fit', () => {
    layOut((el) => {
      if (el.dataset.testid === 'system-health-hours') return { w: 126, h: 166 };
      if (el.classList.contains('w-max') && el.style.gap === '0.6em') return { w: 110, h: 35 };
      if (el.classList.contains('w-max') && el.style.gap === '0.5em') return { w: 180, h: 14 };
      return undefined;
    });
    show({ view: 'hours' }, { computer: hot, history: history(289) });
    const cells = screen.getAllByTestId('system-health-hour');
    expect(cells).toHaveLength(24);
    expect(cells[0].parentElement?.style.gap).toBe('2px');
    // The hour labels, 180 px on one line, are measured out of sight and left out.
    expect(screen.getAllByText('Now').filter((el) => !el.closest('[aria-hidden="true"]'))).toHaveLength(0);
  });

  it('a Compact chip too wide for its card gives way to the reading in words, never cut at the edge', () => {
    // 120 x 200: 86 px across for a chip 150 px wide.
    layOut((el) => {
      if (el.dataset.testid === 'system-health-compact') return { w: 86, h: 166 };
      if (el.classList.contains('w-max') && el.classList.contains('items-center') && el.style.gap === '0.9em') return { w: 150, h: 40 };
      return undefined;
    });
    show({ view: 'compact', extras: [] }, { computer: hot });
    const words = within(screen.getByTestId('system-health-bare')).getByTestId('system-health-words');
    expect(within(words).getByTestId('system-health-word').textContent).toBe('Too hot');
  });

  it('a Big number word too long for its line takes two, broken only between words and never shortened', () => {
    layOut((el) => {
      if (el.dataset.testid === 'system-health-number') return { w: 76, h: 96 };
      // "Too hot" at its own size is wider than the card: past its least size it wraps.
      if (el.tagName === 'SPAN' && el.getAttribute('aria-hidden') === 'true' && el.textContent === 'Too hot') return { w: 140, h: 20 };
      // The number measured at 64 px.
      if (el.classList.contains('inline-block') && el.parentElement?.style.fontSize === '64px') return { w: 120, h: 60 };
      return undefined;
    });
    show({ view: 'number' }, { computer: hot });
    const word = screen.getByTestId('system-health-word');
    expect(word.textContent).toBe('Too hot');
    expect(word.className).not.toContain('truncate');
    expect(word.style.whiteSpace).not.toBe('nowrap');
  });

  it('Every display on a card too narrow for a row shows its headline alone, with no icon squeezing it', () => {
    // 120 x 200: "181°" used to be cut at the right edge of the first row.
    const hotOne = (id: string) => computer(id, {}, { tempC: 83, slowedForHeat: true });
    layOut((el) => (el.dataset.testid === 'system-health-displays' ? { w: 86, h: 166 } : undefined));
    show({ view: 'displays' }, { computer: hotOne('garage'), displays: sortForAttention([hotOne('garage'), hotOne('den'), computer('kitchen')]) });
    expect(screen.queryAllByTestId(/^system-health-display-/)).toHaveLength(0);
    const headline = screen.getByTestId('system-health-headline');
    expect(headline.textContent).toBe('2 need a look');
    // The title alone, in the colour of the trouble, where the icon would leave it a word per line.
    expect(headline.style.color).not.toBe('');
  });
});

describe('a card with something to see to now', () => {
  it('is edged in red, as the mockup draws a too-hot gauge, not washed at its foot', () => {
    show({ view: 'gauge', trend: 'off' }, { computer: computer('garage', {}, { tempC: 82.6 }) });
    const edge = screen.getByTestId('system-health-edge');
    expect(edge.style.boxShadow).toContain('inset 0 0 0 1px rgba(248, 113, 113, 0.55)');
    expect(edge.style.background).toBe('');
    // On the card's inner curve: its corner less its border.
    expect(edge.style.borderRadius).toBe('11px');
  });

  it('has no edge while all is well, or for a computer gone quiet', () => {
    show({ view: 'gauge', trend: 'off' }, { computer: computer('kitchen') });
    expect(screen.queryByTestId('system-health-edge')).toBeNull();
    cleanup();
    show({ view: 'gauge', trend: 'off' }, { computer: quiet('garage', { tempC: 82.6 }) });
    expect(screen.queryByTestId('system-health-edge')).toBeNull();
  });
});

describe('the Chart\'s high and low', () => {
  const at = (iso: string) => Date.parse(`2026-12-13T${iso}:00Z`);
  const sample = (t: number, tempC: number): HealthSample => ({ t, tempC, busy: 12, memory: 34 });

  it('say when they really were, even for a point from just before the window that is drawn at its edge', () => {
    // NOW is 18:00, so the last 6 hours start at 12:00. The hottest moment came at 11:50.
    const points = [sample(at('11:50'), 80), ...Array.from({ length: 70 }, (_, i) => sample(at('12:05') + i * 5 * MIN, 55))];
    points.find((p) => p.t === at('15:25'))!.tempC = 40;
    show({ view: 'chart', trend: '6h' }, { computer: computer('kitchen'), history: points });
    const text = screen.getByTestId('system-health-chart').textContent;
    expect(text).toContain('High 80° at 11:50');
    expect(text).not.toContain('at 12:00');
    expect(text).toContain(`Low 40° at 15:25`);
  });

  it('say the day for a High or Low taken before today, so it never reads as a few minutes ago', () => {
    // NOW is 18:00; the hottest point of the last 24 hours came at 19:00 yesterday.
    const points = [sample(at('19:00') - 86_400_000, 80), ...Array.from({ length: 200 }, (_, i) => sample(at('01:30') + i * 5 * MIN, 55))];
    points.find((p) => p.t === at('09:00'))!.tempC = 40;
    show({ view: 'chart', trend: '24h' }, { computer: computer('kitchen'), history: points });
    const text = screen.getByTestId('system-health-chart').textContent;
    expect(text).toContain('High 80° yesterday at 19:00');
    expect(text).toContain('Low 40° at 09:00');
  });

  it('count the day in the household\'s time zone, and name it past yesterday', () => {
    const model = { t: (key: string, v?: Record<string, string | number>) => `${key.split('.').pop()} ${v?.day ?? ''} ${v?.time}`.replace(/\s+/g, ' ') };
    // 12:00 in Chicago: 23:50 the night before is yesterday there, though it is the same day in UTC.
    const clock = { timezone: 'America/Chicago', timeFormat: '24h' as const, locale: 'en-US', nowMs: NOW };
    expect(atText(Date.UTC(2026, 11, 13, 5, 50), clock, model)).toBe('atYesterday 23:50');
    expect(atText(Date.UTC(2026, 11, 13, 6, 10), clock, model)).toBe('at 00:10');
    expect(atText(Date.UTC(2026, 11, 12, 5, 50), clock, model)).toBe('atDay Fri 23:50');
  });
});
