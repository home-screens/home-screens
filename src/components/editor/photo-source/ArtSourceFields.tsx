'use client';

import { useMemo, useState, type ReactNode } from 'react';
import { X } from 'lucide-react';
import LabeledField from '@/components/ui/LabeledField';
import LabeledInput from '@/components/ui/LabeledInput';
import LabeledSelect from '@/components/ui/LabeledSelect';
import Toggle from '@/components/ui/Toggle';
import { INPUT_CLASS } from '@/components/ui/input-classes';
import { useEditorData } from '@/hooks/useEditorData';
import { useSettledValue } from '@/hooks/useSettledValue';
import { useTranslate } from '@/i18n';
import { getActiveDimensions } from '@/lib/editor-multi-display';
import { normalizeArtHidden } from '@/lib/art-hidden';
import { useEditorStore } from '@/stores/editor-store';
import {
  ART_FRAMES, ART_GENRES, ART_LABELS, ART_ORIENTATIONS, ART_SHAPES, ART_SIZES, ART_WALLS, ART_YEAR_MAX, ART_YEAR_MIN, DEFAULT_ART_LABEL,
  PHOTO_SOURCE_MEDIA_PATH, artArtists, artNumber, photoSourceParams, type ArtShape, type PhotoSourceUse,
} from '@/lib/photo-source';
import { ART_FRAME_COLORS, ART_MAT_COLORS, ART_WALL_COLORS, artHanging, artMats, matFillsScreen } from '@/lib/art-presentation';
import type { ArtGenre, MediaListItem, PhotoSource } from '@/types/config';
import PreviewStrip from './PreviewStrip';
import ArtSwatches from './ArtSwatches';
import CheckboxList from './CheckboxList';
import FieldHint from '@/components/ui/FieldHint';

type Art = Extract<PhotoSource, { kind: 'art' }>;

const shapeOf = (tolerance: number | undefined): ArtShape => (tolerance === undefined ? 'any' : (['loose', 'medium', 'strict'] as const)
  .reduce((best, id) => (Math.abs(ART_SHAPES[id] - tolerance) < Math.abs(ART_SHAPES[best] - tolerance) ? id : best)));

const FILTERS = {
  genre: ['genres'],
  period: ['fromYear', 'toYear'],
  artist: ['artist'],
  orientation: ['orientation'],
} as const satisfies Record<string, ReadonlyArray<keyof Art>>;
type Filter = keyof typeof FILTERS;

/** Fewer matches than this and the wall would show the same few paintings over and over. */
const FEW_MATCHES = 20;

/** The square for "from the painting": no one colour, so a soft blend stands in for it. */
const FROM_PAINTING = 'linear-gradient(135deg, #b9bfbf, #c9c2ab)';
/** The square for "soft blur": a smudge of a picture. */
const SOFT_BLUR = 'radial-gradient(circle at 35% 40%, #b0803f, #44546a 55%, #222a33)';

const yearOf = (value: string) => (value.trim() === '' ? undefined : artNumber(Number(value), ART_YEAR_MIN, ART_YEAR_MAX));

