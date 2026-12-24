import { FULLSCREEN_THEMES } from '@/lib/fullscreen-themes';
import { tOrFallback, type TranslateFn } from '@/i18n';

/**
 * What a full-screen look is called in the editor's language. `t` reads the
 * `editor` dictionary. Only the saved id is fixed: "Mist" is a fine name in
 * English and a rude one in German.
 */
export function fullscreenThemeName(themeId: string, t: TranslateFn): string {
  const theme = FULLSCREEN_THEMES.find((th) => th.id === themeId);
  return theme ? tOrFallback(t, `settings.defaultDisplayPage.themeNames.${theme.id}`, theme.name) : themeId;
}
