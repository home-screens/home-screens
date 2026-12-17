import { describe, it, expect } from 'vitest';
import { COMMAND_PARSERS, isStillCurrent, parseCommand } from '@/lib/display-command-parsers';
import type { DisplayCommand, DisplayCommandType } from '@/lib/display-commands';

const NOW = 1_800_000_000_000;
const MINUTE = 60_000;

const PHOTO = { url: '/api/backgrounds/serve?file=lake.jpg', kind: 'image', durationMs: MINUTE };
const CHILI = { id: 'meal-1', name: 'Harvest Chili', ingredients: ['beans'], tags: [] };

describe('isStillCurrent', () => {
  it.each([
    ['no expiry at all', { url: 'x' }, true],
    ['an expiry still ahead', { expiresAt: NOW + 1 }, true],
    ['an expiry just passed, inside the clock slack', { expiresAt: NOW - 30_000 }, true],
    ['an expiry a minute gone to the millisecond', { expiresAt: NOW - MINUTE }, false],
    ['an expiry long gone', { expiresAt: NOW - 10 * MINUTE }, false],
    ['an expiry that is not a number', { expiresAt: 'soon' }, true],
    ['no payload', undefined, true],
  ])('%s', (_name, payload, expected) => {
    expect(isStillCurrent(payload, NOW)).toBe(expected);
  });
});

