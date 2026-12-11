'use client';

import { useMemo } from 'react';
import { useEditorStore } from '@/stores/editor-store';
import { useModuleConfig } from '@/hooks/useModuleConfig';
import LabeledField from '@/components/ui/LabeledField';
import Toggle from '@/components/ui/Toggle';
import { INPUT_CLASS } from '@/components/editor/PropertyPanel';
import { useLocale, useTranslate, formatList } from '@/i18n';
import { getActiveScreens } from '@/lib/editor-multi-display';
import { displayDescriptors } from '@/lib/display-filter';
import { showsOnlyWhenOpened } from '@/lib/on-demand-screen';
import { dockGotoTarget, dockScreensOn, resolveDockButtons, toDockScreen } from '@/lib/screen-dock';
import { getModuleDefinition } from '@/lib/module-registry';
import { controlMetrics, dockCapacity, dockExtraTiles } from '@/components/modules/DisplayControlModule/metrics';
import { DEFAULT_MODULE_STYLE, type ModuleInstance, type DisplayControlConfig, type DisplayNode, type Screen } from '@/types/config';
import { DockButtonsList } from './DockButtonsList';
import FieldHint from '@/components/ui/FieldHint';

// A frozen module-level empty array so the Zustand selector below returns a
// referentially-stable value when no displays registry is configured
// (single-display mode). Defaulting to a fresh `[]` inside the selector would
// return a new reference every render, tripping useSyncExternalStore into an
// infinite render loop (React #185) the moment this section mounts.
const EMPTY_DISPLAYS: DisplayNode[] = [];
const EMPTY_SCREENS: Screen[] = [];

