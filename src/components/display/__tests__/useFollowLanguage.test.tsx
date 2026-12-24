// @vitest-environment jsdom

/**
 * A wall that is already open follows the household's language: the words are
 * fetched first and the page switches in one go, so no raw key is ever drawn
 * and nothing remounts. A hub that does not answer is asked again.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import React, { useEffect } from 'react';

const plugins = vi.hoisted(() => ({ clearActiveLocaleCache: vi.fn(), reloadPluginTranslations: vi.fn<(locale?: string, options?: object) => Promise<string[]>>(async () => []) }));
vi.mock('@/lib/plugin-loader', () => plugins);

import { LiveI18nProvider } from '@/i18n/live-provider';
import { I18nProvider, useFormattingLocale, useLocale, useTranslate } from '@/i18n/provider';
import { __resetLoaderForTests } from '@/i18n/loader';
import { useFollowLanguage } from '../useFollowLanguage';

const WORDS: Record<string, string> = { 'en-US': 'Today', 'pl-PL': 'Dzisiaj', 'sv-SE': 'I dag' };

let drawn: string[] = [];
let mounts = 0;
function Wall({ settings }: { settings: { locale?: string; formattingLocale?: string } }) {
  useFollowLanguage(settings);
  const t = useTranslate('core');
  const line = `${t('today')} ${useLocale()} ${useFormattingLocale()}`;
  drawn.push(line);
  useEffect(() => { mounts += 1; }, []);
  return <span data-testid="line">{line}</span>;
}

const page = (settings: { locale?: string; formattingLocale?: string }) => (
  <LiveI18nProvider locale="en-US" formattingLocale="en-US" blob={{ core: { today: 'Today' } }}>
    <Wall settings={settings} />
  </LiveI18nProvider>
);

/** The hub's dictionary route, off the network while `down.now` is set. */
const down = { now: false, answers502: false };
let asked: string[] = [];

