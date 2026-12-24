// @vitest-environment jsdom

import { describe, it, expect, afterEach, vi } from 'vitest';
import { act, render, cleanup } from '@testing-library/react';
import type { CalendarPerson, FullscreenCalendarConfig } from '@/types/config';
import type { CalendarEvent } from '../view-support';
import { installResizeObserverStub, I18nWrapper as Wrapper, testScale } from '../../__tests__/helpers/harness';

installResizeObserverStub();

import { FamilyGridView } from '../FamilyGridView';
import { UpNextView } from '../UpNextView';
import { FreeTimeView } from '../FreeTimeView';

const scale = testScale({ isDark: false });

const config = {
  view: 'family-grid', density: 'cozy', typographySize: 'medium', accentColor: '', dimPastEvents: false, shadeWeekends: false,
  startDay: 'monday',
} as FullscreenCalendarConfig;

// Monday Aug 24 2026, 3:40 PM.
const today = new Date(2026, 7, 24);
const now = new Date(2026, 7, 24, 15, 40);

const ev = (id: string, title: string, start: string, end: string, extra: Partial<CalendarEvent> = {}): CalendarEvent =>
  ({ id, title, start, end, allDay: false, ...extra });

const people: CalendarPerson[] = [
  { id: 'p-ella', name: 'Ella', color: '#db2777', sourceIds: ['src-ella'] },
  { id: 'p-owen', name: 'Owen', color: '#ea580c', sourceIds: ['src-owen'] },
];

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('FamilyGridView', () => {
  it('draws one row per person plus Everyone for the shared event, and routes events to rows', () => {
    const events = [
      ev('soccer', 'Soccer practice', '2026-08-24T16:30:00', '2026-08-24T18:00:00', { sourceId: 'src-ella' }),
      ev('dinner', 'Family dinner', '2026-08-24T18:30:00', '2026-08-24T19:30:00', { sourceId: 'src-family' }),
    ];
    const { container } = render(
      <FamilyGridView events={events} config={config} scale={scale} today={today} now={now} people={people} timeFormat="12h" />,
      { wrapper: Wrapper },
    );
    const headers = Array.from(container.querySelectorAll('[role="rowheader"]')).map((el) => el.textContent ?? '');
    expect(headers[0]).toContain('Everyone');
    expect(headers[1]).toContain('Ella');
    expect(headers[2]).toContain('Owen');
    expect(headers[1]).toContain('1 this week');
    expect(headers[2]).toContain('0 this week');
    expect(container.querySelectorAll('[data-event-id]')).toHaveLength(2);
  });

  it('falls back to one row per source when no people are configured', () => {
    const events = [
      ev('a', 'Alpha thing', '2026-08-25T09:00:00', '2026-08-25T10:00:00', { sourceId: 'src-a', sourceName: 'Alpha' }),
      ev('b', 'Beta thing', '2026-08-26T09:00:00', '2026-08-26T10:00:00', { sourceId: 'src-b', sourceName: 'Beta' }),
    ];
    const { container } = render(
      <FamilyGridView events={events} config={config} scale={scale} today={today} now={now} timeFormat="12h" />,
      { wrapper: Wrapper },
    );
    const headers = Array.from(container.querySelectorAll('[role="rowheader"]')).map((el) => el.textContent ?? '');
    expect(headers.map((h) => h.replace(/\d+ this week/, '').trim())).toEqual(['AAlpha', 'BBeta']);
  });
});

