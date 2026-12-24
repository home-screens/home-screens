'use client';

import { useEffect, useReducer, useRef, useState } from 'react';
import type { GlobalSettings } from '@/types/config';
import { resolveLocaleChain, resolveShippedLocale } from '@/i18n/fallback';
import { getCachedNamespace, loadNamespace } from '@/i18n/loader';
import { usePageLanguage } from '@/i18n/live-provider';
import { DEFAULT_LOCALE, FALLBACK_LOCALE } from '@/i18n/manifest';
import { clearActiveLocaleCache, reloadPluginTranslations } from '@/lib/plugin-loader';

/** How long the wall waits before asking again for words the hub did not hand over. */
const RETRY_MS = 10_000;
/** The longest wait between two tries for a plugin's words. */
const PLUGIN_RETRY_MAX_MS = 5 * 60_000;
/** How long the switch waits for the plugins' words, so most walls change in one go. */
const PLUGIN_WAIT_MS = 2_000;

/** Plugins whose words in `locale` did not arrive, and how often they were asked for since. */
interface MissedPlugins {
  locale: string;
  ids: string[];
  tries: number;
}

/**
 * Keeps an open wall in the household's language. The page is rendered in the
 * language of the day it was loaded, and a wall is never reloaded by hand, so
 * when the live settings name another one this fetches that language's words
 * and then switches the page over in one go. Until every dictionary is here
 * the wall stays as it is: it never shows a key, an empty card or a black
 * screen on the way. Nothing remounts, so the screen, a running timer and a
 * sleeping wall all stay as they were. A plugin does not hold the wall back:
 * one whose words are late keeps the ones it has until they are in.
 */
export function useFollowLanguage(settings: Pick<GlobalSettings, 'locale' | 'formattingLocale'>): void {
  const page = usePageLanguage();
  const locale = settings.locale ?? DEFAULT_LOCALE;
  // The same cascade as the layout that rendered the page.
  const formattingLocale = settings.formattingLocale ?? resolveShippedLocale(locale);

  const shown = page?.language;
  const shownLocale = shown?.locale;
  const namespaces = page?.namespaces;
  const setLanguage = page?.setLanguage;
  const newWords = !!shown && shown.locale !== locale;
  const behind = newWords || (!!shown && shown.formattingLocale !== formattingLocale);

  const localeRef = useRef(locale);
  useEffect(() => { localeRef.current = locale; });
  const [missed, setMissed] = useState<MissedPlugins | null>(null);

  useEffect(() => {
    if (!behind || !namespaces || !setLanguage) return;
    let cancelled = false;
    let retry: ReturnType<typeof setTimeout> | undefined;

    async function follow() {
      if (newWords) {
        const chain = resolveLocaleChain(locale, FALLBACK_LOCALE);
        const wanted = chain.flatMap((tag) => namespaces!.map((ns) => [tag, ns] as const));
        await Promise.all(wanted.map(([tag, ns]) => loadNamespace(tag, ns)));
        if (cancelled) return;
        // Only words the hub really answered with are kept by the loader.
        if (wanted.some(([tag, ns]) => !getCachedNamespace(tag, ns))) {
          retry = setTimeout(() => { void follow(); }, RETRY_MS);
          return;
        }
        // Plugins bring their own words, kept under the language they were
        // read for.
        clearActiveLocaleCache();
        const plugins = reloadPluginTranslations(locale, { inPlaceOf: shownLocale }).then((ids) => {
          // Also draws again, for words that came after the switch.
          if (localeRef.current === locale) setMissed({ locale, ids, tries: 0 });
        });
        await Promise.race([plugins, new Promise((done) => setTimeout(done, PLUGIN_WAIT_MS))]);
        if (cancelled) return;
      }
      setLanguage!({ locale, formattingLocale });
    }

    void follow();
    return () => {
      cancelled = true;
      clearTimeout(retry);
    };
  }, [behind, newWords, locale, formattingLocale, namespaces, setLanguage, shownLocale]);

  useEffect(() => {
    if (!missed?.ids.length || missed.locale !== locale) return;
    let cancelled = false;
    const wait = Math.min(RETRY_MS * 2 ** missed.tries, PLUGIN_RETRY_MAX_MS);
    const timer = setTimeout(() => {
      void reloadPluginTranslations(locale, { only: missed.ids }).then((ids) => {
        if (!cancelled) setMissed({ locale, ids, tries: missed.tries + 1 });
      });
    }, wait);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [missed, locale]);

  // Plugins read the language when they draw, from a value that is brought up
  // to date only after the page has drawn in the new one. Draw once more so
  // they are not left a language behind until something else redraws them.
  const [, drawAgain] = useReducer((n: number) => n + 1, 0);
  useEffect(() => { drawAgain(); }, [shown]);
}