describe('COMMAND_PARSERS', () => {
  const rows: Array<[name: string, type: DisplayCommandType, payload: unknown, expected: unknown]> = [
    ['a command that is only its name', 'wake', undefined, {}],
    ['a named command ignores a payload it was sent', 'reload', { anything: 1 }, {}],

    ['goto-screen with a screen', 'goto-screen', { screen: 'Calendar' }, { screen: 'Calendar' }],
    ['goto-screen with no screen is dropped', 'goto-screen', {}, null],
    ['goto-screen with a screen that is not text is dropped', 'goto-screen', { screen: 3 }, null],

    ['sleep-override with minutes', 'sleep-override', { minutes: 30 }, { minutes: 30 }],
    ['sleep-override with no time is dropped', 'sleep-override', { minutes: 0 }, null],
    ['sleep-override with minutes as text is dropped', 'sleep-override', { minutes: '30' }, null],

    ['brightness with a value', 'brightness', { value: 0 }, { value: 0 }],
    ['brightness with no payload is dropped', 'brightness', undefined, null],

    ['an alert keeps its type and its optional parts', 'alert',
      { type: 'urgent', title: 'Storm', message: 'Close the windows', duration: 5000, icon: 'cloud', dismissible: false, wake: true },
      { type: 'urgent', title: 'Storm', message: 'Close the windows', duration: 5000, icon: 'cloud', dismissible: false, wake: true }],
    ['an alert with an unknown type is shown as a plain one', 'alert',
      { type: 'bogus', title: 'Storm', message: '' },
      { type: 'info', title: 'Storm', message: '' }],
    ['an alert with a type that is not text is shown as a plain one', 'alert',
      { type: { toString: 'urgent' }, title: 'Storm' },
      { type: 'info', title: 'Storm', message: '' }],
    ['an alert with no type is a plain one', 'alert', { message: 'Dinner' }, { type: 'info', title: '', message: 'Dinner' }],
    ['an alert drops the parts that are the wrong kind', 'alert',
      { type: 'warning', title: 'Dinner', message: { text: 'is ready' }, duration: '5', icon: 7, dismissible: 'no', wake: 1 },
      { type: 'warning', title: 'Dinner', message: '' }],
    ['a camera alert keeps its picture and the kinds it has a word for', 'alert',
      { title: 'Front door', image: 'data:image/jpeg;base64,/9j/4A==', seen: ['person', 'line_crossed', 7] },
      { type: 'info', title: 'Front door', message: '', image: 'data:image/jpeg;base64,/9j/4A==', seen: ['person'] }],
    ['an alert drops a picture that is an address, and kinds that are not a list', 'alert',
      { title: 'Front door', image: 'https://example.com/cam.jpg', seen: 'person' },
      { type: 'info', title: 'Front door', message: '' }],
    ['an alert with no words is dropped', 'alert', { type: 'urgent', title: { a: 1 }, message: ['now'] }, null],
    ['an alert with no payload is dropped', 'alert', undefined, null],

    ['module-command with a value', 'module-command', { module: 'news', action: 'goto', value: 3 }, { module: 'news', action: 'goto', value: 3 }],
    ['module-command leaves out a value that is neither text nor a number', 'module-command',
      { module: 'news', action: 'next', value: { n: 1 } }, { module: 'news', action: 'next', value: undefined }],
    ['module-command with no action is dropped', 'module-command', { module: 'news' }, null],

    ['show-photo passes only its url, kind and duration', 'show-photo', { ...PHOTO, expiresAt: NOW + MINUTE, extra: 'x' }, PHOTO],
    ['show-photo passes a whole size along', 'show-photo', { ...PHOTO, width: 3000, height: 4000 }, { ...PHOTO, width: 3000, height: 4000 }],
    ['show-photo ignores half a size', 'show-photo', { ...PHOTO, width: 3000 }, PHOTO],
    ['an expired show-photo is dropped', 'show-photo', { ...PHOTO, expiresAt: NOW - MINUTE - 1 }, null],
    ['a show-photo within a minute of its expiry is still shown', 'show-photo', { ...PHOTO, expiresAt: NOW - 30_000 }, PHOTO],
    ['show-photo from anywhere but the library is dropped', 'show-photo', { ...PHOTO, url: 'https://example.com/api/backgrounds/serve?file=a.jpg' }, null],
    ['show-photo of an unknown kind is dropped', 'show-photo', { ...PHOTO, kind: 'audio' }, null],
    ['show-photo with no time on screen is dropped', 'show-photo', { ...PHOTO, durationMs: 0 }, null],
    ['show-photo with no payload is dropped', 'show-photo', undefined, null],

    ['show-recipe hands over its meal', 'show-recipe', { meal: CHILI, expiresAt: NOW + MINUTE }, { meal: CHILI }],
    ['an expired show-recipe is dropped', 'show-recipe', { meal: CHILI, expiresAt: NOW - MINUTE - 1 }, null],
    ['show-recipe with a meal that has no name is dropped', 'show-recipe', { meal: { id: 'meal-1', name: '  ' } }, null],
    ['show-recipe with ingredients that are not a list is dropped', 'show-recipe', { meal: { ...CHILI, ingredients: 'beans' } }, null],

    ['hide-recipe naming a recipe', 'hide-recipe', { mealId: 'meal-1' }, { mealId: 'meal-1' }],
    ['hide-recipe with no payload closes whatever is up', 'hide-recipe', undefined, { mealId: undefined }],
    ['hide-recipe with an id that is not text closes whatever is up', 'hide-recipe', { mealId: 42 }, { mealId: undefined }],
  ];

  it.each(rows)('%s', (_name, type, payload, expected) => {
    expect(COMMAND_PARSERS[type](payload, NOW)).toEqual(expected);
  });

  it('has a parser for every command the hub can queue', () => {
    // A record keyed by the union: the compiler refuses this list when a
    // command is added and left out of it.
    const every: Record<DisplayCommandType, true> = {
      wake: true, sleep: true, 'next-screen': true, 'prev-screen': true, 'goto-screen': true,
      'sleep-override': true, brightness: true, reload: true, alert: true, 'clear-alerts': true,
      'dump-console-log': true, 'module-command': true, 'show-photo': true, 'show-recipe': true,
      'hide-recipe': true,
    };
    expect(Object.keys(COMMAND_PARSERS).sort()).toEqual(Object.keys(every).sort());
  });
});

describe('parseCommand', () => {
  it('reads a command the hub typed', () => {
    const queued: DisplayCommand = { type: 'brightness', payload: { value: 40 }, timestamp: 1 };
    expect(parseCommand(queued, NOW)).toEqual({ type: 'brightness', payload: { value: 40 } });
  });

  it('keeps the type beside the checked payload', () => {
    expect(parseCommand({ type: 'wake', timestamp: 1 }, NOW)).toEqual({ type: 'wake', payload: {} });
  });

  it('drops a command whose payload does not hold up', () => {
    expect(parseCommand({ type: 'show-photo', payload: { ...PHOTO, expiresAt: NOW - 5 * MINUTE }, timestamp: 1 }, NOW)).toBeNull();
  });

  it.each([
    ['a command a newer hub knows and this wall does not', { type: 'play-sound', timestamp: 1 }],
    ['a name every object answers to', { type: 'constructor', timestamp: 1 }],
    ['a type that is not text', { type: 7 }],
    ['nothing', null],
    ['text', 'wake'],
  ])('drops %s', (_name, raw) => {
    expect(parseCommand(raw, NOW)).toBeNull();
  });
});
