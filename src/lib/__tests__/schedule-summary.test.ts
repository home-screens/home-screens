import { describe, it, expect } from 'vitest';
import { describeSchedule, formatScheduleDays, formatScheduleTime } from '@/lib/schedule-summary';
import en from '@/translations/en-US/editor.json';
import da from '@/translations/da-DK/editor.json';
import de from '@/translations/de-DE/editor.json';
import es from '@/translations/es-ES/editor.json';
import fr from '@/translations/fr-FR/editor.json';
import nl from '@/translations/nl-NL/editor.json';
import pt from '@/translations/pt-BR/editor.json';

/** Minimal stand-in for the real translator: dotted lookup + {token} fill. */
function t(key: string, vars?: Record<string, string | number>): string {
  const value = key.split('.').reduce<unknown>((acc, part) => (acc as Record<string, unknown>)?.[part], en);
  const template = typeof value === 'string' ? value : key;
  return template.replace(/\{(\w+)\}/g, (_, name) => String(vars?.[name] ?? `{${name}}`));
}

describe('formatScheduleDays', () => {
  it('names the three shapes people actually pick', () => {
    expect(formatScheduleDays({ daysOfWeek: [0, 1, 2, 3, 4, 5, 6] }, t, 'en-US')).toBe('every day');
    expect(formatScheduleDays({ daysOfWeek: [1, 2, 3, 4, 5] }, t, 'en-US')).toBe('Mon to Fri');
    expect(formatScheduleDays({ daysOfWeek: [0, 6] }, t, 'en-US')).toBe('Sat and Sun');
  });

  it('lists anything else in week order, whatever order it was stored in', () => {
    expect(formatScheduleDays({ daysOfWeek: [5, 1, 3] }, t, 'en-US')).toBe('Mon, Wed, Fri');
  });

  it('treats an absent day list as every day, which is what the display does', () => {
    expect(formatScheduleDays(undefined, t, 'en-US')).toBe('every day');
    expect(formatScheduleDays({}, t, 'en-US')).toBe('every day');
  });
});

describe('formatScheduleTime', () => {
  it('says all day only when neither end of the window is set', () => {
    expect(formatScheduleTime({}, t, 'en-US', '12h')).toBe('all day');
    expect(formatScheduleTime(undefined, t, 'en-US', '12h')).toBe('all day');
    expect(formatScheduleTime({ daysOfWeek: [1, 2, 3] }, t, 'en-US', '12h')).toBe('all day');
  });

  it('names a stretch across days with no times as days, not as one day', () => {
    // Friday to Sunday: Friday's midnight until Monday's.
    expect(formatScheduleTime({ daysOfWeek: [5], endDayOffset: 2 }, t, 'en-US', '12h')).toBe('all day for 3 days');
    expect(describeSchedule({ daysOfWeek: [5], endDayOffset: 2 }, t, 'en-US', '12h').short).toBe('Fri, all day for 3 days');
  });

  it('names a one-sided window, which really does gate most of the day', () => {
    // 6 PM with no end is hidden from midnight to 6 PM, not "all day".
    expect(formatScheduleTime({ startTime: '18:00' }, t, 'en-US', '12h')).toBe('from 6:00 PM');
    expect(formatScheduleTime({ endTime: '09:00' }, t, 'en-US', '12h')).toBe('until 9:00 AM');
  });

  it('follows the household clock preference on a one-sided window too', () => {
    expect(formatScheduleTime({ startTime: '18:00' }, t, 'en-US', '24h')).toBe('from 18:00');
    expect(formatScheduleTime({ endTime: '09:00' }, t, 'en-US', '24h')).toBe('until 09:00');
  });

  it('fills the open end the way the display does when the window also spans days', () => {
    // No end means "to the end of the day", and is said that way.
    expect(formatScheduleTime({ startTime: '18:00', endDayOffset: 1 }, t, 'en-US', '24h'))
      .toBe('18:00 until the end of the next day');
    expect(formatScheduleTime({ startTime: '08:00', endDayOffset: 6 }, t, 'en-US', '12h'))
      .toBe('8:00 AM until the end of the day 6 days later');
    expect(formatScheduleTime({ startTime: 'sunset', endDayOffset: 2 }, t, 'en-US', '12h'))
      .toBe('from sunset until the end of the day 2 days later');
    // No start means "from midnight".
    expect(formatScheduleTime({ endTime: '09:00', endDayOffset: 2 }, t, 'en-US', '24h'))
      .toBe('00:00 until 09:00 2 days later');
  });

  it('follows the household clock preference', () => {
    const window = { startTime: '07:00', endTime: '21:30' };
    expect(formatScheduleTime(window, t, 'en-US', '12h')).toBe('7:00 AM to 9:30 PM');
    expect(formatScheduleTime(window, t, 'en-US', '24h')).toBe('07:00 to 21:30');
  });

  it('names the closing day when the window runs past midnight', () => {
    // Implicit overnight: end earlier than start.
    expect(formatScheduleTime({ startTime: '16:00', endTime: '08:00' }, t, 'en-US', '24h'))
      .toBe('16:00 until 08:00 the next day');
    // Explicit multi-day span.
    expect(formatScheduleTime({ startTime: '08:00', endTime: '20:00', endDayOffset: 3 }, t, 'en-US', '24h'))
      .toBe('08:00 until 20:00 3 days later');
    // An explicit zero offset means the same as none; the overnight pair still wraps.
    expect(formatScheduleTime({ startTime: '16:00', endTime: '08:00', endDayOffset: 0 }, t, 'en-US', '24h'))
      .toBe('16:00 until 08:00 the next day');
    // Equal times are a full day, and read as one.
    expect(formatScheduleTime({ startTime: '08:00', endTime: '08:00' }, t, 'en-US', '24h'))
      .toBe('08:00 until 08:00 the next day');
  });

  it('leaves a malformed stored time alone rather than inventing one', () => {
    expect(formatScheduleTime({ startTime: 'oops', endTime: '09:00' }, t, 'en-US', '24h'))
      .toBe('oops to 09:00');
  });
});