describe('UpNextView', () => {
  const upNextConfig = { ...config, view: 'up-next' } as FullscreenCalendarConfig;

  it('makes the nearest upcoming event the hero with a countdown, lists later today, earlier, and tomorrow', () => {
    const events = [
      ev('done', 'Dentist', '2026-08-24T13:00:00', '2026-08-24T14:00:00'),
      ev('running', 'Piano lesson', '2026-08-24T15:30:00', '2026-08-24T16:30:00'),
      ev('next', 'Soccer practice', '2026-08-24T16:30:00', '2026-08-24T18:00:00', { location: 'Lakefront Park' }),
      ev('later', 'Family dinner', '2026-08-24T18:30:00', '2026-08-24T19:30:00'),
      ev('tmrw', 'Gym', '2026-08-25T06:00:00', '2026-08-25T07:00:00'),
      ev('cake', 'Trash night', '2026-08-24', '2026-08-25', { allDay: true }),
    ];
    const { container } = render(
      <UpNextView events={events} config={upNextConfig} scale={scale} today={today} now={now} timeFormat="12h" />,
      { wrapper: Wrapper },
    );
    const text = container.textContent ?? '';
    const hero = container.querySelector('[data-event-id="next"]');
    expect(hero?.textContent).toContain('Soccer practice');
    expect(hero?.textContent).toContain('in 50 minutes');
    expect(hero?.textContent).toContain('Lakefront Park');
    expect(text).toContain('Later today');
    expect(text).toContain('Family dinner');
    expect(text).toContain('Earlier today');
    expect(text).toContain('Piano lesson');
    expect(text).toContain('Dentist');
    expect(text).toContain('Tomorrow, Tuesday');
    expect(text).toContain('Gym');
    expect(text).toContain('Trash night');
  });

  it('shows the running event as NOW when nothing else is upcoming', () => {
    const events = [ev('running', 'Piano lesson', '2026-08-24T15:30:00', '2026-08-24T16:30:00')];
    const { container } = render(
      <UpNextView events={events} config={upNextConfig} scale={scale} today={today} now={now} timeFormat="12h" />,
      { wrapper: Wrapper },
    );
    expect(container.querySelector('[data-event-id="running"]')?.textContent).toContain('Now');
    expect(container.querySelector('[role="progressbar"]')).not.toBeNull();
  });

  it('says nothing else today when every event is over', () => {
    const events = [ev('done', 'Dentist', '2026-08-24T13:00:00', '2026-08-24T14:00:00')];
    const { container } = render(
      <UpNextView events={events} config={upNextConfig} scale={scale} today={today} now={now} timeFormat="12h" />,
      { wrapper: Wrapper },
    );
    expect(container.textContent).toContain('Nothing else today');
  });
});

