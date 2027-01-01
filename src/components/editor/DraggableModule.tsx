'use client';

import { memo, useMemo, useRef } from 'react';
import { Lock } from 'lucide-react';
import { useDraggable } from '@dnd-kit/core';
import { usePluginSettingsFor, usePluginStore } from '@/stores/plugin-store';
import { getModuleDefinition, moduleFailedText, resolveModuleLabel } from '@/lib/module-registry';
import { moduleOffered } from '@/lib/module-manifest';
import { useModuleOffer } from '@/hooks/useModuleOffer';
import { getModuleComponent } from '@/lib/module-components';
import ModuleErrorBoundary from '@/components/ModuleErrorBoundary';
import { OpenButtonSlot } from '@/components/modules/shared/OpenScreenButton';
import { ModuleSurfaceProvider } from '@/components/modules/module-surface';
import { useTranslate, useFormattingLocale } from '@/i18n';
import { useEditorStore } from '@/stores/editor-store';
import { isModuleEnabled, type ScheduleClock } from '@/lib/schedule';
import { describeModuleStatus, STATUS_BADGE_CLASS } from '@/lib/module-status';
import { useStateKeyLabel } from '@/hooks/useStateKeyLabel';
import PluginPlaceholder from '@/components/modules/PluginPlaceholder';
import { buildModuleProps, type ModuleDataSource } from '@/lib/module-props';
import type { SharedStateEntry } from '@/lib/shared-state-types';
import type { SharedStateSource } from '@/hooks/useEditorSharedState';
import type { ModuleInstance } from '@/types/config';
import { buildModuleShadow, resolveModuleStyle } from '@/lib/module-style';
import type { LayoutLock } from '@/lib/layout-lock';
import { useLayoutLockNoticeStore } from '@/stores/layout-lock-notice-store';
import { useArrangingCollage } from '@/stores/collage-arrange-store';
import CollageArrangeProvider from './CollageArrangeProvider';

// Memoized: this renders the real module component (animations, canvases,
// videos), and the canvas re-renders on every shared-state poll and clock
// tick: none of which may reset module-internal state.
export const ModulePreview = memo(function ModulePreview({ mod, source }: { mod: ModuleInstance; source: ModuleDataSource }) {
  // `modules`, not `editor`: the crash fallback is the same string the display
  // shows, and it belongs beside `common.pluginNeeded`.
  const tModules = useTranslate('modules');
  // Plugin components resolve through the reactive store, not the static
  // getModuleComponent lookup: the memo pins this render, so a plugin reload
  // swapping the registration under the same type must trigger it directly.
  const plugins = usePluginStore((s) => s.plugins);
  const pluginSettings = usePluginSettingsFor(mod.type);
  const tEditor = useTranslate('editor');
  const offered = moduleOffered(useModuleOffer(), mod.type);
  // A card of a module this hub does not offer: the wall draws nothing for
  // it, and here it is a named box, so it can be found and removed. The real
  // module is never loaded.
  if (!offered) {
    const Icon = getModuleDefinition(mod.type)?.icon;
    const unit = Math.max(14, Math.min(mod.size.w, mod.size.h) / 12);
    return (
      <div
        data-testid="module-turned-off"
        className="flex h-full w-full flex-col items-center justify-center border-dashed border-hs-border-strong bg-hs-card text-center"
        style={{ borderWidth: Math.max(2, unit / 10), borderRadius: mod.style.borderRadius, gap: unit / 3, padding: unit / 2 }}
      >
        {Icon && <Icon className="text-hs-text-muted" style={{ width: unit * 1.6, height: unit * 1.6 }} />}
        <div className="font-semibold text-hs-text-body" style={{ fontSize: unit * 1.1 }}>{resolveModuleLabel(mod.type, tEditor)}</div>
        <div className="text-hs-text-muted" style={{ fontSize: unit * 0.8 }}>{tEditor('canvas.turnedOff')}</div>
      </div>
    );
  }
  const Component = mod.type.startsWith('plugin:')
    ? plugins.get(mod.type)?.component
    : getModuleComponent(mod.type);
  if (!Component) {
    if (mod.type.startsWith('plugin:')) {
      return <PluginPlaceholder moduleType={mod.type} />;
    }
    return null;
  }

  // Same builder the kiosk display uses, so a prop wired up for one surface can
  // never go missing on the other. Editor-vs-display differences (where weather
  // payloads come from, the global-provider fallback) live in `toEditorSource`.
  const extraProps = buildModuleProps(mod, source);

  // A plugin that throws while rendering must not take the editor down with it
  // and discard unsaved config edits.
  const style = resolveModuleStyle(mod.style, getModuleDefinition(mod.type));
  return (
    <ModuleSurfaceProvider value="editor">
      <OpenButtonSlot mod={mod} style={style}>
        <ModuleErrorBoundary
          moduleType={mod.type}
          fallbackText={moduleFailedText(mod.type, tModules, 'editor')}
          retryOn={[mod.config, mod.style, pluginSettings]}
        >
          <Component config={mod.config} style={style} {...extraProps} />
        </ModuleErrorBoundary>
      </OpenButtonSlot>
    </ModuleSurfaceProvider>
  );
});

