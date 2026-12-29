'use client';

import { useRef, useState } from 'react';
import type { FullscreenPhotoConfig, ModuleStyle, TimeFormat } from '@/types/config';
import { isSinglePhotoMode, photoMode } from '@/lib/fullscreen-photo-mode';
import { ClockOverlay, NoPhotosYet, photoListState } from './FullscreenPhotoParts';
import PhotoCollageView from './PhotoCollageView';
import { photoThemeTokens } from '@/lib/fullscreen-photo-theme';
import { useTranslate } from '@/i18n';
import { usePhotoList, DEFAULT_SLIDE_INTERVAL_MS } from '../shared/usePhotoList';
import { SlideImage, SlideLayer, KEN_BURNS_CSS } from '../shared/SlideImage';
import type { LayerIndex } from '../shared/useCrossfadeLayers';
import type { PictureBox } from '@/lib/media-paths';
import { normalizePhotoSource } from '@/lib/photo-source';
import PhotoCredit from '../shared/PhotoCredit';
import { PhotoControls, photoAlbumName } from '../shared/PhotoControls';
import { ModuleEmptyState, useSetupSentence } from '../ModuleStates';
import { FullscreenStateShell, fullscreenStateStyle } from '../shared/FullscreenStateShell';
import { useModuleSurface } from '../module-surface';

// ── Main component ───────────────────────────

export interface FullscreenPhotoModuleProps {
  config: FullscreenPhotoConfig;
  style: ModuleStyle;
  timezone?: string;
  fullscreenTheme?: string;
  /** Household 12/24 choice, threaded by buildModuleProps. */
  timeFormat?: TimeFormat;
  // Threaded by ScreenRenderer on real displays only; the editor preview gets
  // neither, so video slides show posters and rotate on the photo timer there.
  screenId?: string;
  moduleId?: string;
  /** The module's size in canvas pixels (registry `needsBoxSize`). */
  boxSize?: PictureBox;
}

/** The canvas the states are sized for until the box size is known: a portrait 1080p wall. */
const DEFAULT_CANVAS: PictureBox = { w: 1080, h: 1920 };

export default function FullscreenPhotoModule(props: FullscreenPhotoModuleProps) {
  // A collage keeps its own list, clock and controls, so it is its own
  // component: none of the slideshow's hooks run under it.
  return photoMode(props.config) === 'collage' ? <PhotoCollageView {...props} /> : <PhotoSlides {...props} />;
}

