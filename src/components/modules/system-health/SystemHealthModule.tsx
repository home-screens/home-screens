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
import { clampLines } from '../shared/clampLines';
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
  let edge: string | null = null;
  if (settings.view === 'displays') {
    body = <DisplaysView displays={data.displays ?? [data.computer]} model={model} clock={clock} fontPx={fontPx} />;
  } else if (data.computer.freshness === 'none' || !data.computer.readings) {
    const message = computer === 'self' ? t('system-health.noReadingsSelf') : t('system-health.noReadingsNamed', { name: model.nameOf(data.computer) });
    // A Compact chip has room for a line or two: what to do, without the why
    // (a named computer's message is short already, and only gets smaller);
    // a smaller chip still, two words.
    const short = computer === 'self' ? t('system-health.noReadingsSelfShort') : message;
    body = settings.view === 'gauge'
      ? <GaugeMessage reading={settings.reading} aside={model.nameOf(data.computer)} message={message} short={short} tiny={t('system-health.noReadingsTiny')} bleedPx={style.padding} model={model} />
      // It fills the card, so it may use half the card's padding above and below.
      : <HealthMessage testId="system-health-no-readings" short={short} tiny={t('system-health.noReadingsTiny')} bleedPx={style.padding}>{message}</HealthMessage>;
  } else {
    const props = { computer: data.computer, readings: data.computer.readings, history: data.history ?? [], settings, model, clock, fontPx };
    const notice = noticeFor(data.computer, settings.extras, model, clock);
    if (notice?.tone === 'hot') edge = toneColor('hot');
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
  // A card with something to see to now is edged in red with a soft glow
  // inside it, as the mockup draws a too-hot gauge. The card's own border
  // stays (it is the grown-up's style, and the card clips anything drawn past
  // its padding), so the red line sits just inside it, on its inner curve.
  const edgeRadius = Math.max(0, style.borderRadius - (style.borderWidth ?? 0));
  return (
    <ModuleWrapper
      style={style}
      underlay={edge ? (
        <div
          aria-hidden="true"
          data-testid="system-health-edge"
          className="pointer-events-none absolute inset-0"
          style={{ zIndex: -1, borderRadius: edgeRadius, boxShadow: `inset 0 0 0 1px ${withAlpha(edge, 0.55)}, inset 0 0 1.75em ${withAlpha(edge, 0.16)}` }}
        />
      ) : undefined}
    >
      <div className="relative h-full w-full flex flex-col" data-testid="system-health" data-view={settings.view}>
        <div className="flex-1 min-h-0 flex flex-col" style={{ opacity: fadedInEditor ? 0.4 : 1 }}>{body}</div>
        {/* A line of its own under the view, which gives it the room, rather
            than over the view's own bottom line; two in a language that needs them. */}
        {fadedInEditor && (
          <div
            data-testid="system-health-hidden-note"
            className="flex items-center justify-center shrink-0"
            style={{ gap: '0.4em', fontSize: '0.72em', marginTop: '0.5em', opacity: TEXT_OPACITY.heading }}
          >
            <EyeOff size="1.1em" aria-hidden="true" className="shrink-0" />
            <span className="min-w-0" style={{ ...clampLines(2), lineHeight: 1.35, textAlign: 'center' }}>{t('system-health.hiddenWhileWell')}</span>
          </div>
        )}
      </div>
    </ModuleWrapper>
  );
}