describe('FreeTimeView', () => {
  const freeConfig = { ...config, view: 'free-time', freeTimeHourStart: 7, freeTimeHourEnd: 22 } as FullscreenCalendarConfig;

  it('builds a track per person, treats shared events as busy for all, and finds when everyone is free', () => {
    const events = [
      ev('soccer', 'Soccer', '2026-08-24T16:30:00', '2026-08-24T18:00:00', { sourceId: 'src-ella' }),
      ev('robotics', 'Robotics', '2026-08-24T16:00:00', '2026-08-24T17:30:00', { sourceId: 'src-owen' }),
      ev('dinner', 'Dinner', '2026-08-24T18:30:00', '2026-08-24T19:30:00', { sourceId: 'src-family' }),
    ];
    const { container } = render(
      <FreeTimeView events={events} config={freeConfig} scale={scale} today={today} now={now} people={people} timeFormat="12h" />,
      { wrapper: Wrapper },
    );
    const text = container.textContent ?? '';
    // Dinner is drawn on both tracks (shared), each person's own event once.
    // Scoped to the colored spans: an overlap run's label carries the same
    // data-event-id so a tap on it opens the event it names.
    expect(container.querySelectorAll('.fsc-event-block[data-event-id="dinner"]')).toHaveLength(2);
    expect(container.querySelectorAll('.fsc-event-block[data-event-id="soccer"]')).toHaveLength(1);
    expect(text).toContain('Everyone is free');
    expect(text).toContain('7:30 PM – 10:00 PM today');
    expect(container.querySelectorAll('[data-free-gap]').length).toBeGreaterThan(0);
  });

  it('reports no shared time when someone is busy through the evening', () => {
    const events = [
      ev('shift', 'Work', '2026-08-24T15:00:00', '2026-08-24T22:00:00', { sourceId: 'src-ella' }),
    ];
    const { container } = render(
      <FreeTimeView events={events} config={{ ...freeConfig, freeTimeShowTomorrow: false }} scale={scale} today={today} now={now} people={people} timeFormat="12h" />,
      { wrapper: Wrapper },
    );
    const text = container.textContent ?? '';
    expect(text).toContain('No shared free time');
    expect(text).not.toContain('Tomorrow');
  });

  /** jsdom lays nothing out itself: a board `height` px tall that needs `needs(step)`. */
  const layOut = (height: () => number, needs: (step: number) => number) => {
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) { return needs(Number(this.dataset.fit ?? 0)); });
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(height);
  };
  const tomorrow = ev('t', 'Game', '2026-08-25T16:00:00', '2026-08-25T17:00:00', { sourceId: 'src-ella' });
  const board = (who: CalendarPerson[]) => (
    <FreeTimeView events={[tomorrow]} config={freeConfig} scale={scale} today={today} now={now} people={who} timeFormat="12h" />
  );
  const step = (container: HTMLElement) => Number(container.querySelector<HTMLElement>('[data-fit]')?.dataset.fit);
  /** The height of a person's track today, and the size of the line that says when everyone is free. */
  const sizes = (container: HTMLElement) => ({
    track: parseFloat(container.querySelector<HTMLElement>('[data-free-gap]')!.parentElement!.style.height),
    card: parseFloat((container.querySelector('[role="status"]')!.children[1] as HTMLElement).style.fontSize),
  });

  it('gives up blank space before it makes anything smaller', () => {
    layOut(() => 1000, (at) => (at === 0 ? 1005 : 990));
    const { container } = render(board(people), { wrapper: Wrapper });
    const tightened = { at: step(container), ...sizes(container) };
    cleanup();
    vi.restoreAllMocks();
    const roomy = render(board(people), { wrapper: Wrapper }).container;
    expect(step(roomy)).toBe(0);
    expect(tightened).toEqual({ at: 1, ...sizes(roomy) });
  });

  it('gives up tomorrow rather than the shared time card, and is back at full size without it', () => {
    const six = Array.from({ length: 6 }, (_, i) => ({ id: `p${i}`, name: `Person ${i}`, color: '#db2777', sourceIds: [`s${i}`] }));
    const full = sizes(render(board(six), { wrapper: Wrapper }).container);
    cleanup();
    // Not even the tightest setting with tomorrow's tracks fits; the first without them does.
    layOut(() => 520, (at) => (at < 5 ? 600 : 500));
    const { container } = render(board(six), { wrapper: Wrapper });
    expect(sizes(container)).toEqual(full);
    expect(container.querySelectorAll('[data-event-id="t"]')).toHaveLength(0);
    expect(container.textContent).toContain('Everyone is free');
    expect(container.textContent).toContain('Person 5');
  });

  describe('a first name too wide for its column', () => {
    /** A column with room for a picture and a first name of so many pixels: past it, the word breaks. */
    const column = (px: number) => {
      const firstWords: string[] = [];
      vi.spyOn(Range.prototype, 'getClientRects').mockImplementation(function (this: Range) {
        firstWords.push(this.toString());
        const name = this.startContainer.parentElement!;
        const picture = name.parentElement!.previousElementSibling as HTMLElement;
        const width = parseFloat(picture.style.width) + parseFloat(name.style.fontSize) * 2.2;
        return (width > px ? [{ top: 10 }, { top: 30 }] : [{ top: 10 }]) as unknown as DOMRectList;
      });
      return firstWords;
    };
    const label = (container: HTMLElement) => {
      const name = container.querySelector<HTMLElement>('[data-person-name]')!;
      return { name: parseFloat(name.style.fontSize), picture: parseFloat((name.parentElement!.previousElementSibling as HTMLElement).style.width) };
    };
    const drawn = (px: number) => {
      const firstWords = column(px);
      const { container } = render(board(people), { wrapper: Wrapper });
      const result = { ...label(container), step: step(container), status: container.textContent!.includes('Free until'), firstWords };
      cleanup();
      vi.restoreAllMocks();
      return result;
    };

    it('takes the room from the picture first, then sets the name a little smaller', () => {
      const wide = drawn(10_000);
      const narrower = drawn(wide.picture + wide.name * 2.2 - 1);
      expect(narrower.picture).toBeLessThan(wide.picture);
      expect(narrower.name).toBe(wide.name);
      const narrowest = drawn(narrower.picture + narrower.name * 2.2 - 1);
      expect(narrowest.picture).toBe(narrower.picture);
      expect(narrowest.name).toBeLessThan(narrower.name);
      // Nothing else on the board gives way for it.
      expect(narrowest).toMatchObject({ step: 0, status: true });
    });

    it('stops at a name that is still easy to read, however long it is', () => {
      const wide = drawn(10_000);
      expect(drawn(1).name / wide.name).toBeCloseTo(0.75);
    });

    it('asks about the start of the first name only, whatever follows it', () => {
      const firstWords = column(10_000);
      render(board([{ ...people[0], name: 'Grandma Rosemary' }, { ...people[0], id: 'p-2', name: 'Ann-Sophie' }]), { wrapper: Wrapper });
      expect(new Set(firstWords)).toEqual(new Set(['Grand', 'Ann']));
      vi.restoreAllMocks();
    });
  });

  it('opens up again when the board gets its height back, and stops at the tightest setting', () => {
    let height = 720;
    const resized = new Set<() => void>();
    vi.stubGlobal('ResizeObserver', class {
      constructor(private readonly cb: () => void) {}
      observe() { resized.add(this.cb); }
      unobserve() {}
      disconnect() { resized.delete(this.cb); }
    });
    layOut(() => height, (at) => 900 - at * 100);
    const { container } = render(board(people), { wrapper: Wrapper });
    // The module is the same size throughout: only the legend under it changed.
    const resize = (to: number) => act(() => { height = to; resized.forEach((cb) => cb()); });
    expect(step(container)).toBe(2);
    resize(520);
    expect(step(container)).toBe(4);
    resize(720);
    expect(step(container)).toBe(2);
    resize(950);
    expect(step(container)).toBe(0);
    layOut(() => height, () => 2000);
    resize(300);
    expect(step(container)).toBe(10);
    expect(container.textContent).not.toContain('Free until');
    vi.unstubAllGlobals();
  });
});
