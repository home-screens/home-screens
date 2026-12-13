'use client';

import type { ReactNode } from 'react';
import { EyeOff } from 'lucide-react';
import { useFormattingLocale, useTranslate } from '@/i18n';
import { useFetchData } from '@/hooks/useFetchData';
import { useEpochMinute } from '@/hooks/useEpochMinute';
import { useHouseholdTimeFormat } from '@/hooks/useHouseholdTimeFormat';
import { systemHealthUrl } from '@/lib/fetch-keys';
import { TEXT_OPACITY } from '@/lib/constants';
import { withAlpha } from '@/lib/hex-color';
import {
  HEALTH_REFRESH_MS,
  needsAttention,
  resolveTemperatureUnit,
  trendHours,
  type HealthAnswer,
} from '@/lib/system-health';
import type { ModuleStyle, SystemHealthConfig, SystemHealthExtra, SystemHealthReading, SystemHealthView, TimeFormat } from '@/types/config';
import ModuleWrapper from '../ModuleWrapper';
import { moduleGate } from '../ModuleStates';
import { useModuleSurface } from '../module-surface';
import { useHealthModel } from './health-model';
import { HealthMessage, toneColor, type HealthClock } from './parts';
import { noticeFor, type HealthSettings } from './view-support';
import { GaugeMessage, GaugeView } from './GaugeView';
import { CompactView, NumberView } from './SmallViews';
import { TilesView } from './TilesView';
import { ListView } from './ListView';
import { ChartView, HoursView } from './ChartViews';
import { FaceView, ThermometerView } from './PictureViews';
import { DisplaysView } from './DisplaysView';

interface SystemHealthModuleProps {
  config: Partial<SystemHealthConfig>;
  style: ModuleStyle;
  /** The household's weather units, which a card's degrees follow unless it picks its own. */
  units?: 'metric' | 'imperial';
  /** The wall's own display, or the one the editor is editing; absent with no displays set up. */
  ownDisplayId?: string;
  timezone?: string;
  timeFormat?: TimeFormat;
}

const VIEWS: readonly SystemHealthView[] = ['gauge', 'compact', 'tiles', 'chart', 'displays', 'thermometer', 'list', 'face', 'hours', 'number'];
const READINGS: readonly SystemHealthReading[] = ['temperature', 'busy', 'memory', 'storage'];
const EXTRAS: readonly SystemHealthExtra[] = ['temperature', 'busy', 'memory', 'storage', 'power', 'uptime'];

/** The card's settings with anything missing or unknown put back to its default. */
function settingsOf(config: Partial<SystemHealthConfig>): HealthSettings {
  const view = VIEWS.includes(config.view as SystemHealthView) ? (config.view as SystemHealthView) : 'gauge';
  const reading = READINGS.includes(config.reading as SystemHealthReading) ? (config.reading as SystemHealthReading) : 'temperature';
  const extras = Array.isArray(config.extras) ? config.extras.filter((x) => EXTRAS.includes(x)) : ['busy', 'memory', 'storage', 'power', 'uptime'] as SystemHealthExtra[];
  return { view, reading, extras, trendHours: trendHours(config.trend) };
}

/** How many hours of trend a view draws: the line's own setting, or a whole day for the views that are a day. */
function historyFor(settings: HealthSettings): 0 | 6 | 24 {
  switch (settings.view) {
    case 'gauge':
    case 'list':
      return settings.trendHours;
    case 'chart':
      return settings.trendHours || 24;
    case 'thermometer':
    case 'hours':
      return 24;
    default:
      return 0;
  }
}

