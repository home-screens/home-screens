'use client';

import { useState } from 'react';
import { useTranslate } from '@/i18n';
import { useEditorStore } from '@/stores/editor-store';
import { getActiveFullscreenTheme, getActiveScreens } from '@/lib/editor-multi-display';
import { getModuleDefinition } from '@/lib/module-registry';
import { hardToReadOn } from '@/lib/screen-contrast';
import { fullscreenThemeName } from '@/components/editor/settings/shared/fullscreen-theme-name';
import { STARTER_BACKGROUNDS_URL, starterBackgroundsIn, type StarterBackgroundGroup } from '@/lib/starter-backgrounds';
import { STARTER_DAY_ART, STARTER_DAY_ART_URL } from '@/lib/starter-day-art';
import { PickerEntry, PickerSidebar } from './PickerSidebar';
import { PickerBar } from './RemoteGrid';
import type { PickerTabProps } from './types';

export type BuiltInSet = 'backgrounds' | 'day-art';

/** Whether a stored picture is one of the built-in ones, so the picker opens on this tab. */
export function isBuiltInPicture(set: BuiltInSet, value: string | undefined): boolean {
  if (!value) return false;
  return value.startsWith(`${set === 'backgrounds' ? STARTER_BACKGROUNDS_URL : STARTER_DAY_ART_URL}/`);
}

interface Tile { id: string; path: string; name: string; note?: string }

const hasFullscreenView = (screen: { modules: { type: import('@/types/config').ModuleType }[] } | undefined) =>
  !!screen?.modules.some((mod) => getModuleDefinition(mod.type)?.fillsCanvas);

/**
 * The pictures that ship with Home Screens, first in the picker where a spot
 * has them: a screen's backgrounds (theme walls, colors, patterns) or a day
 * rule's day pictures. They are always there, so nothing is copied.
 */
export default function BuiltInTab({ set, currentValue, orientation, selection, onSelect }: PickerTabProps & {
  set: BuiltInSet;
  currentValue?: string;
  orientation?: 'portrait' | 'landscape';
}) {
  const t = useTranslate('editor');
  const { config, selectedDisplayId, selectedScreenId } = useEditorStore();
  const groups: { id: string; title: string; note?: string; tiles: Tile[] }[] = [];
  // A screen's background: the screen it is for, and whether the theme walls have a full-screen view to sit behind.
  const screens = config && set === 'backgrounds' ? getActiveScreens(config, selectedDisplayId) : [];
  const screen = screens.find((s) => s.id === selectedScreenId);

  if (set === 'backgrounds') {
    // The theme the selected display paints its full-screen modules with comes first.
    const themeInUse = (config ? getActiveFullscreenTheme(config, selectedDisplayId) : undefined) ?? 'linen';
    const themeWalls = starterBackgroundsIn('theme');
    const ordered = [...themeWalls.filter((bg) => bg.themeId === themeInUse), ...themeWalls.filter((bg) => bg.themeId !== themeInUse)];
    const named = (group: StarterBackgroundGroup) => starterBackgroundsIn(group).map((bg) => ({ id: bg.id, path: bg.path, name: t(`backgroundPicker.starters.${bg.id}`) }));
    // Theme walls are made for full-screen views, and half of them are light,
    // where a new module's white text is hard to read: they come last, and
    // only a home with a full-screen view is told which one matches it.
    const matches = screens.some(hasFullscreenView);
    groups.push(
      { id: 'color', title: t('photoSources.builtIn.colors'), tiles: named('color') },
      { id: 'pattern', title: t('photoSources.builtIn.patterns'), tiles: named('pattern') },
      {
        id: 'theme',
        title: t('photoSources.builtIn.themeWalls'),
        note: t('photoSources.builtIn.themeWallsNote'),
        tiles: ordered.map((bg) => ({
          id: bg.id,
          path: bg.path,
          name: fullscreenThemeName(bg.themeId ?? bg.id, t),
          note: matches && bg.themeId === themeInUse ? t('backgroundPicker.matchesFullscreen') : undefined,
        })),
      },
    );
  } else {
    groups.push({
      id: 'day-art',
      title: t('photoSources.builtIn.dayPictures'),
      tiles: STARTER_DAY_ART.map((art) => ({ id: art.id, path: art.path, name: t(`configSections.calendarRules.artNames.${art.id}`) })),
    });
  }

  // Open on the group holding the current picture; with none, on the theme
  // walls only for a screen that has a full-screen view to put them behind.
  const [groupId, setGroupId] = useState(() => groups.find((g) => g.tiles.some((tile) => tile.path === currentValue))?.id
    ?? (hasFullscreenView(screen) ? groups.find((g) => g.id === 'theme')?.id : undefined)
    ?? groups[0].id);
  // Said in the picker's foot while a wall is chosen that this screen's modules would be hard to read on.
  const warningFor = (path: string) => {
    const found = screen ? hardToReadOn(screen, path) : null;
    if (!found) return {};
    return { hint: t(found.switchTo === 'dark-text' ? 'backgroundPicker.readable.pickerDark' : 'backgroundPicker.readable.pickerWhite'), hintTone: 'warning' as const };
  };
  const group = groups.find((g) => g.id === groupId) ?? groups[0];
  const wide = set === 'backgrounds' && orientation === 'landscape';
  const tileShape = set === 'day-art' ? 'aspect-square' : wide ? 'aspect-video' : 'aspect-[9/16]';
  const columns = set === 'day-art' || wide ? 'grid-cols-3' : 'grid-cols-4';
  const chosen = selection?.key ?? currentValue;

  return (
    <div className="flex flex-1 min-h-0">
      <PickerSidebar footer={t('photoSources.builtIn.sidebarNote')}>
        {groups.map((g) => (
          <PickerEntry
            key={g.id}
            label={g.title}
            count={g.tiles.length}
            selected={g.id === group.id}
            onClick={() => setGroupId(g.id)}
            testId={`builtin-group-${g.id}`}
          />
        ))}
      </PickerSidebar>
      <div className="flex flex-1 flex-col min-w-0">
        <PickerBar>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-xs text-hs-text-muted">{group.title}</span>
            {group.note && <span className="mt-0.5 block text-[11px] leading-snug text-hs-text-faint" data-testid="builtin-group-note">{group.note}</span>}
          </span>
        </PickerBar>
        <div className="flex-1 overflow-y-auto p-3">
          <div className={`grid gap-2 ${columns}`} data-testid="picker-grid">
            {group.tiles.map((tile) => {
              const on = chosen === tile.path;
              return (
                <div key={tile.id}>
                  <button
                    type="button"
                    onClick={() => onSelect(selection?.key === tile.path ? null : { key: tile.path, resolve: async () => tile.path, ...warningFor(tile.path) })}
                    aria-pressed={on}
                    title={tile.name}
                    data-testid={`starter-picture-${tile.id}`}
                    className={`block w-full overflow-hidden rounded-md border-2 ${tileShape} ${on ? 'border-hs-accent' : 'border-transparent hover:border-hs-border-strong'}`}
                  >
                    {/* The thumbnail is the picture's own file, so it cannot drift from what the wall paints. */}
                    <img src={tile.path} alt="" className="h-full w-full object-cover" />
                  </button>
                  <div className={`mt-0.5 truncate text-center text-[10px] leading-tight ${on ? 'text-hs-accent-hover' : 'text-hs-text-muted'}`}>
                    {tile.name}
                  </div>
                  {tile.note && <div className="text-center text-[10px] leading-tight text-hs-text-faint" data-testid="starter-picture-note">{tile.note}</div>}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
