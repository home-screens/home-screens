'use client';

import { useModuleOffer } from '@/hooks/useModuleOffer';
import type { DayGlance } from '@/lib/day-overview-client';
import { useTranslate } from '@/i18n';
import BottomSheet from './BottomSheet';
import { Settings } from 'lucide-react';
import { MORE_TABS, tabOffered, type RemoteTab } from './remote-tabs';

/**
 * What More on the phone's bar opens: the tabs the bar has no room for, each
 * a large tile that says what is going on in it ("Tonight: Tacos", "3 on the
 * board"), so the answer is often there without opening the tab. Settings is
 * the wide one along the bottom: it is no tab, and opens on Control, where its
 * gear is. A line nobody could work out is left off.
 */
export default function MoreSheet({ activeTab, glance, onPick, onSettings, onClose }: {
  activeTab: string;
  glance: DayGlance | null;
  onPick: (tab: string) => void;
  onSettings: () => void;
  onClose: () => void;
}) {
  const t = useTranslate('remote');
  const offer = useModuleOffer();
  const lines: Record<string, string | undefined> = {
    meals: glance?.dinner ? (glance.dinner.name ? t('more.tonight', { meal: glance.dinner.name }) : t('more.nothingTonight')) : undefined,
    notes: glance?.notes == null ? undefined : glance.notes > 0 ? t('more.onTheBoard', { count: glance.notes }) : t('more.boardEmpty'),
    timers: glance ? glance.timer ?? t('more.noTimer') : undefined,
  };
  const tile = (tab: Pick<RemoteTab, 'id' | 'labelKey' | 'icon'>, press: () => void, wide = false) => {
    const on = tab.id === activeTab;
    const line = lines[tab.id];
    return (
      <button
        key={tab.id}
        type="button"
        className="press-scale"
        data-testid={`more-${tab.id}`}
        aria-current={on ? 'page' : undefined}
        onClick={press}
        style={{
          gridColumn: wide ? '1 / -1' : undefined,
          minHeight: wide ? 64 : 92,
          padding: 14,
          display: 'flex',
          flexDirection: wide ? 'row' : 'column',
          alignItems: wide ? 'center' : 'flex-start',
          gap: wide ? 14 : 9,
          textAlign: 'left',
          borderRadius: 14,
          border: `1px solid ${on ? 'var(--hs-accent)' : 'var(--hs-border-strong)'}`,
          background: 'var(--hs-bg-card)',
          color: 'var(--hs-text-primary)',
          fontFamily: 'inherit',
          cursor: 'pointer',
        }}
      >
        <tab.icon aria-hidden="true" strokeWidth={1.8} style={{ width: 26, height: 26, flex: 'none', color: 'var(--hs-accent)' }} />
        <span style={{ minWidth: 0, maxWidth: '100%' }}>
          <span style={{ display: 'block', fontSize: 16, fontWeight: 600, lineHeight: 1.3 }}>{t(tab.labelKey)}</span>
          {line && (
            <span style={{ display: 'block', fontSize: 13, lineHeight: 1.3, color: 'var(--hs-text-muted)', overflowWrap: 'anywhere' }}>{line}</span>
          )}
        </span>
      </button>
    );
  };
  return (
    <BottomSheet title={t('tabs.more')} onClose={onClose} testId="more-sheet">
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: 10 }}>
        {MORE_TABS.filter((tab) => tabOffered(offer, tab.id)).map((tab) => tile(tab, () => onPick(tab.id)))}
        {tile({ id: 'settings', labelKey: 'statusBar.settingsAriaLabel', icon: Settings }, onSettings, true)}
      </div>
    </BottomSheet>
  );
}