export default function DraggableModule({
  mod,
  screenId,
  lock,
  scale,
  onSelect,
  onContextMenu,
  dataSource,
  now,
  verdictStates,
  source,
}: {
  mod: ModuleInstance;
  screenId: string;
  /** What holds the module in place (its own lock or its screen's), or null. */
  lock: LayoutLock | null;
  scale: number;
  /** `movedSinceDown` is true when the click is the tail of a drag, so the
   *  canvas selects the dragged module instead of cycling the overlap stack. */
  onSelect: (e: React.MouseEvent, movedSinceDown: boolean) => void;
  /** Right-click: the canvas opens the module menu at the pointer. */
  onContextMenu?: (e: React.MouseEvent) => void;
  /** Normalized preview data for the module component (see `toEditorSource`). */
  dataSource: ModuleDataSource;
  now: ScheduleClock;
  /** Fresh shared-state snapshot from the selected display, or null when the
   *  display hasn't reported recently: the condition badge stays neutral. */
  verdictStates?: ReadonlyMap<string, SharedStateEntry> | null;
  /** Where the live values came from: an 'editor' source drops the "on the
   *  display" claim from the met/unmet badge tooltip. */
  source?: SharedStateSource | null;
}) {
  const t = useTranslate('editor');
  const formattingLocale = useFormattingLocale();
  const timeFormat = useEditorStore((s) => s.config?.settings.timeFormat);
  // While a collage's pictures are being arranged, a drag on it moves a
  // picture: the module itself stays where it is.
  const arrangingCollage = useArrangingCollage(mod.id, useEditorStore((s) => s.selectedModuleId));
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `module-${mod.id}`,
    data: { source: 'canvas', moduleId: mod.id },
    // A locked module is still clicked to select it; it just never drags.
    disabled: lock !== null || arrangingCollage,
  });

  const pointerDownPos = useRef<{ x: number; y: number } | null>(null);

  const labelText = resolveModuleLabel(mod.type, t);

  // A module that draws one card per item draws its own corners and shadows
  // inside the box, so the card chrome this component repaints below (to
  // replace the one the drag surface clips) would be an extra outer frame the
  // display never draws. Skip it for those, keep it for every other module.
  const itemCards = !!getModuleDefinition(mod.type)?.itemCards;
  const cardRadius = itemCards ? undefined : mod.style.borderRadius * scale;

  // Status badges stack right-to-left in the top-right corner; each entry
  // occupies one fixed-width slot so any combination lines up. The wording
  // comes from the shared describer, so the corner icon, the chip below and
  // the property panel can never disagree about the same module.
  const iconSize = Math.max(8, 10 * scale);
  const badgeStep = Math.max(12, 14 * scale) + 2;
  // date-fns-backed; the canvas re-renders every module on every clock tick
  // and shared-state poll, so this must not redo the formatting work when
  // nothing about THIS module's status actually changed.
  const keyLabel = useStateKeyLabel();
  const statuses = useMemo(
    () => describeModuleStatus(mod, { t, now, formattingLocale, timeFormat, verdictStates, source, keyLabel }),
    [mod, t, now, formattingLocale, timeFormat, verdictStates, source, keyLabel],
  );

  return (
    <div
      ref={setNodeRef}
      {...attributes}
      // dnd-kit marks a module that cannot drag as disabled, but a locked one
      // is still selected, opened and edited like any other.
      aria-disabled={false}
      data-module-id={mod.id}
      data-module-type={mod.type}
      onPointerDownCapture={(e) => {
        pointerDownPos.current = { x: e.clientX, y: e.clientY };
        // A drag on a locked module moves nothing, so say why once the
        // pointer comes up somewhere else. Read on the window: the release
        // usually lands outside the module, where no click reaches it.
        // While a collage is being arranged the drag moves a picture, which
        // the lock does not hold.
        if (lock === null || arrangingCollage || e.button !== 0) return;
        const down = { x: e.clientX, y: e.clientY };
        const onUp = (up: PointerEvent) => {
          window.removeEventListener('pointercancel', onCancel);
          if (Math.hypot(up.clientX - down.x, up.clientY - down.y) > 4) {
            useLayoutLockNoticeStore.getState().raise({ lock, screenId, ...(lock === 'module' ? { moduleId: mod.id } : {}) });
          }
        };
        const onCancel = () => window.removeEventListener('pointerup', onUp);
        window.addEventListener('pointerup', onUp, { once: true });
        window.addEventListener('pointercancel', onCancel, { once: true });
      }}
      onClick={(e) => {
        e.stopPropagation();
        const down = pointerDownPos.current;
        const moved = down ? Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4 : false;
        onSelect(e, moved);
      }}
      onContextMenu={(e) => {
        if (!onContextMenu) return;
        e.preventDefault();
        e.stopPropagation();
        onContextMenu(e);
      }}
      className={`absolute ${isDragging ? 'opacity-60' : ''} ${lock ? 'select-none' : ''}`}
      style={{
        left: mod.position.x * scale,
        top: mod.position.y * scale,
        width: mod.size.w * scale,
        height: mod.size.h * scale,
        zIndex: mod.zIndex,
        borderRadius: cardRadius,
        boxShadow: !itemCards && (mod.style.shadowSize ?? 0) > 0
          ? buildModuleShadow(mod.style.shadowSize ?? 0, scale)
          : undefined,
      }}
    >
      {/* Live preview: render module at native size, scale down with CSS */}
      <div
        {...listeners}
        className={`w-full h-full overflow-hidden transition-shadow ${lock || arrangingCollage ? 'cursor-default' : 'cursor-grab'} ${
          !isModuleEnabled(mod) ? 'opacity-40 grayscale' : mod.backgroundProvider ? 'opacity-40' : ''
        }`}
        style={{
          // Stays overflow-hidden either way: without the clip the preview
          // bleeds outside the module box.
          borderRadius: cardRadius,
        }}
      >
        <div
          style={{
            width: mod.size.w,
            height: mod.size.h,
            // Use zoom instead of transform: scale() so that backdrop-filter
            // works in Firefox (FF Bug 1782876).
            zoom: scale,
            pointerEvents: 'none',
          }}
        >
          <CollageArrangeProvider mod={mod} screenId={screenId} scale={scale} active={arrangingCollage}>
            <ModulePreview mod={mod} source={dataSource} />
          </CollageArrangeProvider>
        </div>
      </div>
      {/* Type label overlay. It lies over the drag surface and lets every
          press through to it, so the name tag moves the module like the
          rest of it does. */}
      <div
        className="pointer-events-none absolute top-0 left-0 px-1.5 py-0.5 bg-black/50 rounded-br text-white"
        style={{ fontSize: Math.max(7, 9 * scale), borderTopLeftRadius: mod.style.borderRadius * scale }}
      >
        {labelText}
      </div>
      {/* The module's own lock, in the corner slot. A locked screen says so
          once, on its tab and under the canvas, not on every module. */}
      {mod.locked && (
        <div
          data-testid="module-lock-badge"
          className="absolute top-0 right-0 p-0.5 rounded-bl bg-black/50 text-white"
          style={{ borderTopRightRadius: mod.style.borderRadius * scale }}
          title={t('canvas.lock.lockedTitle')}
        >
          <Lock style={{ width: iconSize, height: iconSize }} />
        </div>
      )}
      {/* Status badges (disabled / schedule / condition / background provider) */}
      {statuses.map((status, slot) => { const i = slot + (mod.locked ? 1 : 0); return (
        <div
          key={status.key}
          {...(status.key === 'condition'
            ? { 'data-condition-badge': status.tone === 'active' ? 'met' : status.tone === 'waiting' ? 'unmet' : 'neutral' }
            : {})}
          className={`absolute top-0 p-0.5 rounded-bl ${STATUS_BADGE_CLASS[status.tone]}`}
          style={{
            right: i * badgeStep,
            // The badge in the corner slot hugs the module's rounded corner.
            borderTopRightRadius: i === 0 ? mod.style.borderRadius * scale : undefined,
          }}
          title={status.detail}
        >
          <status.icon style={{ width: iconSize, height: iconSize }} />
        </div>
      ); })}
    </div>
  );
}
