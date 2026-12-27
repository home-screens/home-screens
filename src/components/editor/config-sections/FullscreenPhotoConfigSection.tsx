'use client';

import { useState } from 'react';
import { photoMode, photoModePatch, type PhotoMode } from '@/lib/fullscreen-photo-mode';
import { COLLAGE_COUNT, COLLAGE_EVERY_MS, COLLAGE_TILT, collageSettings } from '@/lib/photo-collage';
import { usePictureFrameOptions } from './PictureFrameFields';
import { photoThemeTokens, inheritedPhotoTheme, defaultClockBackdrop, collageClockBackdrop, autoClockBackdropColor } from '@/lib/fullscreen-photo-theme';
import { useActiveFullscreenTheme } from '@/hooks/useFullscreenThemeTokens';
import ColorPicker from '@/components/ui/ColorPicker';
import Slider from '@/components/ui/Slider';
import Toggle from '@/components/ui/Toggle';
import Button from '@/components/ui/Button';
import LabeledSelect from '@/components/ui/LabeledSelect';
import FullscreenThemeSelect from './FullscreenThemeSelect';
import { useModuleConfig } from '@/hooks/useModuleConfig';
import { useTranslate } from '@/i18n';
import type { ModuleInstance, FullscreenPhotoConfig, FullscreenPhotoTransition, CollageBackground, CollageChange, CollageSpacing } from '@/types/config';
import PhoneSurfaceLinks from '@/components/editor/PhoneSurfaceLinks';
import PicturePicker from '@/components/editor/picture-picker/PicturePicker';
import PhotoSourceFields from '@/components/editor/photo-source/PhotoSourceFields';
import { pictureDisplayName, tileThumbnailUrl } from '@/lib/media-paths';
import { libraryFileFromServeUrl } from '@/lib/library-client';
import { useObjectFitOptions } from './option-hooks';

type Config = Partial<FullscreenPhotoConfig>;

