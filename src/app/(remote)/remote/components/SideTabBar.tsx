'use client';

import { useModuleOffer } from '@/hooks/useModuleOffer';
import { useTranslate } from '@/i18n';
import { REMOTE_LAYERS } from './remote-layers';
import { REMOTE_TABS, tabOffered } from './remote-tabs';
import { SIDE_TABS_WIDTH } from './remote-tab-layout';

/**
 * The tabs on a wide window (a laptop, a tablet on its side): every one, down
 * the left edge with each word beside its icon, which leaves the bottom edge
 * to the page. There is room for all of them here, so nothing is behind More. Hidden below 1024px, where the bottom
 * bar takes over. Rows are 44px so a finger on a tablet still fits.
 */
export default function SideTabBar({ activeTab, onChange }: {
  activeTab: string;
  onChange: (tab: string) => void;
}) {
  const t = useTranslate('remote');
  const offer = useModuleOffer();

  return (
    <nav
      data-testid="remote-side-tabs"
      style={{ zIndex: REMOTE_LAYERS.pageChrome, width: SIDE_TABS_WIDTH }}
      className="fixed bottom-0 left-0 top-0 hidden flex-col gap-0.5 overflow-y-auto border-r border-hs-border-subtle bg-hs-body px-3 py-5 lg:flex"
    >
      {REMOTE_TABS.filter((tab) => tabOffered(offer, tab.id)).map((tab) => {
        const active = activeTab === tab.id;
        return (
          <button
            key={tab.id}
            type="button"
            onClick={() => onChange(tab.id)}
            aria-current={active ? 'page' : undefined}
            className={`press-btn flex min-h-[44px] shrink-0 items-center gap-3 rounded-[10px] px-3 text-left text-sm font-semibold transition-colors ${
              active ? 'bg-hs-accent-soft text-hs-accent' : 'text-hs-text-faint hover:bg-hs-hover hover:text-hs-text-body'
            }`}
          >
            <tab.icon className="h-[22px] w-[22px] shrink-0" strokeWidth={1.8} aria-hidden="true" />
            {/* A long word takes a second line and is never cut off. */}
            <span className="min-w-0 break-words leading-tight">{t(tab.labelKey)}</span>
          </button>
        );
      })}
    </nav>
  );
}
