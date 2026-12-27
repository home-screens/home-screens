'use client';

import LabeledSelect from '@/components/ui/LabeledSelect';
import LabeledInput from '@/components/ui/LabeledInput';
import Slider from '@/components/ui/Slider';
import { useTranslate } from '@/i18n';
import { MAX_CARD_TILT, cardTilt, pictureFrame } from '@/lib/picture-frame';
import type { PictureFrame } from '@/types/config';

/** The frames a picture can have, in the editor's words. */
export function usePictureFrameOptions(): { value: PictureFrame; label: string }[] {
  const t = useTranslate('editor');
  return [
    { value: 'none', label: t('configSections.pictureFrame.frameNone') },
    { value: 'border', label: t('configSections.pictureFrame.frameBorder') },
    { value: 'polaroid', label: t('configSections.pictureFrame.framePolaroid') },
  ];
}

interface PictureFrameFieldsProps {
  value: { frame?: PictureFrame; tilt?: number; caption?: string };
  onChange: (patch: { frame?: PictureFrame; tilt?: number; caption?: string }) => void;
  /** Offer a caption under a Polaroid: for a card with one picture, not one whose pictures change. */
  caption?: boolean;
}

/**
 * Frame and Tilt for a picture card (Image, Photo Slideshow), and the
 * caption a single picture's Polaroid can carry. Landing back on the
 * default clears the key, so an untouched card saves nothing new.
 */
export default function PictureFrameFields({ value, onChange, caption = false }: PictureFrameFieldsProps) {
  const t = useTranslate('editor');
  const frame = pictureFrame(value.frame);
  const tilt = cardTilt(value.tilt);
  return (
    <>
      <LabeledSelect
        label={t('configSections.pictureFrame.frame')}
        value={frame}
        onChange={(v) => onChange({ frame: v === 'none' ? undefined : v })}
        options={usePictureFrameOptions()}
      />
      {caption && frame === 'polaroid' && (
        <LabeledInput
          label={t('configSections.pictureFrame.caption')}
          value={value.caption ?? ''}
          onChange={(v) => onChange({ caption: v || undefined })}
          hint={t('configSections.pictureFrame.captionHint')}
        />
      )}
      <Slider
        label={t('configSections.pictureFrame.tilt')}
        value={tilt}
        min={-MAX_CARD_TILT}
        max={MAX_CARD_TILT}
        displayValue={`${tilt}°`}
        onChange={(v) => onChange({ tilt: v === 0 ? undefined : v })}
        hint={tilt !== 0 ? t('configSections.pictureFrame.tiltHint') : undefined}
      />
    </>
  );
}