describe('useFollowLanguage', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    __resetLoaderForTests();
    vi.clearAllMocks();
    drawn = []; mounts = 0; asked = []; down.now = false; down.answers502 = false;
    plugins.reloadPluginTranslations.mockImplementation(async () => []);
    document.documentElement.lang = 'en-US';
    vi.spyOn(global, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      asked.push(url);
      if (down.now) throw new TypeError('Failed to fetch');
      if (down.answers502 && !url.includes('en-US')) return new Response('Bad Gateway', { status: 502 });
      const tag = Object.keys(WORDS).find((l) => url.includes(l))!;
      return new Response(JSON.stringify({ core: { today: WORDS[tag] } }), { status: 200 });
    });
  });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers(); });

  const tick = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

  it('asks for nothing while the language is the one the page came in', async () => {
    render(page({}));
    await tick(60_000);
    expect(asked).toEqual([]);
    expect(plugins.reloadPluginTranslations).not.toHaveBeenCalled();
  });

  it('switches the open page over with no raw key drawn and nothing remounted', async () => {
    const view = render(page({}));
    view.rerender(page({ locale: 'pl-PL' }));
    await tick();
    expect(view.getByTestId('line').textContent).toBe('Dzisiaj pl-PL pl-PL');
    expect(document.documentElement.lang).toBe('pl-PL');
    expect(drawn.filter((d) => d.startsWith('today'))).toEqual([]);
    expect(mounts).toBe(1);
    // A plugin's own words were in before the page changed.
    expect(plugins.reloadPluginTranslations).toHaveBeenCalledTimes(1);

    // And settles: the same settings again ask for nothing more.
    const before = asked.length;
    view.rerender(page({ locale: 'pl-PL' }));
    await tick(60_000);
    expect(asked.length).toBe(before);

    view.rerender(page({}));
    await tick();
    expect(view.getByTestId('line').textContent).toBe('Today en-US en-US');
  });

  it('follows the language dates are written in on its own, with no words to fetch', async () => {
    const view = render(page({}));
    view.rerender(page({ formattingLocale: 'sv-SE' }));
    await tick();
    expect(view.getByTestId('line').textContent).toBe('Today en-US sv-SE');
    expect(asked).toEqual([]);
  });

  it('stays in the old language while the hub is away, and follows once it answers', async () => {
    const view = render(page({}));
    down.now = true;
    view.rerender(page({ locale: 'pl-PL' }));
    await tick(25_000);
    expect(view.getByTestId('line').textContent).toBe('Today en-US en-US');
    down.now = false;
    await tick(11_000);
    expect(view.getByTestId('line').textContent).toBe('Dzisiaj pl-PL pl-PL');
    expect(drawn.filter((d) => d.startsWith('today'))).toEqual([]);
  });

  it('stays in the old language while the hub answers with an error, and follows once it does not', async () => {
    const view = render(page({}));
    down.answers502 = true;
    view.rerender(page({ locale: 'pl-PL' }));
    await tick(15_000);
    expect(view.getByTestId('line').textContent).toBe('Today en-US en-US');
    down.answers502 = false;
    await tick(11_000);
    expect(view.getByTestId('line').textContent).toBe('Dzisiaj pl-PL pl-PL');
  });

  it('switches without a plugin whose words did not arrive, and asks for that one alone until they do', async () => {
    const answers = [['weather-extra', 'late'], ['late'], []];
    plugins.reloadPluginTranslations.mockImplementation(async () => answers.shift() ?? []);
    const view = render(page({}));
    view.rerender(page({ locale: 'pl-PL' }));
    await tick();
    expect(view.getByTestId('line').textContent).toBe('Dzisiaj pl-PL pl-PL');
    const drawnBefore = drawn.length;
    await tick(10_000);
    await tick(20_000);
    await tick(60 * 60_000);
    expect(plugins.reloadPluginTranslations.mock.calls).toEqual([
      ['pl-PL', { inPlaceOf: 'en-US' }],
      ['pl-PL', { only: ['weather-extra', 'late'] }],
      ['pl-PL', { only: ['late'] }],
    ]);
    // Their words are drawn when they come.
    expect(drawn.length).toBeGreaterThan(drawnBefore);
  });

  it('does not wait long for plugins that do not answer at all', async () => {
    plugins.reloadPluginTranslations.mockImplementation(() => new Promise(() => {}));
    const view = render(page({}));
    view.rerender(page({ locale: 'pl-PL' }));
    await tick(3_000);
    expect(view.getByTestId('line').textContent).toBe('Dzisiaj pl-PL pl-PL');
  });

  it('gives up on a language it has left', async () => {
    plugins.reloadPluginTranslations.mockImplementation(async (tag) => (tag === 'pl-PL' ? ['late'] : []));
    const view = render(page({}));
    view.rerender(page({ locale: 'pl-PL' }));
    await tick();
    view.rerender(page({ locale: 'sv-SE' }));
    await tick(60 * 60_000);
    expect(plugins.reloadPluginTranslations.mock.calls.map(([tag]) => tag)).toEqual(['pl-PL', 'sv-SE']);
  });

  it('ends on the last language picked when two follow quickly', async () => {
    const view = render(page({}));
    view.rerender(page({ locale: 'pl-PL' }));
    view.rerender(page({ locale: 'sv-SE' }));
    await tick();
    expect(view.getByTestId('line').textContent).toBe('I dag sv-SE sv-SE');
    expect(drawn.some((d) => d.includes('pl-PL'))).toBe(false);
  });

  it('does nothing on a page whose language only the server sets', async () => {
    const view = render(
      <I18nProvider locale="en-US" blob={{ core: { today: 'Today' } }}><Wall settings={{ locale: 'pl-PL' }} /></I18nProvider>,
    );
    await tick(60_000);
    expect(view.getByTestId('line').textContent).toBe('Today en-US en-US');
    expect(asked).toEqual([]);
  });
});