export function FullscreenPhotoConfigSection({ mod, screenId }: { mod: ModuleInstance; screenId: string }) {
  const t = useTranslate('editor');

  const MODE_OPTIONS = [
    { value: 'slideshow', label: t('configSections.fullscreen-photo.modeSlideshow') },
    { value: 'single', label: t('configSections.fullscreen-photo.modeSingle') },
    { value: 'collage', label: t('configSections.fullscreen-photo.modeCollage') },
  ] as const;

  // The collage's choices, each in its own words (no counted plurals to get wrong in ten languages).
  const EVERY_LABELS = ['every1m', 'every5m', 'every15m', 'every30m', 'every1h', 'every3h', 'every12h', 'every1d'] as const;
  const EVERY_OPTIONS = COLLAGE_EVERY_MS.map((ms, i) => ({ value: String(ms), label: t(`configSections.fullscreen-photo.${EVERY_LABELS[i]}`) }));
  const CHANGE_OPTIONS: { value: CollageChange; label: string }[] = [
    { value: 'all', label: t('configSections.fullscreen-photo.collageChangeAll') },
    { value: 'one', label: t('configSections.fullscreen-photo.collageChangeOne') },
  ];
  const SPACING_OPTIONS: { value: CollageSpacing; label: string }[] = [
    { value: 'piled', label: t('configSections.fullscreen-photo.collageSpacingPiled') },
    { value: 'spread', label: t('configSections.fullscreen-photo.collageSpacingSpread') },
  ];
  const BACKGROUND_OPTIONS: { value: CollageBackground; label: string }[] = [
    { value: 'theme', label: t('configSections.fullscreen-photo.collageBackgroundTheme') },
    { value: 'cork', label: t('configSections.fullscreen-photo.collageBackgroundCork') },
    { value: 'cork-fine', label: t('configSections.fullscreen-photo.collageBackgroundCorkFine') },
    { value: 'cork-chunky', label: t('configSections.fullscreen-photo.collageBackgroundCorkChunky') },
  ];
  const FRAME_OPTIONS = usePictureFrameOptions();

  const TRANSITION_OPTIONS: { value: FullscreenPhotoTransition; label: string }[] = [
    { value: 'fade', label: t('configSections.fullscreen-photo.transitionFade') },
    { value: 'slide', label: t('configSections.fullscreen-photo.transitionSlide') },
    { value: 'zoom', label: t('configSections.fullscreen-photo.transitionZoom') },
    { value: 'none', label: t('configSections.fullscreen-photo.transitionNone') },
  ];

  const OBJECT_FIT_OPTIONS = useObjectFitOptions();

  const { config: c, set } = useModuleConfig<Config>(mod, screenId);
  const [showPhotoPicker, setShowPhotoPicker] = useState(false);
  const mode = photoMode(c);
  const isSinglePhoto = mode === 'single';
  const isCollage = mode === 'collage';
  // What the wall draws for whatever is unset, so each control starts where the collage is.
  const collage = collageSettings(c);
  const everyMs = COLLAGE_EVERY_MS.reduce((best, ms) => (Math.abs(ms - collage.everyMs) < Math.abs(best - collage.everyMs) ? ms : best), COLLAGE_EVERY_MS[0]);

  const showClock = c.showClock ?? true;
  // Unset draws the backdrop's own color and strength, so both controls start
  // there, and landing back on either clears its field so a later theme or
  // color change still moves it. The theme resolves the way the canvas
  // preview resolves it.
  const activeFullscreenTheme = useActiveFullscreenTheme();
  const photoTheme = photoThemeTokens(c.theme, activeFullscreenTheme);
  const autoBackdropColor = autoClockBackdropColor(photoTheme);
  // A collage on a dark backdrop starts more solid than a slideshow: see collageClockBackdrop.
  const themeBackdrop = (isCollage ? collageClockBackdrop : defaultClockBackdrop)(photoTheme, c.clockBackdropColor);
  const clockBackdrop = c.clockBackdrop ?? themeBackdrop;

  return (
    <>
      {/* Theme Override */}
      <FullscreenThemeSelect
        value={c.theme}
        onChange={(theme) => set({ theme })}
        defaultOptionKey={inheritedPhotoTheme(activeFullscreenTheme).fromSettings
          ? 'configSections.fullscreen-photo.themeDefault'
          : 'configSections.fullscreen-photo.themeDefaultMidnight'}
      />

      {/* Slideshow or one picture. A single picture can come from any
          source the Pictures & videos window offers, so the mode shows for every source. */}
      <LabeledSelect
        label={t('configSections.fullscreen-photo.mode')}
        value={mode}
        onChange={(v) => set(photoModePatch(v as PhotoMode))}
        options={MODE_OPTIONS}
      />

      {isSinglePhoto ? (
        <div>
          <span className="text-xs text-hs-text-muted">{t('configSections.fullscreen-photo.photo')}</span>
          <div className="flex gap-1.5 mt-1">
            <div className="flex-1 px-2 py-1 text-xs bg-hs-card border border-hs-border-strong rounded text-hs-text-secondary truncate">
              {c.file ? pictureDisplayName(libraryFileFromServeUrl(c.file) ?? c.file).replace(/\.[^.]+$/, '') : t('configSections.fullscreen-photo.noneSelected')}
            </div>
            <Button size="sm" onClick={() => setShowPhotoPicker(true)}>
              {t('configSections.fullscreen-photo.choose')}
            </Button>
          </div>
          {c.file && (
            <div className="mt-1.5">
              <img
                src={tileThumbnailUrl(c.file)}
                alt=""
                loading="lazy"
                className="w-full max-h-32 rounded object-cover border border-hs-border-strong"
              />
            </div>
          )}
        </div>
      ) : (
        <PhotoSourceFields use="stream" value={c} onChange={set} stillsOnly={isCollage} />
      )}

      {isCollage && (
        <>
          <Slider
            label={t('configSections.fullscreen-photo.collageCount')}
            value={collage.count}
            min={COLLAGE_COUNT.min}
            max={COLLAGE_COUNT.max}
            onChange={(v) => set({ collageCount: v })}
          />
          <LabeledSelect
            label={t('configSections.pictureFrame.frame')}
            value={collage.frame}
            onChange={(v) => set({ collageFrame: v })}
            options={FRAME_OPTIONS}
          />
          <LabeledSelect
            label={t('configSections.fullscreen-photo.collageSpacing')}
            value={collage.spacing}
            onChange={(v) => set({ collageSpacing: v })}
            options={SPACING_OPTIONS}
            hint={t('configSections.fullscreen-photo.collageSpacingHint')}
          />
          <LabeledSelect
            label={t('configSections.fullscreen-photo.collageBackground')}
            value={collage.background}
            onChange={(v) => set({ collageBackground: v })}
            options={BACKGROUND_OPTIONS}
          />
          <Slider
            label={t('configSections.pictureFrame.tilt')}
            value={collage.tilt}
            min={COLLAGE_TILT.min}
            max={COLLAGE_TILT.max}
            displayValue={t('configSections.fullscreen-photo.collageTiltUpTo', { degrees: collage.tilt })}
            onChange={(v) => set({ collageTilt: v })}
          />
          <LabeledSelect
            label={t('configSections.fullscreen-photo.collageEvery')}
            value={String(everyMs)}
            onChange={(v) => set({ collageEveryMs: Number(v) })}
            options={EVERY_OPTIONS}
            hint={t('configSections.fullscreen-photo.collageEveryHint')}
          />
          <LabeledSelect
            label={t('configSections.fullscreen-photo.collageChange')}
            value={collage.change}
            onChange={(v) => set({ collageChange: v })}
            options={CHANGE_OPTIONS}
          />
        </>
      )}

      {/* Slide interval, only for slideshow mode */}
      {mode === 'slideshow' && (
        <Slider
          label={t('configSections.fullscreen-photo.slideIntervalSeconds')}
          value={(c.intervalMs ?? 30000) / 1000}
          min={5}
          max={300}
          step={5}
          onChange={(v) => set({ intervalMs: v * 1000 })}
        />
      )}

      {/* Transition & Object fit row */}
      {!isCollage && (
      <div className="flex flex-col gap-3">
        {!isSinglePhoto && (
          <LabeledSelect
            label={t('configSections.fullscreen-photo.transition')}
            value={c.transition ?? 'fade'}
            onChange={(v) => set({ transition: v })}
            options={TRANSITION_OPTIONS}
            fieldClassName="flex-1"
          />
        )}
        <LabeledSelect
          label={t('common.objectFit')}
          value={c.objectFit ?? 'cover'}
          onChange={(v) => set({ objectFit: v })}
          options={OBJECT_FIT_OPTIONS}
          fieldClassName="flex-1"
        />
      </div>
      )}

      {/* Toggles */}
      {mode === 'slideshow' && (
        <Toggle
          label={t('configSections.fullscreen-photo.shuffleOrder')}
          checked={c.shuffle ?? false}
          onChange={(v) => set({ shuffle: v })}
        />
      )}
      {!isCollage && (
        <Toggle
          label={t('configSections.fullscreen-photo.kenBurnsEffect')}
          checked={c.kenBurns ?? false}
          onChange={(v) => set({ kenBurns: v })}
        />
      )}
      {!isSinglePhoto && (
        <div className="flex flex-col gap-1">
          <Toggle
            label={t('configSections.tapOnWall')}
            checked={c.interactive !== false}
            onChange={(v) => set({ interactive: v })}
            description={t(isCollage ? 'configSections.fullscreen-photo.interactiveHintCollage' : 'configSections.fullscreen-photo.interactiveHint')}
          />
        </div>
      )}
      <Toggle
        label={t('configSections.fullscreen-photo.showClockOverlay')}
        checked={showClock}
        onChange={(v) => set({ showClock: v })}
      />
      {showClock && (
        <>
          <Slider
            label={t('configSections.fullscreen-photo.clockBackground')}
            value={clockBackdrop}
            min={0}
            max={100}
            displayValue={`${clockBackdrop}%`}
            onChange={(v) => set({ clockBackdrop: v === themeBackdrop ? undefined : v })}
          />
          {/* Plain "Color", read as the Clock background's by sitting right
              under it: the picker row leaves its label about 95px beside the
              swatch, and "Clock Background Color" wrapped to three lines. */}
          <ColorPicker
            label={t('fields.color')}
            value={c.clockBackdropColor || autoBackdropColor}
            defaultValue={autoBackdropColor}
            resetLabel={t('common.resetToDefault')}
            onChange={(v) => set({ clockBackdropColor: v.toLowerCase() === autoBackdropColor ? undefined : v })}
          />
        </>
      )}

      <PhoneSurfaceLinks context="photos" />

      {showPhotoPicker && (
        <PicturePicker
          mode="pick-image"
          currentValue={c.file || undefined}
          onSelectImage={(serveUrl) => set({ file: serveUrl })}
          onClose={() => setShowPhotoPicker(false)}
        />
      )}
    </>
  );
}
