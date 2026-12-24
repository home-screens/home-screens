'use client';

import { useMemo } from 'react';
import Button from '@/components/ui/Button';
import FieldHint from '@/components/ui/FieldHint';
import PropertyGroup from './PropertyGroup';
import { useEditorStore } from '@/stores/editor-store';
import { useConfirmStore } from '@/stores/confirm-store';
import { useEditUndoToastStore } from '@/stores/edit-undo-toast-store';
import { getActiveScreens } from '@/lib/editor-multi-display';
import { copyLook, takesLook, type LookScope } from '@/lib/module-style-copy';
import { resolveModuleLabel } from '@/lib/module-registry';
import { useTranslate } from '@/i18n';
import type { ModuleInstance } from '@/types/config';

/**
 * The foot of Style: give this module's look to every other module on the
 * screen, or on every screen. Each button says how many modules it would
 * change. "This screen" happens in front of you, so it only offers Undo;
 * "every screen" changes screens nobody is looking at, so it asks first.
 */
export default function UseLookGroup({ mod, screenId }: { mod: ModuleInstance; screenId: string }) {
  const t = useTranslate('editor');
  const config = useEditorStore((s) => s.config);
  const selectedDisplayId = useEditorStore((s) => s.selectedDisplayId);
  const counts = useMemo(() => {
    const screens = config ? getActiveScreens(config, selectedDisplayId) : [];
    return {
      screens: screens.length,
      screen: copyLook(screens, screenId, mod.id, 'screen').changed,
      everyScreen: copyLook(screens, screenId, mod.id, 'every-screen').changed,
    };
  }, [config, selectedDisplayId, screenId, mod.id]);

  // A sticky note's paper is its own: it has no look to hand on.
  if (!takesLook(mod)) return null;

  const use = async (scope: LookScope) => {
    if (scope === 'every-screen') {
      const displays = config?.displays ?? [];
      const displayName = displays.length > 1 ? displays.find((d) => d.id === selectedDisplayId)?.name : undefined;
      const message = [
        t('propertyPanel.useLook.confirmBody', { count: counts.everyScreen }),
        ...(displayName ? [t('propertyPanel.useLook.confirmDisplay', { name: displayName })] : []),
        t('editUndo.canUndo'),
      ].join('\n\n');
      const yes = await useConfirmStore.getState().confirm({
        title: t('propertyPanel.useLook.confirmTitle'),
        message,
        confirmLabel: t('propertyPanel.useLook.confirmLabel'),
        variant: 'primary',
      });
      if (!yes) return;
    }
    const { changed, skipped } = useEditorStore.getState().copyModuleLook(screenId, mod.id, scope);
    if (changed === 0) return;
    const done = t('propertyPanel.useLook.done', { count: changed, module: resolveModuleLabel(mod.type, t) });
    useEditUndoToastStore.getState().show(
      skipped > 0 ? `${done} ${t('propertyPanel.useLook.skipped', { count: skipped })}` : done,
      'use-look-toast',
    );
  };

  const row = (scope: LookScope, label: string, count: number, testId: string) => (
    <Button size="sm" className="flex w-full items-center justify-center gap-1.5 text-center" disabled={count === 0} onClick={() => void use(scope)} data-testid={testId}>
      <span className="min-w-0">{label}</span>
      <span className="font-normal text-hs-text-faint tabular-nums">{count}</span>
    </Button>
  );

  return (
    <PropertyGroup title={t('propertyPanel.useLook.title')} accent={1}>
      {/* In German and Polish the words are wider than the panel: they wrap, they are never cut off. */}
      <div className="space-y-1.5 [&>button]:whitespace-normal" data-testid="use-look">
        {row('screen', t('propertyPanel.useLook.thisScreen'), counts.screen, 'use-look-screen')}
        {counts.screens > 1 && row('every-screen', t('propertyPanel.useLook.everyScreen'), counts.everyScreen, 'use-look-every-screen')}
      </div>
      <FieldHint>{t('propertyPanel.useLook.hint')}</FieldHint>
    </PropertyGroup>
  );
}
