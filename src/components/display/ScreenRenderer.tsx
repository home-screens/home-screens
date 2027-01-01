'use client';

import { useMemo, useEffect } from 'react';
import type { Screen, ModuleInstance } from '@/types/config';
import type { DisplayDescriptor } from '@/lib/display-filter';
import OpenedScreenBackChip from './OpenedScreenBackChip';
import { BACK_CHIP_HOME, backChipClearPx, type BackChipPlace } from '@/lib/back-chip-place';
import { toDisplaySource, type SharedDisplayData } from '@/lib/module-props';
import ModuleMount from './ModuleMount';
import { passesModuleGates, collectConditionSourceKeys, type ScheduleClock } from '@/lib/schedule';
import { DISPLAY_BACKGROUND } from '@/lib/constants';
import { dayPartFor } from '@/lib/day-part';
import type { SharedStateEntry } from '@/lib/shared-state-types';
import { useSharedStateKeys } from '@/hooks/useSharedStateKeys';
import { useWallClock } from '@/hooks/useTZClock';
import { useCanvasScaleMode } from '@/hooks/useCanvasScaleMode';
import { canvasScaleStyle } from '@/lib/canvas-scale';
import type { DisplaySettings } from './useLiveConfig';

/**
 * Single source of truth for the renderer's module-visibility predicate.
 * Exported so `__tests__/ScreenRenderer.test.tsx` can verify the exact
 * contract used in production: the test cannot mirror a stale copy of
 * the filter expression.
 *
 * `backgroundProvider` instances are unconditionally excluded here: they are
 * background-ONLY and render solely inside BackgroundProviderLayer. So are
 * `showOnEveryScreen` instances, which PinnedModuleLayer draws once above
 * the rotating canvas; drawing them here too would double them on their home
 * screen and remount them on every rotation.
 */
export const isModuleRenderable = (
  mod: ModuleInstance,
  now: ScheduleClock,
  states: ReadonlyMap<string, SharedStateEntry>,
): boolean =>
  !mod.backgroundProvider &&
  !mod.showOnEveryScreen &&
  passesModuleGates(mod, now, states);
import { PageBackgroundProvider, usePageBackground } from '@/contexts/PageBackgroundContext';
import { eventBus } from '@/lib/event-bus';
import { getLocation } from '@/lib/location';
import BackgroundMediaLayer from '@/components/BackgroundMediaLayer';
import PhotoCredit from '@/components/modules/shared/PhotoCredit';
import { useBackgroundCaption } from '@/lib/background-caption-store';
import ArtLabel, { useArtLabelShown } from './ArtLabel';
import { useRotation } from './rotation-context';
import { labelClearOfDots } from '@/lib/art-presentation';
import { artModeActive, eveningLightActive } from '@/lib/screen-hours';
import { sunTimesFor } from '@/lib/weather/sun-times';
import { screenBackgroundSrc, type RotationAnswer } from '@/lib/screen-background';
import { displaySizedUrl } from '@/lib/media-paths';

interface ScreenRendererProps {
  screen: Screen;
  settings: DisplaySettings;
  rotatingBackground?: RotationAnswer;
  sharedData: SharedDisplayData;
  displayW: number;
  displayH: number;
  scale: number;
  /** Registered displays for display-control module target picker. Empty = single-display mode. */
  availableDisplays?: DisplayDescriptor[];
  /** Display id this page is rendering as: needed because the bare /display route
   *  renders its main display inline rather than redirecting, so the URL doesn't carry
   *  the id. The display-control module uses this to resolve `defaultTarget: 'self'`. */
  displayId?: string;
  /**
   * Set while this screen was opened by a button, a dock tile or a command
   * and will go back: the way back, drawn inside the frame so it scales with
   * the wall. `hidden` while an overlay holds the display.
   */
  openedBack?: { name: string | null; onBack: () => void; hidden: boolean; goesBackAt: number | null };
  /**
   * Where the back chip sits clear of the modules shown on every screen, and
   * which look it has (`backChipPlace`). Null draws no chip: the screen asked
   * for none and has another way out.
   */
  backChipPlace?: BackChipPlace | null;
}

export default function ScreenRenderer(props: ScreenRendererProps) {
  return (
    <PageBackgroundProvider>
      <ScreenRendererInner {...props} />
    </PageBackgroundProvider>
  );
}

