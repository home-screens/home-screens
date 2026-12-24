// @vitest-environment jsdom

import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import type { FullscreenCalendarConfig } from '@/types/config';
import { LOCALES } from '@/i18n/manifest';
import { formatEventDuration } from '@/lib/calendar-utils';
import { I18nProvider } from '@/i18n/provider';
import type { CalendarEvent } from '../view-support';
import { installResizeObserverStub, I18nWrapper as Wrapper, testScale } from '../../__tests__/helpers/harness';

installResizeObserverStub();

import { UpNextView } from '../UpNextView';

const config = {
  view: 'up-next', density: 'cozy', typographySize: 'medium', accentColor: '', dimPastEvents: false, shadeWeekends: false,
  startDay: 'monday', upNextLaterCount: 5,
} as FullscreenCalendarConfig;
const today = new Date(2026, 11, 24);
const now = new Date(2026, 11, 24, 9, 0);

afterEach(cleanup);

function board(events: CalendarEvent[]) {
  return render(<UpNextView events={events} config={config} scale={testScale()} today={today} now={now} timeFormat="12h" />, { wrapper: Wrapper }).container;
}

describe('the time left on what is happening now', () => {
  const until = (end: string): CalendarEvent[] => [
    { id: 'now', title: 'Visit', start: '2026-12-24T08:00:00', end, allDay: false },
    { id: 'next', title: 'Lunch', start: '2026-12-24T12:00:00', end: '2026-12-24T13:00:00', allDay: false },
  ];

  it('counts minutes under an hour, and hours from there', () => {
    expect(board(until('2026-12-24T09:59:00')).textContent).toContain('59 min left');
    cleanup();
    const long = board(until('2026-12-24T23:59:00')).textContent ?? '';
    expect(long).toContain('14h 59m left');
    expect(long).not.toContain('899');
  });

  it('says it in every language, with no key showing', async () => {
    for (const tag of Object.keys(LOCALES)) {
      const modules = (await import(`@/translations/${tag}/modules.json`)).default;
      const { container } = render(
        <I18nProvider locale={tag} blob={{ modules }}>
          <UpNextView events={until('2026-12-24T14:30:00')} config={config} scale={testScale()} today={today} now={now} timeFormat="24h" />
        </I18nProvider>,
      );
      const time = formatEventDuration(new Date(2026, 11, 24, 9), new Date(2026, 11, 24, 14, 30), tag);
      expect(container.textContent).toContain(time);
      expect(container.textContent).not.toContain('hoursLeft');
      cleanup();
    }
  });
});

describe('the first column of a row', () => {
  const column = (events: CalendarEvent[], title: string) => {
    const row = Array.from(board(events).querySelectorAll<HTMLElement>('[data-event-id]')).find((el) => el.textContent?.includes(title))!;
    return Array.from(row.querySelectorAll<HTMLElement>('*')).find((el) => el.children.length === 0 && /^(\d+:\d\d|Birthday)/.test(el.textContent ?? ''))!;
  };

  it('keeps an ordinary time large, and sets long words smaller on lines of their own', () => {
    const events: CalendarEvent[] = [
      { id: 'next', title: 'Lunch', start: '2026-12-24T12:00:00', end: '2026-12-24T13:00:00', allDay: false },
      { id: 'later', title: 'Choir', start: '2026-12-24T18:00:00', end: '2026-12-24T19:00:00', allDay: false },
      { id: 'gran', title: 'Grandma', start: '2026-12-25', end: '2026-12-26', allDay: true, kind: 'birthday', birthYear: 1954 } as CalendarEvent,
    ];
    const time = column(events, 'Choir');
    expect(time.textContent).toBe('6:00 PM');
    expect(time.style.whiteSpace).toBe('nowrap');
    cleanup();
    const words = column(events, 'Grandma');
    expect(words.textContent).toBe('Birthday · turns 72');
    expect(parseFloat(words.style.fontSize)).toBeLessThan(parseFloat(time.style.fontSize));
    expect(words.style.whiteSpace).toBe('');
  });
});