export default function SystemHealthModule({ config, style, units, ownDisplayId, timezone, timeFormat }: SystemHealthModuleProps) {
  const t = useTranslate('modules');
  const locale = useFormattingLocale();
  const surface = useModuleSurface();
  const clockFormat = useHouseholdTimeFormat(timeFormat);
  const minute = useEpochMinute(true);
  const settings = settingsOf(config);
  const unit = resolveTemperatureUnit(config.temperatureUnit, units);
  const model = useHealthModel(unit);
  const computer = config.computer === 'hub' ? 'hub' : config.computer === 'display' && config.displayId ? 'display' : 'self';
  const url = systemHealthUrl({
    computer,
    id: config.displayId,
    display: ownDisplayId,
    history: historyFor(settings),
    all: settings.view === 'displays',
  });
  const [data, error] = useFetchData<HealthAnswer>(url, HEALTH_REFRESH_MS);

  const gate = moduleGate({ style, data, error, loadingMessage: t('system-health.loading') });
  if (gate || !data) return gate;

  const clock: HealthClock = { timezone, timeFormat: clockFormat, locale, nowMs: minute * 60_000 };
  const fontPx = style.fontSize ?? 16;
  const inEditor = surface === 'editor';

  // "Only when something needs a look": nothing on the wall while all is
  // well; the editor keeps it, faded, so it can still be placed and styled.
  const watched = settings.view === 'displays' ? (data.displays ?? []) : [data.computer];
  const allWell = !watched.some((c) => needsAttention(c));
  if (config.onlyWhenAttention && allWell && !inEditor) return null;

  let body: ReactNode;
  let wash: string | null = null;
  if (settings.view === 'displays') {
    body = <DisplaysView displays={data.displays ?? [data.computer]} model={model} clock={clock} fontPx={fontPx} />;
  } else if (data.computer.freshness === 'none' || !data.computer.readings) {
    const message = computer === 'self' ? t('system-health.noReadingsSelf') : t('system-health.noReadingsNamed', { name: model.nameOf(data.computer) });
    body = settings.view === 'gauge'
      ? <GaugeMessage reading={settings.reading} aside={model.nameOf(data.computer)} message={message} model={model} />
      : <HealthMessage testId="system-health-no-readings">{message}</HealthMessage>;
  } else {
    const props = { computer: data.computer, readings: data.computer.readings, history: data.history ?? [], settings, model, clock, fontPx };
    const notice = noticeFor(data.computer, settings.extras, model);
    if (notice?.tone === 'hot') wash = toneColor('hot');
    switch (settings.view) {
      case 'compact': body = <CompactView {...props} />; break;
      case 'tiles': body = <TilesView {...props} />; break;
      case 'chart': body = <ChartView {...props} />; break;
      case 'thermometer': body = <ThermometerView {...props} />; break;
      case 'list': body = <ListView {...props} />; break;
      case 'face': body = <FaceView {...props} />; break;
      case 'hours': body = <HoursView {...props} />; break;
      case 'number': body = <NumberView {...props} />; break;
      default: body = <GaugeView {...props} />;
    }
  }

  const fadedInEditor = config.onlyWhenAttention && allWell && inEditor;
  return (
    <ModuleWrapper
      style={style}
      underlay={wash ? (
        <div aria-hidden="true" className="pointer-events-none absolute inset-0" style={{ zIndex: -1, background: `radial-gradient(90% 55% at 50% 100%, ${withAlpha(wash, 0.16)}, transparent 70%)` }} />
      ) : undefined}
    >
      <div className="relative h-full w-full flex flex-col" data-testid="system-health" data-view={settings.view}>
        <div className="flex-1 min-h-0 flex flex-col" style={{ opacity: fadedInEditor ? 0.4 : 1 }}>{body}</div>
        {fadedInEditor && (
          <div
            data-testid="system-health-hidden-note"
            className="absolute flex items-center justify-center"
            style={{ left: 0, right: 0, bottom: 0, gap: '0.4em', fontSize: '0.72em', opacity: TEXT_OPACITY.heading }}
          >
            <EyeOff size="1.1em" aria-hidden="true" />
            {t('system-health.hiddenWhileWell')}
          </div>
        )}
      </div>
    </ModuleWrapper>
  );
}
