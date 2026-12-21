import { describe, expect, it } from 'vitest';
import { cardViewShowsWeekNumbers, cardViewUsesWeekStart } from '../calendar-utils';
import { CALENDAR_CARD_VIEW_ORDER, FULLSCREEN_CALENDAR_VIEW_ORDER, viewsOnOffer } from '../calendar-wall-switch';
import { viewShowsWeekNumbers, viewUsesWeekStart } from '@/components/modules/fullscreen-calendar/view-traits';

describe('viewsOnOffer', () => {
  it('is the own view alone while a tap does not open events, whatever is ticked', () => {
    expect(viewsOnOffer('rolling', ['week', 'month'], CALENDAR_CARD_VIEW_ORDER, false)).toEqual(['rolling']);
  });

  it('adds the ticked views once a tap opens events', () => {
    expect(viewsOnOffer('rolling', ['week', 'month'], CALENDAR_CARD_VIEW_ORDER, true)).toEqual(['week', 'rolling', 'month']);
  });
});

describe('the Calendar card views that use the week settings', () => {
  it('uses the week start on the whole-week grids only', () => {
    const using = CALENDAR_CARD_VIEW_ORDER.filter((view) => cardViewUsesWeekStart(view, undefined));
    expect(using).toEqual(['week', 'multi-week', 'month']);
  });

  it('uses the week start on the agenda once it separates weeks', () => {
    expect(cardViewUsesWeekStart('agenda', 'none')).toBe(false);
    expect(cardViewUsesWeekStart('agenda', 'weeks')).toBe(true);
    expect(cardViewUsesWeekStart('agenda', 'weeks-and-months')).toBe(true);
  });

  it('prints week numbers on the whole-week grids, never the rolling one', () => {
    expect(CALENDAR_CARD_VIEW_ORDER.filter(cardViewShowsWeekNumbers)).toEqual(['week', 'multi-week', 'month']);
  });

  it('finds a week setting through a view button when the own view has none', () => {
    const offered = viewsOnOffer('rolling', ['month'], CALENDAR_CARD_VIEW_ORDER, true);
    expect(cardViewUsesWeekStart('rolling', undefined)).toBe(false);
    expect(offered.some((view) => cardViewUsesWeekStart(view, undefined))).toBe(true);
    expect(offered.some(cardViewShowsWeekNumbers)).toBe(true);
  });
});

describe('the full-screen calendar views that use the week settings', () => {
  it('uses the week start on the week, month and multi-week views', () => {
    const using = FULLSCREEN_CALENDAR_VIEW_ORDER.filter((view) => viewUsesWeekStart({ view }));
    expect(using).toEqual(['week-list', 'month-grid', 'family-grid', 'multi-week']);
  });

  it('counts a Schedule that starts on the first day of the week, and an Agenda with week separators', () => {
    expect(viewUsesWeekStart({ view: 'schedule', scheduleStartAnchor: 'start-of-week' })).toBe(true);
    expect(viewUsesWeekStart({ view: 'schedule', scheduleStartAnchor: 'next-weekend' })).toBe(false);
    expect(viewUsesWeekStart({ view: 'agenda', agendaSeparators: 'weeks' })).toBe(true);
    expect(viewUsesWeekStart({ view: 'agenda', agendaSeparators: 'none' })).toBe(false);
  });

  it('prints week numbers on the same views, the Agenda aside', () => {
    expect(FULLSCREEN_CALENDAR_VIEW_ORDER.filter((view) => viewShowsWeekNumbers({ view }))).toEqual(['week-list', 'month-grid', 'family-grid', 'multi-week']);
    expect(viewShowsWeekNumbers({ view: 'schedule', scheduleStartAnchor: 'start-of-week' })).toBe(true);
    expect(viewShowsWeekNumbers({ view: 'agenda', agendaSeparators: 'weeks' })).toBe(false);
  });
});