export function DisplayControlConfigSection({ mod, screenId }: { mod: ModuleInstance; screenId: string }) {
  const t = useTranslate('editor');
  const { config: c, set } = useModuleConfig<DisplayControlConfig>(mod, screenId);
  const displays = useEditorStore((s) => s.config?.displays ?? EMPTY_DISPLAYS);
  const config = useEditorStore((s) => s.config);
  const selectedDisplayId = useEditorStore((s) => s.selectedDisplayId);
  // The screens the dock can list: this display's own, in editor order.
  const displayScreens = useMemo(
    () => (config ? getActiveScreens(config, selectedDisplayId) : EMPTY_SCREENS),
    [config, selectedDisplayId],
  );

  const singleDisplay = displays.length === 0;
  const showPicker = c.allowRetargeting === true && !singleDisplay;
  const locale = useLocale();
  // Aimed at one other display, a dock button opens that display's screen of
  // the same name, and the wall fades the ones it has none for. Named here so
  // the faded tiles are not a mystery.
  const elsewhere = c.layout === 'dock' && !singleDisplay && c.defaultTarget !== 'self' && c.defaultTarget !== 'all' && c.defaultTarget !== selectedDisplayId
    ? displays.find((d) => d.id === c.defaultTarget)
    : undefined;
  const missingThere = useMemo(() => {
    if (!elsewhere) return [];
    const on = displayScreens.filter((s) => s.enabled !== false);
    const tiles = resolveDockButtons(c.dockButtons, on.filter((s) => !showsOnlyWhenOpened(s)).map(toDockScreen), on.map(toDockScreen));
    return dockScreensOn(tiles, displayDescriptors([elsewhere])[0].screens).filter((s) => s.unavailable).map(dockGotoTarget);
  }, [elsewhere, displayScreens, c.dockButtons]);
  // How many buttons the dock holds: the wall measures the module's padding
  // box, which is its size less the card's padding and border. A cardless
  // module (this one, by its registry entry) draws no card, so the box is
  // the whole module.
  const capacity = useMemo(() => {
    const cardless = getModuleDefinition(mod.type)?.cardless === true;
    const inset = cardless
      ? 0
      : (mod.style.padding ?? DEFAULT_MODULE_STYLE.padding) + (mod.style.borderWidth ?? DEFAULT_MODULE_STYLE.borderWidth);
    const w = Math.max(0, mod.size.w - inset * 2);
    const h = Math.max(0, mod.size.h - inset * 2);
    const pm = controlMetrics({ w, h, layout: 'bar', compact: c.compact === true, showPicker });
    const extras = dockExtraTiles({ dockExtras: c.dockExtras, showTimers: c.showTimers });
    return dockCapacity({ w, h, extras, pickerH: showPicker ? pm.pickerH + pm.gap : 0 });
  }, [mod.type, mod.size.w, mod.size.h, mod.style.padding, mod.style.borderWidth, c.compact, c.dockExtras, c.showTimers, showPicker]);

  // The dock and the panel both carry a Timers button.
  const timersToggle = (
    <>
      <Toggle
        label={t('configSections.display-control.showTimers')}
        checked={c.showTimers === true}
        onChange={(v) => set({ showTimers: v })}
        description={t('configSections.display-control.showTimersHint')}
      />
    </>
  );

  const LAYOUT_LABELS: Record<DisplayControlConfig['layout'], string> = {
    bar: t('configSections.display-control.layoutBar'),
    pad: t('configSections.display-control.layoutPad'),
    panel: t('configSections.display-control.layoutPanel'),
    nav: t('configSections.display-control.layoutNav'),
    dock: t('configSections.display-control.layoutDock'),
  };

  return (
    <div className="space-y-4">
      <div>
        <span className="text-xs text-hs-text-muted uppercase tracking-wider">{t('configSections.display-control.layout')}</span>
        <div className="grid grid-cols-2 gap-2 mt-1">
          {(['bar', 'pad', 'panel', 'nav', 'dock'] as const).map((opt) => (
            <button
              key={opt}
              type="button"
              onClick={() => set({ layout: opt })}
              className={`px-3 py-2 rounded-lg border text-sm transition-colors ${
                c.layout === opt
                  ? 'border-hs-accent bg-hs-accent-soft text-hs-accent-hover'
                  : 'border-hs-border-strong bg-hs-card text-hs-text-muted hover:text-hs-text-secondary'
              }`}
            >
              {LAYOUT_LABELS[opt]}
            </button>
          ))}
        </div>
      </div>

      {c.layout === 'dock' && (
        <>
          <FieldHint>
            {t('configSections.display-control.dockHint')}
          </FieldHint>
          <Toggle
            label={t('configSections.display-control.dockExtras')}
            checked={c.dockExtras === true}
            onChange={(v) => set({ dockExtras: v })}
          />
          {timersToggle}
          <DockButtonsList
            value={c.dockButtons}
            onChange={(dockButtons) => set({ dockButtons })}
            screens={displayScreens}
            capacity={capacity}
            compact={c.compact === true}
          />
        </>
      )}

      {c.layout === 'panel' && timersToggle}

      <Toggle
        label={t('configSections.display-control.compact')}
        checked={c.compact === true}
        onChange={(v) => set({ compact: v })}
      />

      <LabeledField label={t('configSections.display-control.defaultTarget')}>
        <select
          value={c.defaultTarget}
          onChange={(e) => set({ defaultTarget: e.target.value })}
          disabled={singleDisplay}
          className={INPUT_CLASS}
        >
          <option value="self">{t('configSections.display-control.targetSelf')}</option>
          {!singleDisplay && <option value="all">{t('configSections.display-control.targetAll')}</option>}
          {displays.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name.trim() || d.id}
            </option>
          ))}
        </select>
        {singleDisplay && (
          <FieldHint className="mt-0.5">
            {t('configSections.display-control.legacyHint')}
          </FieldHint>
        )}
        {elsewhere && missingThere.length > 0 && (
          <p className="text-[11px] text-hs-warning-ink mt-0.5" data-testid="dock-missing-there">
            {t('configSections.display-control.dockMissingThere', {
              display: elsewhere.name.trim() || elsewhere.id,
              names: formatList(missingThere, locale, 'disjunction'),
            })}
          </p>
        )}
      </LabeledField>

      <Toggle
        label={t('configSections.display-control.allowRetargeting')}
        checked={!singleDisplay && c.allowRetargeting === true}
        disabled={singleDisplay}
        onChange={(v) => set({ allowRetargeting: v })}
      />
    </div>
  );
}
