'use client';

import { useEffect } from 'react';
import Button from '@/components/ui/Button';
import { useEditorStore } from '@/stores/editor-store';
import { useCollageArrangeStore } from '@/stores/collage-arrange-store';
import { useTranslate } from '@/i18n';

/**
 * The bar over the canvas while a collage's pictures are being arranged: it
 * says a drag moves a picture now and is how to finish. It also ends the arranging
 * when the module is no longer the selected one, and on Escape, which then
 * leaves the module selected.
 */
export default function CollageArrangeBar() {
  const t = useTranslate('editor');
  const moduleId = useCollageArrangeStore((state) => state.moduleId);
  const stop = useCollageArrangeStore((state) => state.stop);
  const selectedModuleId = useEditorStore((state) => state.selectedModuleId);
  const arranging = moduleId !== null && moduleId === selectedModuleId;

  useEffect(() => {
    if (moduleId !== null && moduleId !== selectedModuleId) stop();
  }, [moduleId, selectedModuleId, stop]);

  useEffect(() => {
    if (!arranging) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      // Claimed here, so the canvas does not also let go of the module.
      event.preventDefault();
      stop();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [arranging, stop]);

  if (!arranging) return null;
  return (
    <div
      data-testid="collage-arrange-bar"
      role="status"
      // In the workspace's corner, which a screen of either shape leaves free, so it never lies over a picture.
      className="absolute right-3 top-3 z-30 flex items-center gap-3 whitespace-nowrap rounded-lg border border-hs-accent bg-hs-card px-3 py-2 text-xs text-hs-text-primary shadow-lg"
    >
      <span className="font-semibold">{t('configSections.fullscreen-photo.collageArranging')}</span>
      <Button size="sm" variant="primary" onClick={stop}>{t('configSections.fullscreen-photo.collageArrangeDone')}</Button>
    </div>
  );
}
