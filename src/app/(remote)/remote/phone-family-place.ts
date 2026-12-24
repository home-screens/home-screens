'use client';

import { createContext, useContext } from 'react';
import { useTranslate } from '@/i18n';
import { placeText, settingsPlaceText } from '@/lib/settings-route';

/**
 * Whether this phone's Chores tab has its Manage page, where people are
 * added. Without a chore chart on any wall the tab only says how to get one.
 */
export const ChoresManageContext = createContext(false);

/**
 * Where on this phone people are added, in the words on the tabs themselves:
 * "Chores > Manage > Family". The phone's own Settings has a Family page too,
 * which is there whether or not the Chores tab has anything in it.
 */
export function usePhoneFamilyPlace(): string {
  const t = useTranslate('remote');
  const tCore = useTranslate('core');
  const canManage = useContext(ChoresManageContext);
  return canManage
    ? placeText([t('tabs.chores'), t('choresTab.subNav.manage'), t('choresManage.tabs.members')])
    : settingsPlaceText(tCore, 'family');
}