function PhotoSlides({ config, style, timezone, fullscreenTheme, timeFormat, screenId, moduleId, boxSize }: FullscreenPhotoModuleProps) {
  const t = useTranslate('modules');
  const tCore = useTranslate('core');
  const containerRef = useRef<HTMLDivElement>(null);
  const setupSentence = useSetupSentence();
  const surface = useModuleSurface();
  // The single picture that could not be loaded, so a new choice gets its own
  // try. Cleared when that picture paints after all: a read lost to a network
  // blip is tried again behind the sentence.
  const [failedFile, setFailedFile] = useState<string | null>(null);

  const isSinglePhoto = isSinglePhotoMode(config);
  const playVideos = !!(screenId && moduleId);
  // A config without the key shows the clock, as the registry places it and
  // as the editor's toggle reads it.
  const showClock = config.showClock ?? true;

  // The photo list (the same media route as photo-slideshow); none for a single photo.
  const { data, error, items, batch, advance, controls, position, sources, activeLayer, layerReady, layerFailed } = usePhotoList('fullscreen-photo', config, { moduleId, playVideos, single: isSinglePhoto });

  // Midnight when nothing is set, unlike the other full-screen modules: see
  // photoThemeTokens.
  const theme = photoThemeTokens(config.theme, fullscreenTheme);
  // Photos are edge to edge, so the theme paints the frame around them: the
  // empty/loading screens, the letterbox bars an `objectFit: contain` photo
  // leaves behind, and the clock overlay's backdrop and text.
  const themeGround = { backgroundColor: theme.bg, backgroundImage: theme.bgImage ?? 'none' };

  // The pre-content states sit on the theme ground at a canvas-relative type
  // size, as every full-screen module's do.
  const stateStyle = fullscreenStateStyle(style, theme, boxSize ?? DEFAULT_CANVAS);

  if (isSinglePhoto) {
    if (!config.file) {
      // Mode is set but no photo chosen yet: the placeholder every module
      // that has nothing set up shows.
      return (
        <FullscreenStateShell theme={theme} containerRef={containerRef}>
          <ModuleEmptyState style={stateStyle} type="fullscreen-photo" message={t('fullscreen-photo.noPhotoSelectedHint')} />
        </FullscreenStateShell>
      );
    }
    const file = config.file;
    const failed = failedFile === file;
    return (
      <div ref={containerRef} className="relative w-full h-full overflow-hidden" style={themeGround}>
        {config.kenBurns && <style>{KEN_BURNS_CSS}</style>}
        <SlideImage
          src={file}
          box={boxSize}
          active
          objectFit={config.objectFit}
          transition="none"
          fadeMs={0}
          kenBurns={config.kenBurns ?? false}
          onReady={() => setFailedFile((was) => (was === file ? null : was))}
          onFailed={() => setFailedFile(file)}
        />
        {failed && (
          // The file was deleted or cannot be read: say so instead of a bare
          // ground. Drawn over the picture's layer rather than in place of
          // it, because that layer is what keeps asking for the picture; with
          // it unmounted nothing was left to notice the picture had arrived.
          <div className="absolute inset-0 flex items-center justify-center" style={{ ...themeGround, color: theme.textSecondary, zIndex: 2 }}>
            <NoPhotosYet theme={theme} t={t} box={boxSize ?? DEFAULT_CANVAS} title={t('image.unavailable')} hint={t('fullscreen-photo.noPhotoSelectedHint')} />
          </div>
        )}
        {showClock && !failed && (
          <ClockOverlay theme={theme} box={boxSize ?? DEFAULT_CANVAS} backdrop={config} timezone={timezone} timeFormat={timeFormat} />
        )}
      </div>
    );
  }

  const listState = photoListState({
    data, error, empty: data !== null && items.length === 0, config, theme, style, box: boxSize ?? DEFAULT_CANVAS, t, setupSentence, surface, containerRef,
  });
  if (listState) return listState;

  // Cut (never animate) when either neighbor of the transition is a video:
  // a transition would run two decoders at once, which Pi hardware can't
  // afford; Ken Burns (a CSS transform on a decoding surface) is skipped too.
  const videoAdjacent = sources.some((s) => s?.type === 'video');
  const transition = videoAdjacent ? 'none' : config.transition;

  const live = { motion: config.livePhotos ?? 'once', slideMs: config.intervalMs ?? DEFAULT_SLIDE_INTERVAL_MS };

  const renderLayer = (layer: LayerIndex) => (
    <SlideLayer
      item={sources[layer]}
      box={boxSize}
      active={activeLayer === layer}
      objectFit={config.objectFit}
      transition={transition}
      fadeMs={1200}
      kenBurns={(config.kenBurns ?? false) && !videoAdjacent}
      layerIndex={layer}
      playVideos={playVideos}
      loopVideo={batch.length === 1}
      maxVideoDurationMs={config.maxVideoDurationMs}
      onEnded={advance}
      onReady={() => layerReady(layer)}
      onFailed={() => layerFailed(layer)}
      live={live}
    />
  );

  return (
    <div ref={containerRef} className="relative w-full h-full overflow-hidden" style={themeGround}>
      <style>{KEN_BURNS_CSS}</style>

      {/* Layer 0 */}
      {renderLayer(0)}
      {/* Layer 1 */}
      {renderLayer(1)}

      <PhotoCredit item={sources[activeLayer]} box={boxSize} corner={showClock ? 'top' : 'bottom'} />

      {/* Clock overlay */}
      {showClock && (
        <ClockOverlay theme={theme} box={boxSize ?? DEFAULT_CANVAS} backdrop={config} timezone={timezone} timeFormat={timeFormat} />
      )}

      {/* Back, pause and next for a finger, over the clock while they are up.
          No swipe of its own: the photo is the whole screen, so a sideways
          swipe still changes screens. */}
      <PhotoControls
        controls={controls}
        position={position}
        album={photoAlbumName(normalizePhotoSource(config.photoSource), tCore('library.mainFolder'))}
        box={boxSize ?? { w: 1080, h: 1920 }}
        enabled={playVideos && config.interactive !== false}
        ownSwipe={false}
      />
    </div>
  );
}
