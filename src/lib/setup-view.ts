/**
 * What the setup pages are handed by the server on every visit: the steps
 * this hub is asked, and what has been answered so far. Server-only.
 *
 * Every step opens filled in from what is saved, so a reload or a walk back
 * never loses an answer, and the last page can say what was skipped.
 */

import fs from 'fs/promises';
import path from 'path';
import type { ScreenConfiguration, TimeFormat } from '@/types/config';
import type { LayoutExport } from '@/types/layout-export';
import { LOCALES, DEFAULT_LOCALE, FALLBACK_LOCALE } from '@/i18n/manifest';
import { lookupKey, resolveShippedLocale } from '@/i18n/fallback';
import { buildLocaleBlob } from '@/i18n/server-blob';
import { TEMPLATE_CATALOG } from '@/lib/templates';
import { sketchOf, type TemplateSketchData } from '@/lib/template-sketch';
import { NEW_SCREEN_NAME_KEY } from '@/lib/first-screen-name';
import { lookFitsScreen, lookSignature, matchLocale, matchLook, screenOrientation, setupSteps, type ScreenOrientation, type SetupStep } from '@/lib/setup-wizard';

/** One starter template as the Look step draws it. */
export interface SetupTemplate {
  id: string;
  name: string;
  description: string;
  /** The template's own words in the household's language, by editor key (`loadTemplate` reads them). */
  words: Record<string, string>;
  portrait: TemplateSketchData | null;
  landscape: TemplateSketchData | null;
}

export interface SetupView {
  steps: SetupStep[];
  /** The language the pages are in. */
  locale: string;
  /** True once a language has been saved; until then it follows the browser. */
  localeSaved: boolean;
  languages: { tag: string; name: string }[];
  /** This hub has a screen of its own plugged in, which turns as the Screen step is answered. */
  hubScreen: boolean;
  passwordSet: boolean;
  screen: { orientation: ScreenOrientation; flipped: boolean; width: number; height: number };
  place: {
    found: boolean;
    name: string | null;
    latitude: number;
    longitude: number;
    timezone: string | null;
    units: 'imperial' | 'metric';
    /** The clock the family chose; null while it follows the language. */
    timeFormat: TimeFormat | null;
  };
  /** The first screen's name once a look is on it; null while the hub shows its address. */
  lookName: string | null;
  /** Which starter template that look is, whatever language named it; null for none, or one changed since. */
  lookId: string | null;
  /** False once the screen was turned under a look made for the other way, which then has to be put on again. */
  lookFits: boolean;
  /** Changes whenever what is saved does, so a page shown again from the browser's memory starts over from what is true now. */
  stamp: string;
  /** "Screen 1" in the pages' language, for a blank first screen. */
  firstScreenName: string;
  templates: SetupTemplate[];
}

/** The language setup opens in: the saved one, or the browser's best match before one is saved. */
export function setupLocale(config: ScreenConfiguration | null, acceptLanguage: string | null): string {
  const saved = config?.settings?.locale;
  return resolveShippedLocale(saved ?? matchLocale(acceptLanguage) ?? DEFAULT_LOCALE);
}

/** A `t` over the editor dictionary in `locale`, English behind it. */
async function editorWords(locale: string): Promise<(key: string, vars?: Record<string, string | number>) => string> {
  const chain = locale === FALLBACK_LOCALE ? [locale] : [locale, FALLBACK_LOCALE];
  const dictionaries = await Promise.all(chain.map(async (tag) => (await buildLocaleBlob(tag, ['editor'])).editor));
  return (key, vars) => {
    for (const [i, dictionary] of dictionaries.entries()) {
      const text = lookupKey(dictionary, key, vars, chain[i]);
      if (text) return text;
    }
    return key;
  };
}

async function readSketch(filename: string): Promise<{ sketch: TemplateSketchData | null; signature: string | null }> {
  try {
    const raw = await fs.readFile(path.join(process.cwd(), 'public', 'templates', filename), 'utf8');
    const layout = JSON.parse(raw) as LayoutExport;
    return { sketch: sketchOf(layout), signature: lookSignature(layout.screens) };
  } catch {
    // The card is still drawn, with no picture: the template loads (or fails) when it is picked.
    return { sketch: null, signature: null };
  }
}

export async function buildSetupView(input: {
  config: ScreenConfiguration;
  locale: string;
  passwordSet: boolean;
  hubScreen: boolean;
}): Promise<SetupView> {
  const { config, locale, passwordSet, hubScreen } = input;
  const { settings } = config;
  const t = await editorWords(locale);
  const looks: { id: string; signatures: string[] }[] = [];
  const templates = await Promise.all(TEMPLATE_CATALOG.map(async (template): Promise<SetupTemplate> => {
    const base = `templatePicker.templates.${template.id}`;
    const keys = [`${base}.name`, `${base}.description`, ...(template.words ?? []).map((w) => w.key)];
    const [portrait, landscape] = await Promise.all([readSketch(template.portrait), readSketch(template.landscape)]);
    looks.push({ id: template.id, signatures: [portrait.signature, landscape.signature].filter((s): s is string => !!s) });
    return {
      id: template.id,
      name: t(`${base}.name`),
      description: t(`${base}.description`),
      words: Object.fromEntries(keys.map((key) => [key, t(key)])),
      portrait: portrait.sketch,
      landscape: landscape.sketch,
    };
  }));
  const latitude = settings.latitude ?? 0;
  const longitude = settings.longitude ?? 0;
  const withLook = config.screens.find((screen) => screen.modules.length > 0);
  const saved = {
    locale: settings.locale,
    size: [settings.displayWidth, settings.displayHeight, settings.displayTransform],
    place: [latitude, longitude, settings.locationName, settings.timezone, settings.weather?.units, settings.timeFormat],
    look: config.screens.map((screen) => [screen.name, screen.modules.length]),
    passwordSet,
  };
  return {
    stamp: JSON.stringify(saved),
    lookId: matchLook(config, looks),
    lookFits: lookFitsScreen(config),
    steps: setupSteps({ passwordSet, hasDisplaysRegistry: (config.displays?.length ?? 0) > 0 }),
    locale,
    localeSaved: settings.locale !== undefined,
    languages: Object.values(LOCALES).map((l) => ({ tag: l.tag, name: l.nativeName })),
    hubScreen,
    passwordSet,
    screen: { ...screenOrientation(settings), width: settings.displayWidth, height: settings.displayHeight },
    place: {
      found: latitude !== 0 || longitude !== 0,
      name: settings.locationName ?? null,
      latitude,
      longitude,
      timezone: settings.timezone ?? null,
      units: settings.weather?.units === 'metric' ? 'metric' : 'imperial',
      timeFormat: settings.timeFormat ?? null,
    },
    lookName: withLook?.name ?? null,
    firstScreenName: t(NEW_SCREEN_NAME_KEY, { number: 1 }),
    templates,
  };
}
