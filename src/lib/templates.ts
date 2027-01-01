import type { ModuleType } from '@/types/config';
import type { LayoutExport } from '@/types/layout-export';
import type { TranslateFn } from '@/i18n/types';
import { publicFetch } from '@/lib/hub-request';
import { sketchOf, type TemplateSketchData } from '@/lib/template-sketch';

type TemplateOrientation = 'portrait' | 'landscape';

/** A module setting in a template that holds words, and the editor key that says them. */
export interface TemplateWord {
  module: ModuleType;
  field: string;
  key: string;
}

export interface TemplateMeta {
  id: string;
  name: string;
  category: string;
  portrait: string;   // filename for portrait variant
  landscape: string;   // filename for landscape variant
  screenCount: number;
  moduleTypes: ModuleType[];
  /**
   * The module settings in this template that someone reads (a greeting's
   * name, a note's text), said in the household's language when the
   * template is picked. The name, description and screen name always come
   * from `templatePicker.templates.<id>`; see `localizeTemplate`.
   */
  words?: readonly TemplateWord[];
}

export const TEMPLATE_CATEGORIES = [
  'All',
  'Dashboard',
  'Weather',
  'Productivity',
  'Media',
  'Sports',
  'Finance',
] as const;

export const TEMPLATE_CATALOG: TemplateMeta[] = [
  {
    id: 'family-dashboard',
    name: 'Family Dashboard',
    category: 'Dashboard',
    portrait: 'family-dashboard.json',
    landscape: 'family-dashboard-landscape.json',
    screenCount: 1,
    moduleTypes: ['clock', 'calendar', 'weather', 'chore-chart', 'countdown', 'greeting'],
    words: [
      { module: 'greeting', field: 'name', key: 'templatePicker.templates.family-dashboard.greetingName' },
    ],
  },
  {
    id: 'weather-station',
    name: 'Weather Station',
    category: 'Weather',
    portrait: 'weather-station.json',
    landscape: 'weather-station-landscape.json',
    screenCount: 1,
    moduleTypes: ['weather', 'rain-map', 'sunrise-sunset', 'air-quality', 'moon-phase'],
  },
  {
    id: 'minimal-clock',
    name: 'Minimal Clock',
    category: 'Dashboard',
    portrait: 'minimal-clock.json',
    landscape: 'minimal-clock-landscape.json',
    screenCount: 1,
    moduleTypes: ['clock'],
  },
  {
    id: 'info-board',
    name: 'Info Board',
    category: 'Finance',
    portrait: 'info-board.json',
    landscape: 'info-board-landscape.json',
    screenCount: 1,
    moduleTypes: ['news', 'stock-ticker', 'word-of-day', 'history', 'quote'],
  },
  {
    id: 'photo-frame',
    name: 'Photo Frame',
    category: 'Media',
    portrait: 'photo-frame.json',
    landscape: 'photo-frame-landscape.json',
    screenCount: 1,
    moduleTypes: ['photo-slideshow'],
  },
  {
    id: 'sports-hub',
    name: 'Sports Hub',
    category: 'Sports',
    portrait: 'sports-hub.json',
    landscape: 'sports-hub-landscape.json',
    screenCount: 1,
    moduleTypes: ['sports', 'standings'],
  },
  {
    id: 'productivity',
    name: 'Productivity',
    category: 'Productivity',
    portrait: 'productivity.json',
    landscape: 'productivity-landscape.json',
    screenCount: 1,
    moduleTypes: ['todoist', 'calendar', 'countdown', 'year-progress'],
    words: [
      { module: 'todoist', field: 'title', key: 'templatePicker.templates.productivity.tasksTitle' },
    ],
  },
  {
    id: 'morning-dashboard',
    name: 'Morning Dashboard',
    category: 'Dashboard',
    portrait: 'morning-dashboard.json',
    landscape: 'morning-dashboard-landscape.json',
    screenCount: 1,
    moduleTypes: ['weather', 'calendar', 'traffic', 'greeting'],
  },
  {
    id: 'kitchen-display',
    name: 'Kitchen Display',
    category: 'Dashboard',
    portrait: 'kitchen-display.json',
    landscape: 'kitchen-display-landscape.json',
    screenCount: 1,
    moduleTypes: ['meal-planner', 'clock', 'calendar', 'garbage-day', 'sticky-note'],
    words: [
      { module: 'sticky-note', field: 'content', key: 'templatePicker.templates.kitchen-display.noteText' },
      // The third bin is off in the template, and its name shows once it is turned on.
      { module: 'garbage-day', field: 'customLabel', key: 'configSections.garbage-day.defaultCustomLabel' },
    ],
  },
  {
    id: 'news-finance',
    name: 'News & Finance',
    category: 'Finance',
    portrait: 'news-finance.json',
    landscape: 'news-finance-landscape.json',
    screenCount: 1,
    moduleTypes: ['news', 'stock-ticker', 'crypto'],
  },
];

export function getDisplayOrientation(width: number, height: number): TemplateOrientation {
  return width >= height ? 'landscape' : 'portrait';
}

/**
 * A starter template's file is written in English. What the household reads
 * of it, in the import window and on the screen it adds, is said in their
 * language instead: the template's name and description, its screen's name,
 * and each module setting its `words` lists. Nothing else in the layout
 * changes. `t` reads the editor dictionary.
 *
 * Only templates come through here: a layout file someone exported themselves
 * imports exactly as it was saved.
 */
function localizeTemplate(
  template: TemplateMeta,
  layout: LayoutExport,
  t: TranslateFn,
): LayoutExport {
  const base = `templatePicker.templates.${template.id}`;
  const name = t(`${base}.name`);
  const words = template.words ?? [];
  return {
    ...layout,
    metadata: { ...layout.metadata, name, description: t(`${base}.description`) },
    screens: layout.screens.map((screen) => ({
      ...screen,
      // Every template is one screen, named after the template.
      name,
      modules: screen.modules.map((module) => {
        const own = words.filter((w) => w.module === module.type);
        if (own.length === 0) return module;
        const config = { ...module.config };
        for (const w of own) config[w.field] = t(w.key);
        return { ...module, config };
      }),
    })),
  };
}

export async function loadTemplate(
  template: TemplateMeta,
  orientation: TemplateOrientation,
  t: TranslateFn,
): Promise<LayoutExport> {
  const filename = orientation === 'landscape' ? template.landscape : template.portrait;
  const res = await publicFetch(`/templates/${filename}`);
  if (!res.ok) throw new Error(`Failed to load template: ${res.status}`);
  return localizeTemplate(template, await res.json(), t);
}

/**
 * The small picture of every template, for a screen of this shape, by
 * template id. A template whose file could not be read has no picture; the
 * picker then shows its name and words alone.
 */
export async function loadTemplateSketches(orientation: TemplateOrientation): Promise<Record<string, TemplateSketchData>> {
  const pairs = await Promise.all(TEMPLATE_CATALOG.map(async (template) => {
    try {
      const res = await publicFetch(`/templates/${orientation === 'landscape' ? template.landscape : template.portrait}`);
      if (!res.ok) return null;
      return [template.id, sketchOf(await res.json() as LayoutExport)] as const;
    } catch {
      return null;
    }
  }));
  return Object.fromEntries(pairs.filter((pair): pair is readonly [string, TemplateSketchData] => pair !== null));
}
