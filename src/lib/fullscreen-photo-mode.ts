/**
 * The one definition of a fullscreen-photo module's mode. A `file` key that
 * is present, even as an empty string, means single-photo mode (the editor
 * writes `''` when the user switches to it and has not picked yet); only an
 * absent key means the folder slideshow. The renderer, the editor's config
 * section and the media usage scan all ask this, so they cannot disagree
 * about whether a folder is being shown.
 */
export function isSinglePhotoMode(config: { file?: unknown }): boolean {
  return config.file !== undefined;
}

export type PhotoMode = 'slideshow' | 'single' | 'collage';

/**
 * Which of its three modes a fullscreen-photo module is in. A chosen single
 * photo wins over `collage`, so a config that somehow carries both shows the
 * one picture the household picked.
 */
export function photoMode(config: { file?: unknown; collage?: unknown }): PhotoMode {
  if (isSinglePhotoMode(config)) return 'single';
  return config.collage === true ? 'collage' : 'slideshow';
}

/** The config keys that put a fullscreen-photo module in a mode, for the editor's Mode choice. */
export function photoModePatch(mode: PhotoMode): { file: string | undefined; collage: true | undefined } {
  return { file: mode === 'single' ? '' : undefined, collage: mode === 'collage' ? true : undefined };
}
