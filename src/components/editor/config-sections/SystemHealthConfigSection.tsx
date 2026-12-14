'use client';

import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import Toggle from '@/components/ui/Toggle';
import LabeledSelect from '@/components/ui/LabeledSelect';
import LabeledField from '@/components/ui/LabeledField';
import SegmentedControl from '@/components/ui/SegmentedControl';
import SectionHeading from '@/components/ui/SectionHeading';
import FieldHint from '@/components/ui/FieldHint';
import ViewSelect from '@/components/editor/ViewSelect';
import { CHECKBOX_CLASS } from '@/components/ui/input-classes';
import { useModuleConfig } from '@/hooks/useModuleConfig';
import { useEditorStore } from '@/stores/editor-store';
import { useTranslate } from '@/i18n';
import { findMainDisplay } from '@/lib/display-filter';
import type {
  DisplayNode,
  ModuleInstance,
  SystemHealthConfig,
  SystemHealthExtra,
  SystemHealthReading,
  SystemHealthView,
} from '@/types/config';

// A stable fallback for the store selector: a literal `?? []` inside it would
// mint a new array per snapshot and re-render forever.
const EMPTY_DISPLAYS: DisplayNode[] = [];

const VIEWS: readonly SystemHealthView[] = ['gauge', 'compact', 'tiles', 'chart', 'displays', 'thermometer', 'list', 'face', 'hours', 'number'];
const EXTRAS: readonly SystemHealthExtra[] = ['temperature', 'busy', 'memory', 'storage', 'power', 'uptime'];
const DEFAULT_EXTRAS: SystemHealthExtra[] = ['busy', 'memory', 'storage', 'power', 'uptime'];

/** What each view draws from the settings, so the panel offers only what changes it. */
const USES: Record<SystemHealthView, { computer: boolean; reading: readonly SystemHealthReading[] | null; extras: boolean; trend: 'withOff' | 'noOff' | null }> = {
  gauge: { computer: true, reading: ['temperature', 'busy', 'memory', 'storage'], extras: true, trend: 'withOff' },
  compact: { computer: true, reading: ['temperature', 'busy', 'memory', 'storage'], extras: true, trend: null },
  tiles: { computer: true, reading: ['temperature', 'busy', 'memory', 'storage'], extras: true, trend: null },
  chart: { computer: true, reading: ['temperature', 'busy', 'memory'], extras: false, trend: 'noOff' },
  displays: { computer: false, reading: null, extras: false, trend: null },
  thermometer: { computer: true, reading: null, extras: false, trend: null },
  list: { computer: true, reading: ['temperature', 'busy', 'memory', 'storage'], extras: true, trend: 'withOff' },
  face: { computer: true, reading: null, extras: false, trend: null },
  hours: { computer: true, reading: null, extras: false, trend: null },
  number: { computer: true, reading: ['temperature', 'busy', 'memory', 'storage'], extras: false, trend: null },
};

/**
 * Two columns of checkboxes while every label fits in one, else a single
 * column, so a long word ("Arbeitsspeicher") is never cut by the panel's
 * edge. Each label is measured at its own width, which the number of columns
 * does not change, so the choice never undoes itself. `labels` changes with
 * the words (and is blank while the grid is not drawn), which measures again.
 */
