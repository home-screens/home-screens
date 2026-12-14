'use client';

import { useEffect, useId, type ComponentType } from 'react';
import type { CountdownConfig, CountdownView, ModuleStyle } from '@/types/config';
import { usePageBackground } from '@/contexts/PageBackgroundContext';
import { useScaledFontSize } from '@/hooks/useScaledFontSize';
import { useRealClock } from '@/hooks/useTZClock';
import { useTranslate } from '@/i18n';
import ModuleWrapper from '../ModuleWrapper';
import { ModuleEmptyState } from '../ModuleStates';
import { DayArtLayer } from '@/components/modules/shared/DayArtLayer';
import { pictureCanFillScreen, placedPicture } from '@/components/editor/countdown-picture-rules';
import { innerRadius } from '@/lib/inner-radius';
import { countdownPicturePlacement, countdownTickMs, processEvents } from './countdown-utils';
import CountdownAllView from './CountdownAllView';
import CountdownNextView from './CountdownNextView';
import type { CountdownViewProps } from './types';

const VIEW_COMPONENTS: Record<CountdownView, ComponentType<CountdownViewProps>> = {
  all: CountdownAllView,
  next: CountdownNextView,
};

interface CountdownModuleProps {
  config: CountdownConfig;
  style: ModuleStyle;
  timezone?: string;
  /** Drawn on every screen (`buildModuleProps`), where its picture cannot fill the screen. */
  onEveryScreen?: boolean;
}

export default function CountdownModule({ config, style, timezone, onEveryScreen }: CountdownModuleProps) {
  // The shared ticking clock, so the server's render instant is what the
  // countdown hydrates with and the mount tick patches whatever moved. A
  // precision without seconds only changes on the minute, so it ticks there.
  const now = useRealClock(countdownTickMs(config.precision ?? 'auto'));
  const moduleId = useId();
  const scale = config.scale ?? 1;
  const basePx = 28 * scale;
  const view = config.view ?? 'all';
  const { register, unregister } = usePageBackground();
  const t = useTranslate('modules');

  const events = processEvents(
    config.events,
    config.showPastEvents ?? false,
    timezone,
    config.stayUntilEndOfDay ?? false,
    now,
  );

  // Register this module's background with the page context.
  // Split into two effects: mount/unmount handles Map key lifetime,
  // update handles value changes in place (preserving insertion order).
  // Only the next event's picture shows. It fills the page, sits behind the
  // card, or is not registered at all, as the placement rule decides. On
  // every screen it can only sit behind the card.
  const canFillScreen = pictureCanFillScreen({ showOnEveryScreen: onEveryScreen });
  const next = events[0] ? placedPicture(events[0], canFillScreen) : undefined;
  const placement = countdownPicturePlacement(next);
  const activeBackground = placement === 'screen' && next?.backgroundImage ? next.backgroundImage : null;
  useEffect(() => {
    register(moduleId, null);
    return () => unregister(moduleId);
  }, [moduleId, register, unregister]);
  useEffect(() => {
    register(moduleId, activeBackground);
  }, [moduleId, activeBackground, register]);

  const ViewComponent = VIEW_COMPONENTS[view] ?? CountdownAllView;
  const { containerRef, scaledFontSize } = useScaledFontSize(style, 0.06);

  if (events.length === 0) {
    return <ModuleEmptyState style={style} type="countdown" message={t('countdown.noEvents')} />;
  }

  // Behind the countdown means behind the event the picture belongs to: the
  // whole card when it shows that one event, that event's own rows when the
  // card lists them all.
  const art = placement === 'card' ? next : undefined;
  const listsAll = ViewComponent === CountdownAllView;

  return (
    <ModuleWrapper style={style} underlay={art && !listsAll ? <DayArtLayer decor={art} radius={innerRadius(style.borderRadius, style.borderWidth ?? 0)} /> : undefined}>
      <div ref={containerRef} className="flex flex-col h-full overflow-hidden" style={{ fontSize: `${scaledFontSize}px` }}>
        <ViewComponent events={events} config={config} scale={scale} basePx={basePx} textPx={scaledFontSize} art={listsAll ? art : undefined} />
      </div>
    </ModuleWrapper>
  );
}