function ScreenRendererInner({ screen, settings, rotatingBackground, sharedData, displayW, displayH, scale, availableDisplays = [], displayId, openedBack, backChipPlace }: ScreenRendererProps) {
  const { overrideBackground } = usePageBackground();
  // Not told: the wide bar in its usual place. Null: no chip at all.
  const backPlace = backChipPlace === undefined ? BACK_CHIP_HOME : backChipPlace;

  // Minute-resolution wall clock for module scheduling. The zone is the one
  // the host settings hand plugins too, so the hour and the zone named in the
  // event below always describe the same clock.
  const timezone = settings.timezone;
  const now = useWallClock(timezone);

  // Publish time period transitions to the event bus (fires at most 4x/day)
  const hour = Math.floor(now.minuteOfDay / 60);
  const timePeriod = dayPartFor(hour);
  useEffect(() => {
    eventBus.publish('time.period', {
      period: timePeriod,
      hour,
      timezone,
    });
    // `hour` is intentionally excluded: we only want to fire on period transitions,
    // not every hour. The closure captures the correct hour at each transition.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [timePeriod, timezone]);

  // Push-based subscription scoped to the keys this screen's conditions
  // actually reference: entity-driven visibility still flips the instant a
  // producer reports (the minute clock still drives time/day schedules), but
  // publishes to unreferenced keys no longer re-render the module tree, and
  // a screen with no visibility conditions never subscribes at all.
  const conditionKeys = useMemo(() => collectConditionSourceKeys(screen.modules), [screen.modules]);
  const states = useSharedStateKeys(conditionKeys);

  // Art mode: the screen's modules step aside and only the picture and its label show.
  const artMode = artModeActive(screen, now.minuteOfDay);
  const visibleModules = useMemo(
    () => (artMode ? [] : screen.modules.filter((mod) => isModuleRenderable(mod, now, states))),
    [screen.modules, now, states, artMode],
  );

  const canvas = { w: displayW, h: displayH };
  const scaleMode = useCanvasScaleMode();
  const caption = useBackgroundCaption(screen.id);
  const art = rotatingBackground ? caption?.art : undefined;
  const rotation = useRotation();
  const labelPlace = art ? labelClearOfDots(art, canvas, { width: rotation?.dotsWidth ?? 0, clear: rotation?.dotsClear ?? 0 }) : null;
  const labelShown = useArtLabelShown(art, rotatingBackground) && !!labelPlace;
  // Evening light, by the display's own clock; "sunset" needs the household's location.
  const location = getLocation(settings);
  const evening = useMemo(() => {
    if (!screen.eveningLight) return undefined;
    const sun = screen.eveningLight.from === 'sunset' && location ? sunTimesFor(new Date(), location.lat, location.lon, timezone) : null;
    return eveningLightActive(screen, now.minuteOfDay, sun?.sunset ? sun.sunsetHour * 60 : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- recomputed each minute the wall clock ticks
  }, [screen.eveningLight, now.minuteOfDay, now.isoDate, location?.lat, location?.lon, timezone]);
  // Module-requested override takes priority over screen background. A
  // library picture is asked for at the canvas size (see displaySizedUrl).
  const rawBackground = overrideBackground
    ? displaySizedUrl(overrideBackground, canvas)
    : screenBackgroundSrc(screen, rotatingBackground, canvas);

  // `renderDisplayId` is the authoritative render-as id: the URL alone is
  // unreliable, because the bare /display route renders a multi-display main
  // inline without redirecting. Which modules receive it, and which receive the
  // instance address, is declared in the registry (`rendersAsDisplay` /
  // `needsInstanceAddress`) and applied by `buildModuleProps`.
  const source = toDisplaySource(settings, getLocation(settings), sharedData, availableDisplays, {
    renderDisplayId: displayId,
    screenId: screen.id,
  });

  return (
    <div
      style={{
        width: displayW,
        height: displayH,
        position: 'relative',
        overflow: 'hidden',
        backgroundColor: DISPLAY_BACKGROUND,
        // zoom, not transform: scale(), wherever the browser handles zoom:
        // a transform creates an isolated compositing layer that blocks
        // backdrop-filter from sampling pixels behind it in Firefox
        // (FF Bug 1782876). See canvasScaleStyle for the browsers that
        // get a transform.
        ...canvasScaleStyle(scale, scaleMode, canvas),
        // zoom establishes no stacking context, so without this the module
        // zIndexes would compete with sibling display chrome (pagination
        // dots z-100, network indicator z-99) in ScreenRotator.
        isolation: 'isolate',
      }}
    >
      {/* Keyed by screen: a screen switch paints the new wall in its first frame
          under the View Transition; the crossfade is for a new picture on the
          same screen. */}
      <BackgroundMediaLayer key={screen.id} src={rawBackground} shade={screen.shade} effects={screen.effects} authenticate drift={!!art?.drift} evening={evening} />
      {art && labelPlace && <ArtLabel art={art} place={labelPlace} shown={labelShown} evening={evening === true} />}
      {caption && rotatingBackground && !labelShown && (
        <PhotoCredit item={{ url: '', type: 'image', credit: caption }} box={{ w: displayW, h: displayH }} />
      )}

      {visibleModules.map((mod) => {
        // While the back chip is drawn, a module that reaches the frame's
        // bottom gives up the strip the chip sits on, so a full-screen book
        // ends above the chip instead of under it.
        const clearBottom = openedBack ? displayH - backChipClearPx(backPlace) : displayH;
        const height = mod.position.y + mod.size.h > clearBottom
          ? Math.max(0, clearBottom - mod.position.y)
          : mod.size.h;
        return (
          <ModuleMount
            key={mod.id}
            mod={mod}
            source={source}
            box={{
              position: 'absolute',
              left: mod.position.x,
              top: mod.position.y,
              width: mod.size.w,
              height,
              zIndex: mod.zIndex,
            }}
          />
        );
      })}
      {openedBack && backPlace && (
        // The strip stays while an overlay is up (no black band under a
        // recipe card); only the chip steps aside.
        <OpenedScreenBackChip
          screen={screen}
          returnName={openedBack.name}
          settings={settings}
          onBack={openedBack.onBack}
          chipHidden={openedBack.hidden}
          goesBackAt={openedBack.goesBackAt}
          place={backPlace}
        />
      )}
    </div>
  );
}