describe('describeSchedule', () => {
  it('says what a plain window does', () => {
    const { short, sentence } = describeSchedule(
      { daysOfWeek: [1, 2, 3, 4, 5], startTime: '07:00', endTime: '09:00' },
      t,
      'en-US',
      '12h',
    );
    expect(short).toBe('Mon to Fri, 7:00 AM to 9:00 AM');
    expect(sentence).toBe('Shows Mon to Fri, 7:00 AM to 9:00 AM.');
  });

  it('flips the sentence for an inverted window without changing the short form', () => {
    const { short, sentence } = describeSchedule(
      { daysOfWeek: [1, 2, 3, 4, 5], startTime: '07:00', endTime: '09:00', invert: true },
      t,
      'en-US',
      '12h',
    );
    expect(short).toBe('Mon to Fri, 7:00 AM to 9:00 AM');
    expect(sentence).toBe('Hidden Mon to Fri, 7:00 AM to 9:00 AM. Shown the rest of the time.');
  });

  it('describes the just-enabled default as the no-op it is', () => {
    expect(describeSchedule({ daysOfWeek: [0, 1, 2, 3, 4, 5, 6] }, t, 'en-US', '12h').sentence)
      .toBe('Shows every day, all day.');
    expect(describeSchedule({ daysOfWeek: [1, 2, 3, 4, 5] }, t, 'en-US', '12h').sentence)
      .toBe('Shows Mon to Fri, all day.');
  });

  it('carries a one-sided window into both the chip and the sentence', () => {
    const { short, sentence } = describeSchedule(
      { daysOfWeek: [0, 1, 2, 3, 4, 5, 6], startTime: '18:00' },
      t,
      'en-US',
      '12h',
    );
    expect(short).toBe('every day, from 6:00 PM');
    expect(sentence).toBe('Shows every day, from 6:00 PM.');
  });

  it('flips a one-sided window in the inverted sentence', () => {
    expect(
      describeSchedule({ daysOfWeek: [0, 6], endTime: '09:00', invert: true }, t, 'en-US', '12h')
        .sentence,
    ).toBe('Hidden Sat and Sun, until 9:00 AM. Shown the rest of the time.');
  });
});

