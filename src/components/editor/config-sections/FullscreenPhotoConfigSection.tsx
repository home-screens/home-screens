'use client';

import { useState } from 'react';
import { photoMode, photoModePatch, type PhotoMode } from '@/lib/fullscreen-photo-mode';
import { COLLAGE_COUNT, COLLAGE_EVERY_MS, COLLAGE_TILT, collageSettings } from '@/lib/photo-collage';
import { COLLAGE_SCALE, COLLAGE_SPOT_SIZE, collageScale, isArrangedCollage, scatteredSpots, withSpotChanged, withSpotMoved } from '@/lib/collage-places';
import { MAX_CARD_TILT } from '@/lib/picture-frame';
import { useEditorStore } from '@/stores/editor-store';
import { useArrangingCollage, useCollageArrangeStore } from '@/stores/collage-arrange-store';
import { moduleCollageSpots } from '@/components/editor/CollageArrangeProvider';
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
import type { ModuleInstance, FullscreenPhotoConfig, FullscreenPhotoTransition, CollageBackground, CollageChange, CollageLayout, CollageSpacing, CollageSpot, CollageSpotShape } from '@/types/config';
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
  const LAYOUT_OPTIONS: { value: CollageLayout; label: string }[] = [
    { value: 'scattered', label: t('configSections.fullscreen-photo.collageLayoutScattered') },
    { value: 'arranged', label: t('configSections.fullscreen-photo.collageLayoutArranged') },
  ];
  const SHAPE_OPTIONS: { value: CollageSpotShape; label: string }[] = [
    { value: 'photo', label: t('configSections.fullscreen-photo.collageSpotShapePhoto') },
    { value: 'tall', label: t('configSections.fullscreen-photo.collageSpotShapeTall') },
    { value: 'wide', label: t('configSections.fullscreen-photo.collageSpotShapeWide') },
    { value: 'square', label: t('configSections.fullscreen-photo.collageSpotShapeSquare') },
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
  // A collage arranged by hand: its places, and the one chosen on the canvas while they are being arranged.
  const arranged = isCollage && isArrangedCollage(c);
  const arranging = useArrangingCollage(mod.id, useEditorStore((s) => s.selectedModuleId)) && arranged;
  const pickedSlot = useCollageArrangeStore((s) => s.slot);
  const spots = arranged ? moduleCollageSpots(mod) : [];
  const picked: CollageSpot | undefined = arranging && pickedSlot !== null ? spots[pickedSlot] : undefined;
  const changeSpot = (change: Partial<CollageSpot>) => {
    if (pickedSlot !== null) set({ collageSpots: withSpotChanged(spots, pickedSlot, change) });
  };
  const scatterAgain = () => set({
    collageSpots: scatteredSpots(collage.count, { w: mod.size.w, h: mod.size.h }, collage, Date.now() % 100_000),
  });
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
            label={t('configSections.fullscreen-photo.collageLayout')}
            value={arranged ? 'arranged' : 'scattered'}
            onChange={(v) => {
              if (v !== 'arranged') useCollageArrangeStore.getState().stop();
              // The first time, the places start from a scatter and are saved, so what is on the canvas is what gets moved.
              set(v === 'arranged'
                ? { collageLayout: 'arranged', collageSpots: c.collageSpots ?? scatteredSpots(collage.count, { w: mod.size.w, h: mod.size.h }, collage) }
                : { collageLayout: undefined });
            }}
            options={LAYOUT_OPTIONS}
            hint={t(arranged ? 'configSections.fullscreen-photo.collageLayoutArrangedHint' : 'configSections.fullscreen-photo.collageLayoutScatteredHint')}
          />
          {arranged ? (
            <>
              <Slider
                label={t('configSections.fullscreen-photo.collageScale')}
                value={Math.round(collageScale(c) * 100)}
                min={COLLAGE_SCALE.min}
                max={COLLAGE_SCALE.max}
                step={5}
                displayValue={`${Math.round(collageScale(c) * 100)}%`}
                onChange={(v) => set({ collageScale: v === COLLAGE_SCALE.fallback ? undefined : v })}
                hint={t('configSections.fullscreen-photo.collageScaleHint')}
              />
              <div data-testid="collage-arrange-card" className="flex flex-col gap-2 rounded-md border border-hs-border-strong bg-hs-card p-2.5">
                {!arranging ? (
                  <>
                    <Button variant="primary" size="sm" onClick={() => useCollageArrangeStore.getState().start(mod.id)}>
                      {t('configSections.fullscreen-photo.collageArrange')}
                    </Button>
                    <span className="text-[11px] text-hs-text-faint">{t('configSections.fullscreen-photo.collageArrangeHint')}</span>
                    <button type="button" className="self-start text-[11px] text-hs-accent-hover hover:underline" onClick={scatterAgain}>
                      {t('configSections.fullscreen-photo.collageArrangeAgain')}
                    </button>
                  </>
                ) : (
                  <>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-hs-text-primary">
                        {picked && pickedSlot !== null
                          ? t('configSections.fullscreen-photo.collageSpotName', { number: pickedSlot + 1 })
                          : t('configSections.fullscreen-photo.collageArranging')}
                      </span>
                      <Button size="sm" variant="primary" onClick={() => useCollageArrangeStore.getState().stop()}>
                        {t('configSections.fullscreen-photo.collageArrangeDone')}
                      </Button>
                    </div>
                    {!picked ? (
                      <span className="text-[11px] text-hs-text-faint">{t('configSections.fullscreen-photo.collageArrangingHint')}</span>
                    ) : (
                      <>
                        <Slider
                          label={t('configSections.fullscreen-photo.collageSpotSize')}
                          value={Math.round(picked.size * 100)}
                          min={COLLAGE_SPOT_SIZE.min * 100}
                          max={COLLAGE_SPOT_SIZE.max * 100}
                          displayValue={`${Math.round(picked.size * 100)}%`}
                          onChange={(v) => changeSpot({ size: v / 100 })}
                        />
                        <LabeledSelect
                          label={t('configSections.fullscreen-photo.collageSpotShape')}
                          value={picked.shape ?? 'photo'}
                          onChange={(v) => changeSpot({ shape: v as CollageSpotShape })}
                          options={SHAPE_OPTIONS}
                          hint={t((picked.shape ?? 'photo') === 'photo'
                            ? 'configSections.fullscreen-photo.collageSpotShapePhotoHint'
                            : 'configSections.fullscreen-photo.collageSpotShapeFixedHint')}
                        />
                        <Slider
                          label={t('configSections.pictureFrame.tilt')}
                          value={picked.tilt}
                          min={-MAX_CARD_TILT}
                          max={MAX_CARD_TILT}
                          displayValue={`${picked.tilt}°`}
                          onChange={(v) => changeSpot({ tilt: v })}
                        />
                        <div className="flex gap-2">
                          <Button size="sm" className="flex-1" onClick={() => pickedSlot !== null && set({ collageSpots: withSpotMoved(spots, pickedSlot, 'front') })}>
                            {t('configSections.fullscreen-photo.collageSpotFront')}
                          </Button>
                          <Button size="sm" className="flex-1" onClick={() => pickedSlot !== null && set({ collageSpots: withSpotMoved(spots, pickedSlot, 'back') })}>
                            {t('configSections.fullscreen-photo.collageSpotBack')}
                          </Button>
                        </div>
                      </>
                    )}
                  </>
                )}
              </div>
            </>
          ) : (
            <LabeledSelect
              label={t('configSections.fullscreen-photo.collageSpacing')}
              value={collage.spacing}
              onChange={(v) => set({ collageSpacing: v })}
              options={SPACING_OPTIONS}
              hint={t('configSections.fullscreen-photo.collageSpacingHint')}
            />
          )}
          <LabeledSelect
            label={t('configSections.fullscreen-photo.collageBackground')}
            value={collage.background}
            onChange={(v) => set({ collageBackground: v })}
            options={BACKGROUND_OPTIONS}
          />
          {!arranged && (
            <Slider
              label={t('configSections.pictureFrame.tilt')}
              value={collage.tilt}
              min={COLLAGE_TILT.min}
              max={COLLAGE_TILT.max}
              displayValue={t('configSections.fullscreen-photo.collageTiltUpTo', { degrees: collage.tilt })}
              onChange={(v) => set({ collageTilt: v })}
            />
          )}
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
