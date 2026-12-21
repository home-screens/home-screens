'use client';

import type { BackButtonCorner, BackButtonLook, Screen, ScreenBackButton } from '@/types/config';
import SegmentedControl from '@/components/ui/SegmentedControl';
import FieldHint from '@/components/ui/FieldHint';
import Notice from '@/components/ui/Notice';

type TFunction = (key: string, values?: Record<string, string | number>) => string;

interface BackButtonFieldProps {
  screen: Pick<Screen, 'backButton'>;
  /** Whether the screen can be left with no back button drawn (`hasWayOutWithoutBack`). */
  hasWayOut: boolean;
  t: TFunction;
  /** The choice to save; undefined when it is the wide bar in its usual place. */
  onChange: (backButton: ScreenBackButton | undefined) => void;
}

const LOOKS: readonly BackButtonLook[] = ['banner', 'small', 'none'];
const LOOK_KEYS: Record<BackButtonLook, string> = {
  banner: 'screenSettings.backButtonBanner',
  small: 'screenSettings.backButtonSmall',
  none: 'screenSettings.backButtonNone',
};

/** The corners in reading order, with where each dot sits in the little picture of the screen. */
const CORNERS: ReadonlyArray<{ value: BackButtonCorner; labelKey: string; className: string }> = [
  { value: 'top-left', labelKey: 'screenSettings.backButtonCornerTopLeft', className: 'left-1.5 top-1.5' },
  { value: 'top-right', labelKey: 'screenSettings.backButtonCornerTopRight', className: 'right-1.5 top-1.5' },
  { value: 'bottom-left', labelKey: 'screenSettings.backButtonCornerBottomLeft', className: 'left-1.5 bottom-1.5' },
  { value: 'bottom-right', labelKey: 'screenSettings.backButtonCornerBottomRight', className: 'right-1.5 bottom-1.5' },
];

/** Only what differs from the wide bar at the bottom left is kept, so an untouched screen stores nothing. */
function withDefaultsDropped(look: BackButtonLook, corner: BackButtonCorner): ScreenBackButton | undefined {
  const next: ScreenBackButton = {};
  if (look !== 'banner') next.look = look;
  if (corner !== 'bottom-left') next.corner = corner;
  return next.look || next.corner ? next : undefined;
}

/**
 * How an opened screen's way back is drawn on the wall: the wide bar, a
 * small button in a corner, or none. Shown beside "Go back after" for a
 * screen that shows only when opened. The corner is remembered while another
 * look is chosen.
 */
export function BackButtonField({ screen, hasWayOut, t, onChange }: BackButtonFieldProps) {
  const look = screen.backButton?.look ?? 'banner';
  const corner = screen.backButton?.corner ?? 'bottom-left';
  const cornerLabel = t(CORNERS.find((c) => c.value === corner)!.labelKey);

  return (
    <div className="space-y-2" data-field-id="backButton">
      <span className="block text-xs text-hs-text-muted">
        {t('screenSettings.backButtonLabel')}
      </span>
      <SegmentedControl
        label={t('screenSettings.backButtonLabel')}
        value={look}
        onChange={(value) => onChange(withDefaultsDropped(value, corner))}
        options={LOOKS.map((value) => ({ value, label: t(LOOK_KEYS[value]), testId: `screen-back-look-${value}` }))}
      />
      {look === 'small' && (
        <>
          <div className="flex items-center gap-3">
            <div
              role="radiogroup"
              aria-label={t('screenSettings.backButtonCornerLabel')}
              className="relative h-14 w-24 shrink-0 rounded-md border border-hs-border-strong bg-hs-input"
            >
              {CORNERS.map((c) => (
                <button
                  key={c.value}
                  type="button"
                  role="radio"
                  aria-checked={corner === c.value}
                  aria-label={t(c.labelKey)}
                  title={t(c.labelKey)}
                  data-testid={`screen-back-corner-${c.value}`}
                  onClick={() => onChange(withDefaultsDropped(look, c.value))}
                  className={`absolute h-4 w-4 rounded-full border-2 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-hs-accent ${c.className} ${
                    corner === c.value ? 'border-hs-accent bg-hs-accent' : 'border-hs-text-faint hover:border-hs-text-muted'
                  }`}
                />
              ))}
            </div>
            <span className="text-xs text-hs-text-body">
              {t('screenSettings.backButtonCornerLabel')}: {cornerLabel}
            </span>
          </div>
          <FieldHint>{t('screenSettings.backButtonSmallHelp')}</FieldHint>
        </>
      )}
      {look === 'none' && (hasWayOut ? (
        <FieldHint data-testid="screen-back-none-help">{t('screenSettings.backButtonNoneHelp')}</FieldHint>
      ) : (
        <Notice tone="warning" testId="screen-back-none-stuck">
          {t('screenSettings.backButtonNoneStuck')}
        </Notice>
      ))}
    </div>
  );
}