describe('sunrise and sunset in a sentence', () => {
  /** The same stand-in translator over another language's dictionary, with plural forms. */
  const translatorFor = (dict: unknown) => (key: string, vars?: Record<string, string | number>): string => {
    const value = key.split('.').reduce<unknown>((acc, part) => (acc as Record<string, unknown>)?.[part], dict);
    const forms = value as { one?: string; other?: string } | undefined;
    const template = typeof value === 'string' ? value : (vars?.count === 1 ? forms?.one : forms?.other) ?? key;
    return template.replace(/\{(\w+)\}/g, (_, name) => String(vars?.[name] ?? `{${name}}`));
  };
  const SCHEDULES = [
    { startTime: 'sunrise', endTime: 'sunset' },
    { startTime: 'sunset' },
    { endTime: 'sunrise' },
    { startTime: '06:00', endTime: 'sunrise' },
    { startTime: 'sunset', endTime: '22:00' },
    { daysOfWeek: [5], startTime: 'sunset', endTime: 'sunrise', endDayOffset: 1 },
    { daysOfWeek: [5], startTime: '22:00', endTime: 'sunrise', endDayOffset: 1 },
  ];
  const say = (dict: unknown, locale: string) =>
    SCHEDULES.map((s) => formatScheduleTime(s, translatorFor(dict), locale, '24h'));

  it('folds the preposition into the article in French, Spanish and Portuguese', () => {
    expect(say(fr, 'fr-FR')).toEqual([
      'du lever du soleil au coucher du soleil',
      'à partir du coucher du soleil',
      'jusqu’au lever du soleil',
      'de 06:00 au lever du soleil',
      'du coucher du soleil à 22:00',
      'du coucher du soleil au lever du soleil le lendemain',
      'de 22:00 au lever du soleil le lendemain',
    ]);
    expect(say(es, 'es-ES')).toEqual([
      'del amanecer al atardecer',
      'a partir del atardecer',
      'hasta el amanecer',
      'de las 6:00 al amanecer',
      'del atardecer a las 22:00',
      'desde el atardecer hasta el amanecer al día siguiente',
      'desde las 22:00 hasta el amanecer al día siguiente',
    ]);
    expect(say(pt, 'pt-BR')).toEqual([
      'do nascer do sol ao pôr do sol',
      'a partir do pôr do sol',
      'até o nascer do sol',
      'das 06:00 ao nascer do sol',
      'do pôr do sol às 22:00',
      'do pôr do sol ao nascer do sol no dia seguinte',
      'das 22:00 ao nascer do sol no dia seguinte',
    ]);
  });

  it('reads naturally in German, Danish and Dutch, and leaves English as it was', () => {
    expect(say(de, 'de-DE')[0]).toBe('von Sonnenaufgang bis Sonnenuntergang');
    expect(say(de, 'de-DE')[5]).toBe('von Sonnenuntergang bis Sonnenaufgang am nächsten Tag');
    expect(say(da, 'da-DK')[1]).toBe('fra solnedgang');
    expect(say(da, 'da-DK')[3]).toBe('fra 06.00 til solopgang');
    expect(say(nl, 'nl-NL')[0]).toBe('van zonsopgang tot zonsondergang');
    expect(say(nl, 'nl-NL')[2]).toBe('tot zonsopgang');
    expect(say(en, 'en-US')).toEqual([
      'sunrise to sunset',
      'from sunset',
      'until sunrise',
      '06:00 to sunrise',
      'sunset to 22:00',
      'sunset until sunrise the next day',
      '22:00 until sunrise the next day',
    ]);
  });

  it('gives a Spanish clock time beside a sun word the article its hour takes', () => {
    const t = translatorFor(es);
    expect(formatScheduleTime({ startTime: 'sunset', endTime: '01:00' }, t, 'es-ES', '24h')).toBe('del atardecer a la 1:00');
    expect(formatScheduleTime({ startTime: '01:30', endTime: 'sunrise' }, t, 'es-ES', '24h')).toBe('de la 1:30 al amanecer');
    expect(formatScheduleTime({ startTime: 'sunset', endTime: '13:00' }, t, 'es-ES', '24h')).toBe('del atardecer a las 13:00');
    // Under a 12-hour clock 13:00 is read out as one o'clock.
    expect(formatScheduleTime({ startTime: 'sunset', endTime: '13:00' }, t, 'es-ES', '12h')).toMatch(/^del atardecer a la 1:00\s?p/);
    expect(formatScheduleTime({ startTime: 'sunrise', endTime: '16:00' }, t, 'es-ES', '12h')).toMatch(/^del amanecer a las 4:00\s?p/);
  });

  it('keeps clock times on their own sentences', () => {
    expect(formatScheduleTime({ startTime: '07:00', endTime: '09:00' }, translatorFor(fr), 'fr-FR', '24h'))
      .toBe('de 07:00 à 09:00');
  });
});
