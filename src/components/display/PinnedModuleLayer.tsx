'use client';

import { memo, useMemo, type CSSProperties } from 'react';
import type { Screen } from '@/types/config';
import type { DisplaySettings } from './useLiveConfig';
import { getLocation } from '@/lib/location';
import { toDisplaySource, type SharedDisplayData } from '@/lib/module-props';
import ModuleMount from './ModuleMount';
import { collectConditionSourceKeys, passesModuleGates, type ScheduleClock } from '@/lib/schedule';
import { collectPinnedModules, type PinnedModule } from '@/lib/pinned-modules';
import { useSharedStateKeys } from '@/hooks/useSharedStateKeys';
import { usePluginStore } from '@/stores/plugin-store';
import { useCanvasScaleMode } from '@/hooks/useCanvasScaleMode';
import { canvasScaleStyle } from '@/lib/canvas-scale';
interface PinnedModuleLayerProps {
  /** The display's screens; the layer picks the flagged modules itself. */
  screens: Screen[];
  settings: DisplaySettings;
  sharedData: SharedDisplayData;
  now: ScheduleClock;
  displayW: number;
  displayH: number;
  scale: number;
  /** The canvas's centring offsets, so a pinned module lands where its home screen would draw it. */
  offsetTop: number;
  offsetLeft: number;
  /** The urgent-alert push the canvas carries (`'none'` when no bar is up). */
  transform: string;
  /** True while the wall is asleep: keep the layout, stop drawing (see canvasAsleep in ScreenRotator). */
  hidden?: boolean;
  availableDisplays?: Array<{ id: string; name: string }>;
  displayId?: string;
}

/**
 * The modules flagged "Show on every screen" that show right now (their
 * schedules and conditions pass). The layer draws these, and the back chip
 * of an opened screen keeps clear of them.
 */
export function useShowingPinnedModules(screens: Screen[], now: ScheduleClock): PinnedModule[] {
  const pinned = useMemo(() => collectPinnedModules(screens), [screens]);
  const conditionKeys = useMemo(() => collectConditionSourceKeys(pinned.map((p) => p.mod)), [pinned]);
  const states = useSharedStateKeys(conditionKeys);
  return useMemo(
    () => pinned.filter((p) => passesModuleGates(p.mod, now, states)),
    [pinned, now, states],
  );
}

/**
 * Draws the modules flagged "Show on every screen" once, in a layer above
 * the rotating canvas, so they neither remount when the screen changes nor
 * move with the screen transition. Mirrors the canvas's geometry exactly
 * (same offsets, same zoom, same alert push); the container passes the
 * pointer through so swipes and taps between pinned modules still reach the
 * screen, and only the module boxes themselves take it.
 *
 * Page background requests from a pinned module are ignored on purpose: no
 * PageBackgroundProvider wraps this layer, so the no-op default context
 * swallows them. The screen underneath owns its background.
 *
 * Memoized like BackgroundProviderLayer: the rotator re-renders at least
 * once a minute and on every shared-state publish it subscribes to.
 */
const PinnedModuleLayer = memo(function PinnedModuleLayer({
  screens, settings, sharedData, now, displayW, displayH, scale, offsetTop, offsetLeft, transform, hidden = false, availableDisplays = [], displayId,
}: PinnedModuleLayerProps) {
  // A pinned plugin module resolves through getModuleComponent, which only
  // knows a plugin once its bundle has registered. The memo would otherwise
  // leave the placeholder up until something else re-rendered the layer.
  usePluginStore((s) => s.plugins.size);
  const scaleMode = useCanvasScaleMode();
  const showing = useShowingPinnedModules(screens, now);
  const location = getLocation(settings);

  if (showing.length === 0) return null;

  const outer: CSSProperties = {
    position: 'absolute',
    top: 0, right: 0, bottom: 0, left: 0,
    paddingTop: offsetTop,
    paddingLeft: offsetLeft,
    boxSizing: 'border-box',
    transform,
    transformOrigin: 'top center',
    transition: 'transform 300ms ease',
    pointerEvents: 'none',
    contentVisibility: hidden ? 'hidden' : undefined,
  };

  return (
    <div data-testid="pinned-layer" data-asleep={hidden ? '' : undefined} style={outer}>
      <div
        // Captured apart from `root` by the View Transitions API while the
        // screen slides, zooms, turns or blurs (`[data-pinned-layer]` in
        // globals.css), so that runs under this layer while it holds still.
        // Only then: a named layer would keep a pinned card's frosted glass
        // from blurring the screen under it. A fade needs no name, since
        // nothing under the layer moves.
        data-pinned-layer=""
        style={{
          width: displayW,
          height: displayH,
          position: 'relative',
          // Scaled the way ScreenRenderer's canvas is, by the same helper.
          ...canvasScaleStyle(scale, scaleMode, { w: displayW, h: displayH }),
          isolation: 'isolate',
        }}
      >
        {showing.map(({ mod, screenId }) => (
          <ModuleMount
            key={mod.id}
            mod={mod}
            pinned
            source={toDisplaySource(settings, location, sharedData, availableDisplays, {
              renderDisplayId: displayId,
              screenId,
            })}
            box={{
              position: 'absolute',
              left: mod.position.x,
              top: mod.position.y,
              width: mod.size.w,
              height: mod.size.h,
              zIndex: mod.zIndex,
              pointerEvents: 'auto',
            }}
          />
        ))}
      </div>
    </div>
  );
});

export default PinnedModuleLayer;