function useTwoColumnsIfTheyFit(labels: string): [RefObject<HTMLDivElement | null>, boolean] {
  const ref = useRef<HTMLDivElement>(null);
  const [two, setTwo] = useState(true);
  useLayoutEffect(() => {
    const grid = ref.current;
    if (!grid) return;
    const measure = () => {
      const gap = parseFloat(getComputedStyle(grid).columnGap) || 0;
      const column = (grid.clientWidth - gap) / 2;
      const widest = Math.max(0, ...Array.from(grid.children, (el) => (el as HTMLElement).offsetWidth));
      setTwo(grid.clientWidth === 0 || widest <= column);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    // A late font changes a label's width without changing the grid's.
    const observer = new ResizeObserver(measure);
    observer.observe(grid);
    for (const el of Array.from(grid.children)) observer.observe(el);
    return () => observer.disconnect();
  }, [labels]);
  return [ref, two];
}

export function SystemHealthConfigSection({ mod, screenId }: { mod: ModuleInstance; screenId: string }) {
  const { config: c, set } = useModuleConfig<Partial<SystemHealthConfig>>(mod, screenId);
  const t = useTranslate('editor');
  const displays = useEditorStore((s) => s.config?.displays ?? EMPTY_DISPLAYS);
  const selectedDisplayId = useEditorStore((s) => s.selectedDisplayId);
  const weatherUnits = useEditorStore((s) => s.config?.settings?.weather?.units);
  const k = (key: string) => `configSections.system-health.${key}`;

  const view: SystemHealthView = VIEWS.includes(c.view as SystemHealthView) ? (c.view as SystemHealthView) : 'gauge';
  const uses = USES[view];
  const reading: SystemHealthReading = c.reading ?? 'temperature';
  const extras = c.extras ?? DEFAULT_EXTRAS;
  const trend = c.trend ?? '6h';

  // The Computer box is for a hub with displays set up; with none there is one computer.
  const showComputer = uses.computer && displays.length > 0;
  const computerValue = c.computer === 'display' && c.displayId ? `display:${c.displayId}` : c.computer === 'hub' ? 'hub' : 'self';
  const computerOptions = [
    { value: 'self', label: t(k('computers.self')) },
    { value: 'hub', label: t(k('computers.hub')) },
    ...displays.map((d) => ({ value: `display:${d.id}`, label: d.name })),
  ];
  const edited = displays.find((d) => d.id === selectedDisplayId);
  const editedIsHub = !!edited && findMainDisplay(displays)?.id === edited.id;
  const computerHint = computerValue === 'self' && edited
    ? t(editedIsHub ? k('computerHintHub') : k('computerHintOwn'), { name: edited.name })
    : undefined;

  // A reading the view cannot draw falls back to its first; show that one picked.
  const readingChoices = uses.reading ?? [];
  const shownReading = readingChoices.includes(reading) ? reading : readingChoices[0];

  const extraChoices = EXTRAS.filter((x) => x !== shownReading);
  // Blank while the view has no extras, so the grid is measured when it appears.
  const [extrasRef, extrasInTwo] = useTwoColumnsIfTheyFit(uses.extras ? extraChoices.map((x) => t(k(`readings.${x}`))).join('|') : '');

  const toggleExtra = (extra: SystemHealthExtra) => {
    const next = extras.includes(extra) ? extras.filter((x) => x !== extra) : EXTRAS.filter((x) => x === extra || extras.includes(x));
    set({ extras: next });
  };

  const unitAuto = t(k('units.auto'), { unit: weatherUnits === 'metric' ? '°C' : '°F' });

  return (
    <>
      <ViewSelect
        value={view}
        onChange={(v) => set({ view: v })}
        options={VIEWS.map((v) => ({ value: v, label: t(k(`views.${v}`)) }))}
      />
      {view === 'displays' && <FieldHint>{t(k('displaysHint'))}</FieldHint>}
      {view === 'face' && <FieldHint>{t(k('faceHint'))}</FieldHint>}
      {view === 'number' && <FieldHint>{t(k('numberHint'))}</FieldHint>}

      {(showComputer || uses.reading || uses.extras) && <SectionHeading>{t(k('sections.shows'))}</SectionHeading>}
      {showComputer && (
        <LabeledSelect
          label={t(k('computer'))}
          value={computerValue}
          onChange={(v) => {
            if (v === 'self' || v === 'hub') set({ computer: v, displayId: undefined });
            else set({ computer: 'display', displayId: v.slice('display:'.length) });
          }}
          options={computerOptions}
          hint={computerHint}
        />
      )}
      {uses.reading && shownReading && (
        <LabeledSelect
          label={t(k('reading'))}
          value={shownReading}
          onChange={(v) => set({ reading: v })}
          options={readingChoices.map((r) => ({ value: r, label: t(k(`readings.${r}`)) }))}
        />
      )}
      {uses.extras && (
        <div className="flex flex-col gap-1">
          <span className="text-xs text-hs-text-muted">{t(k('alsoShow'))}</span>
          <div ref={extrasRef} className={`grid ${extrasInTwo ? 'grid-cols-2' : 'grid-cols-1'} gap-x-3 gap-y-1.5 mt-0.5`}>
            {extraChoices.map((extra) => (
              <label key={extra} className="flex items-center gap-2 w-max cursor-pointer text-sm text-hs-text-body">
                <input
                  type="checkbox"
                  className={CHECKBOX_CLASS}
                  checked={extras.includes(extra)}
                  onChange={() => toggleExtra(extra)}
                  data-testid={`system-health-extra-${extra}`}
                />
                {t(k(`readings.${extra}`))}
              </label>
            ))}
          </div>
          <FieldHint>{t(k(`alsoShowHints.${view}`))}</FieldHint>
        </div>
      )}

      <SectionHeading>{t(k('sections.details'))}</SectionHeading>
      <LabeledSelect
        label={t(k('temperatureUnit'))}
        value={c.temperatureUnit ?? 'auto'}
        onChange={(v) => set({ temperatureUnit: v === 'auto' ? undefined : v })}
        options={[
          { value: 'auto', label: unitAuto },
          { value: 'celsius', label: t(k('units.celsius')) },
          { value: 'fahrenheit', label: t(k('units.fahrenheit')) },
        ]}
      />
      {uses.trend && (
        <LabeledField label={t(k('trend'))} as="div">
          <SegmentedControl
            label={t(k('trend'))}
            value={uses.trend === 'noOff' && trend === 'off' ? '24h' : trend}
            onChange={(v) => set({ trend: v })}
            options={[
              { value: '6h' as const, label: t(k('trends.6h')) },
              { value: '24h' as const, label: t(k('trends.24h')) },
              ...(uses.trend === 'withOff' ? [{ value: 'off' as const, label: t(k('trends.off')) }] : []),
            ]}
          />
        </LabeledField>
      )}
      <Toggle
        label={t(k('onlyWhenAttention'))}
        description={t(k('onlyWhenAttentionHint'))}
        checked={!!c.onlyWhenAttention}
        onChange={(v) => set({ onlyWhenAttention: v })}
      />
    </>
  );
}
