'use client';

import { useTranslate } from '@/i18n';
import { REMOTE_TABS } from './remote-tabs';
import { SideNav, SideNavBrand, SideNavItem, SideNavList } from '@/components/ui/SideNav';

/**
 * The remote's tab list on a wide window (laptop, tablet in landscape). The
 * same tabs as the phone's BottomTabBar, laid out down the left side so the
 * words are readable and nothing covers the bottom of the page. Hidden below
 * the `lg` breakpoint, where the bottom bar takes over.
 */
export default function SideTabBar({ activeTab, onChange }: {
  activeTab: string;
  onChange: (tab: string) => void;
}) {
  const t = useTranslate('remote');

  return (
    <SideNav testId="remote-side-tab-bar" className="hidden lg:flex">
      <div className="sticky top-0 flex max-h-dvh flex-col">
        <SideNavBrand title={t('statusBar.title')} />
        <SideNavList ariaLabel={t('statusBar.title')}>
          {REMOTE_TABS.map((tab) => (
            <SideNavItem
              key={tab.id}
              icon={tab.icon}
              label={t(tab.labelKey)}
              active={activeTab === tab.id}
              onClick={() => onChange(tab.id)}
            />
          ))}
        </SideNavList>
      </div>
    </SideNav>
  );
}