export default function ArtSourceFields({ use, source, onChange }: {
  use: PhotoSourceUse;
  source: Art;
  onChange: (source: PhotoSource) => void;
}) {
  const t = useTranslate('editor');
  const set = (patch: Partial<Art>) => onChange(Object.fromEntries(
    Object.entries({ ...source, ...patch }).filter(([, value]) => value !== undefined && value !== ''),
  ) as Art);
  const [added, setAdded] = useState<Filter[]>([]);
  const offered = Object.keys(FILTERS) as Filter[];
  const shown = offered.filter((filter) => added.includes(filter) || FILTERS[filter].some((field) => source[field] !== undefined));
  const remaining = offered.filter((filter) => !shown.includes(filter));
  const hanging = artHanging(source);
  const { size, frame, mat, wall } = hanging;
  const fills = size === 'fill';
  const filterLabel = (filter: Filter) => t(`photoSources.art.${filter}`);
  const remove = (filter: Filter) => {
    setAdded(added.filter((f) => f !== filter));
    set(Object.fromEntries(FILTERS[filter].map((field) => [field, undefined])));
  };

  const settled = useSettledValue(useMemo(() => {
    const params = photoSourceParams(source);
    params.set('count', '4');
    return params.toString();
  }, [source]), 600);
  const { config, selectedDisplayId, updateSettings } = useEditorStore();
  const hiddenCount = normalizeArtHidden(config?.settings.artHidden).length;
  const screen = config ? getActiveDimensions(config, selectedDisplayId) : null;
  // A background's count keeps to the screen-shape filter, which needs the screen's size.
  const shaped = use === 'background' && screen ? `&w=${screen.width}&h=${screen.height}` : '';
  // With no mat the label is a card on the wall, where there is room for one (`artLayout` decides per painting, on any
  // screen), so the hint says both. A bare painting as large as fits has its card in the corner, where there always is.
  const cardOnWall = !fills && mat === 'none' && (frame !== 'none' || size === 'room');
  const shape = shapeOf(source.aspectTolerance);
  const tall = !!screen && screen.height > screen.width;
  const shapeHint = shape !== 'any' ? undefined : t(`photoSources.art.shapeHints.${fills ? (tall ? 'fillTall' : 'fillWide') : tall ? 'tall' : 'wide'}`);
  const { data: counted } = useEditorData<{ count: number; shapes?: Record<ArtShape, number> }>(`${PHOTO_SOURCE_MEDIA_PATH}?${settled}&info=count${shaped}`);
  const { data: previewData } = useEditorData<MediaListItem[]>(`${PHOTO_SOURCE_MEDIA_PATH}?${settled}`);

  const field = (filter: Filter): ReactNode => {
    switch (filter) {
      case 'period':
        return (
          <LabeledField label={t('photoSources.art.period')} as="div">
            <div className="flex items-center gap-2">
              <input
                type="number" aria-label={t('photoSources.art.fromYear')} placeholder={t('photoSources.art.fromYear')} className={INPUT_CLASS}
                min={ART_YEAR_MIN} max={ART_YEAR_MAX} step={10} value={source.fromYear ?? ''}
                onChange={(e) => set({ fromYear: yearOf(e.target.value) })}
              />
              <input
                type="number" aria-label={t('photoSources.art.toYear')} placeholder={t('photoSources.art.toYear')} className={INPUT_CLASS}
                min={ART_YEAR_MIN} max={ART_YEAR_MAX} step={10} value={source.toYear ?? ''}
                onChange={(e) => set({ toYear: yearOf(e.target.value) })}
              />
            </div>
          </LabeledField>
        );
      case 'genre':
        return (
          <LabeledField label={t('photoSources.art.genre')} as="div">
            <CheckboxList
              options={ART_GENRES.map((value) => ({ id: value, label: t(`photoSources.art.genres.${value}`) }))}
              selected={source.genres ?? []}
              onChange={(ids) => {
                // Unticking the last one means any subject; the list stays, since another is usually ticked next.
                if (ids.length === 0 && !added.includes('genre')) setAdded([...added, 'genre']);
                set({ genres: ids.length > 0 ? ids as ArtGenre[] : undefined });
              }}
              emptyLabel=""
              testId="art-subjects"
            />
          </LabeledField>
        );
      case 'artist':
        return (
          <LabeledInput
            label={t('photoSources.art.artist')}
            value={source.artist ?? ''}
            placeholder={t('photoSources.art.artistPlaceholder')}
            onChange={(artist) => set({ artist })}
          />
        );
      case 'orientation':
        return (
          <LabeledSelect
            label={t('photoSources.art.orientation')}
            value={source.orientation ?? 'any'}
            onChange={(orientation) => set({ orientation: orientation === 'any' ? undefined : orientation })}
            options={ART_ORIENTATIONS.map((value) => ({ value, label: t(`photoSources.art.orientations.${value}`) }))}
          />
        );
    }
  };

  return (
    <>
      {shown.map((filter) => (
        <div key={filter} className={`flex gap-1 ${filter === 'genre' ? 'items-start' : 'items-end'}`} data-testid={`art-filter-${filter}`}>
          <div className="min-w-0 flex-1">{field(filter)}</div>
          <button
            type="button"
            onClick={() => remove(filter)}
            aria-label={t('photoSources.art.removeFilter', { filter: filterLabel(filter) })}
            className={`${filter === 'genre' ? 'mt-5' : 'mb-1'} rounded p-1 text-hs-text-faint hover:text-hs-text-body`}
          >
            <X size={14} />
          </button>
        </div>
      ))}
      {remaining.length > 0 && (
        <LabeledSelect
          label={t('photoSources.art.filters')}
          value=""
          onChange={(filter) => filter && setAdded([...added, filter as Filter])}
          options={[{ value: '', label: t('photoSources.art.addFilter') }, ...remaining.map((filter) => ({ value: filter, label: filterLabel(filter) }))]}
        />
      )}
      {counted && counted.count > 0 && (
        <FieldHint data-testid="art-count">{t('photoSources.art.matchCount', { count: counted.count })}</FieldHint>
      )}
      {counted && counted.count > 0 && counted.count < FEW_MATCHES && (
        <p className="text-[10px] text-hs-warning-ink" data-testid="art-few">{t('photoSources.art.fewMatches')}</p>
      )}
      {counted && counted.count === 0 && (
        <p className="text-[10px] text-hs-warning-ink" data-testid="art-none">{t('photoSources.art.noMatches')}</p>
      )}
      {counted && counted.count === 0 && artArtists(source.artist).length > 0 && (
        <FieldHint data-testid="art-none-why">{t('photoSources.art.noArtistMatches')}</FieldHint>
      )}
      {hiddenCount > 0 && (
        <FieldHint data-testid="art-hidden">
          {t('photoSources.art.hiddenCount', { count: hiddenCount })}{' '}
          <button type="button" className="text-hs-accent-hover underline" onClick={() => updateSettings({ artHidden: undefined })}>{t('photoSources.art.hiddenShow')}</button>
        </FieldHint>
      )}
      <PreviewStrip urls={(previewData ?? []).map((item) => item.url)} />
      {use === 'background' && (
        <>
          <LabeledSelect
            label={t('photoSources.art.size')}
            value={size}
            onChange={(next) => set({ size: next === 'room' ? undefined : next })}
            options={ART_SIZES.map((value) => ({ value, label: t(`photoSources.art.sizes.${value}`) }))}
          />
          <LabeledSelect
            label={t('photoSources.art.shape')}
            value={shape}
            onChange={(id) => set({ aspectTolerance: ART_SHAPES[id] })}
            options={(Object.keys(ART_SHAPES) as ArtShape[]).map((id) => {
              const label = t(`photoSources.art.shapes.${id}`);
              return { value: id, label: counted?.shapes ? t('photoSources.art.shapeCount', { shape: label, count: counted.shapes[id] }) : label };
            })}
            hint={shapeHint}
            hintTestId="art-shape-hint"
          />
          {!fills && (
            <ArtSwatches
              label={t('photoSources.art.frame')}
              testId="art-frame"
              value={frame}
              // A mat colour the new choice does not offer goes back to the default.
              onChange={(next) => set({ frame: next === 'black' ? undefined : next, ...(source.mat && !artMats(next).includes(source.mat) ? { mat: undefined } : {}) })}
              options={ART_FRAMES.map((value) => ({
                value,
                label: t(`photoSources.art.frames.${value}`),
                paint: value === 'none' ? 'transparent' : ART_FRAME_COLORS[value],
                empty: value === 'none',
              }))}
            />
          )}
          {!fills && (
            <ArtSwatches
              label={t('photoSources.art.mat')}
              testId="art-mat"
              columns={4}
              value={mat}
              onChange={(next) => set({ mat: next === 'cream' ? undefined : next })}
              options={artMats(frame).map((value) => ({
                value,
                label: t(`photoSources.art.mats.${value}`),
                paint: value === 'painting' ? FROM_PAINTING : value === 'none' ? 'transparent' : ART_MAT_COLORS[value],
                empty: value === 'none',
              }))}
              hint={matFillsScreen(hanging) ? t('photoSources.art.matFills') : undefined}
            />
          )}
          {!fills && !matFillsScreen(hanging) && (
            <ArtSwatches
              label={t('photoSources.art.behind')}
              testId="art-wall"
              columns={4}
              value={wall}
              onChange={(next) => set({ wall: next === 'charcoal' ? undefined : next })}
              options={ART_WALLS.map((value) => ({
                value,
                label: t(`photoSources.art.walls.${value}`),
                paint: value === 'painting' ? FROM_PAINTING : value === 'blur' ? SOFT_BLUR : ART_WALL_COLORS[value],
              }))}
            />
          )}
          <div>
            <LabeledSelect
              label={t('photoSources.art.label')}
              value={source.label ?? DEFAULT_ART_LABEL}
              onChange={(label) => set({ label: label === DEFAULT_ART_LABEL ? undefined : label })}
              options={ART_LABELS.map((value) => ({ value, label: t(`photoSources.art.labels.${value}`) }))}
              hint={t(cardOnWall ? 'photoSources.art.labelNoMat' : 'photoSources.art.labelHint')}
              hintTestId="art-label-hint"
            />
          </div>
          {!fills && (frame !== 'none' || mat !== 'none') && (
            <Toggle label={t('photoSources.art.texture')} checked={source.texture !== false} onChange={(on) => set({ texture: on ? undefined : false })} />
          )}
          {fills && (
            <div>
              <Toggle
                label={t('photoSources.art.drift')}
                checked={!!source.drift}
                onChange={(on) => set({ drift: on || undefined })}
                description={t('photoSources.art.driftHint')}
              />
            </div>
          )}
        </>
      )}
      <FieldHint>
        {t(use === 'background' ? 'photoSources.art.backgroundInfo' : 'photoSources.art.streamInfo')}
      </FieldHint>
    </>
  );
}
