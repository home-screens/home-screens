'use client';

import { familyPageOffered } from '@/lib/module-manifest';
import { useModuleOffer } from '@/hooks/useModuleOffer';
import { useMemo } from 'react';
import { useEditorStore } from '@/stores/editor-store';
import type { SettingsPageOffers } from '@/lib/settings-route';

/**
 * Which of the Settings pages behind an offer this hub has, as the hub said
 * on the config read. `pending` is true until that read has landed, when
 * nobody knows yet.
 */
export function useSettingsPageOffers(): { offers: SettingsPageOffers; pending: boolean } {
  const remoteAccess = useEditorStore((s) => s.remoteAccessOffered);
  const pending = useEditorStore((s) => s.config === null);
  const meals = familyPageOffered(useModuleOffer(), 'meals');
  return useMemo(() => ({ offers: { remoteAccess, meals }, pending }), [remoteAccess, meals, pending]);
}
