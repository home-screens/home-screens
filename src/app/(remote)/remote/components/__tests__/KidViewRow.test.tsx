// @vitest-environment jsdom

import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render as renderPlain, screen } from '@testing-library/react';
import KidViewRow from '../KidViewRow';
import coreWords from '@/translations/en-US/core.json';
import core from '@/translations/en-US/remote.json';
import { I18nProvider } from '@/i18n/provider';
import { LOCALES } from '@/i18n/manifest';
import { readFileSync } from 'node:fs';
import path from 'node:path';

/** The way out of kid view says what a grown-up will be asked for: the password, or on a hub with none the household's PIN. */
const render = (row: ReactElement) => renderPlain(<I18nProvider locale="en-US" blob={{ core: coreWords, remote: core }}>{row}</I18nProvider>);

afterEach(cleanup);

describe('KidViewRow', () => {
  const row = () => screen.getByTestId('phone-kid-view').textContent;

  it('names the password on a hub that has one', () => {
    render(<KidViewRow inKidView />);
    expect(row()).toContain('Turn off kid view');
    expect(row()).toContain('For grown-ups. It takes the password.');
  });

  it('names the PIN for kid view on a hub with no password', () => {
    render(<KidViewRow inKidView withPin />);
    expect(row()).toContain('Turn off kid view');
    expect(row()).toContain('For grown-ups. It takes the PIN for kid view.');
    expect(row()).not.toContain('password');
  });

  it('says on a grown-up\'s phone what kid view will be left with: the password, or the PIN on a hub with no password', () => {
    render(<KidViewRow />);
    expect(row()).toBe('Hand this phone to a childKid view shows only chores and rewards until you type the password.');
    cleanup();
    render(<KidViewRow withPin />);
    expect(row()).toBe('Hand this phone to a childKid view shows only chores and rewards until you type the PIN for kid view.');
  });

  it('has the PIN sentence in every language, and it is not the password one', () => {
    for (const locale of Object.keys(LOCALES)) {
      const words = JSON.parse(readFileSync(path.join(process.cwd(), 'src', 'translations', locale, 'remote.json'), 'utf8')) as typeof core;
      const { description, descriptionPin } = words.settingsSheet.thisPhone.kidViewOff as { description: string; descriptionPin: string };
      expect(descriptionPin, locale).toMatch(/pin/i);
      expect(descriptionPin, locale).not.toBe(description);
      expect(descriptionPin.split('.')[0], locale).toBe(description.split('.')[0]);
      // The same for the row on a grown-up's phone, which starts as its neighbour does.
      const on = words.settingsSheet.thisPhone.kidViewOn as { description: string; descriptionPin: string };
      expect(on.descriptionPin, locale).toMatch(/pin/i);
      expect(on.descriptionPin, locale).not.toBe(on.description);
      expect(on.descriptionPin.slice(0, 25), locale).toBe(on.description.slice(0, 25));
    }
  });
});
