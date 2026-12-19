'use client';

import { useTranslate } from '@/i18n';
import { REMOTE_TABS } from './remote-tabs';
import { REMOTE_LAYERS } from './remote-layers';

interface BottomTabBarProps {
  activeTab: string;
  onChange: (tab: string) => void;
}

/** Room each tab keeps beside its word, for its padding and the gap to the next word. */
const TAB_ROOM_PX = 8;
/**
 * The average letter of the tab type (Inter semibold, tight tracking) is this
 * wide, in ems: measured at 0.47 to 0.52 across the seven languages' words,
 * and the widest is used so no language comes out too big to fit.
 */
const LETTER_EM = 0.53;

/**
 * The tab bar for phones and narrow windows. On a wide window the tabs live
 * in the left sidebar (`SideTabBar`) instead, so this bar is hidden from `lg`.
 */
export default function BottomTabBar({ activeTab, onChange }: BottomTabBarProps) {
  const t = useTranslate('remote');
  const tabs = REMOTE_TABS;
  const labels = tabs.map((tab) => t(tab.labelKey));
  // 12px on most phones; smaller on a narrow one, and smaller again in a
  // language whose words are long (German, Spanish, Dutch), so all eight fit
  // across a 320px phone with room between them.
  const letters = Math.max(labels.join('').length, 1);
  const fontSize = `clamp(9px, min(3.2vw, (100vw - ${tabs.length * TAB_ROOM_PX}px) / ${(letters * LETTER_EM).toFixed(2)}), 12px)`;

  return (
    <nav style={{ zIndex: REMOTE_LAYERS.pageChrome }} className="fixed bottom-0 left-0 right-0 border-t border-hs-border-subtle bg-hs-body/85 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl lg:hidden">
      {/* Should the words still not fit (a very narrow phone, a long
          language), the row scrolls sideways rather than cutting off the
          tabs at either end. */}
      <div className="overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <div className="flex w-max min-w-full justify-center">
          {tabs.map((tab, i) => {
            const label = labels[i];
            return (
              <button
                key={tab.id}
                onClick={() => onChange(tab.id)}
                className={`press-btn flex-auto max-w-[120px] min-h-[44px] flex flex-col items-center gap-1 pt-2.5 pb-2 px-0.5 transition-colors ${
                  activeTab === tab.id ? 'text-hs-accent' : 'text-hs-text-faint'
                }`}
                aria-label={label}
                aria-current={activeTab === tab.id ? 'page' : undefined}
              >
                <tab.icon className="w-6 h-6" strokeWidth={1.8} aria-hidden="true" />
                {/* Each tab is as wide as its word plus an equal share of the
                    room left over (`flex-auto`, not `flex-1`, which would make
                    eight equal tabs and squeeze "Mahlzeiten" or
                    "Temporizadores" against their neighbours), so the gaps
                    between words come out even. The tabs meet edge to edge,
                    so a tap anywhere on the bar lands on one: no width floor,
                    which would push a long language's row past a 320px
                    phone (eight tabs of 44px need 352px). */}
                <span className="whitespace-nowrap font-semibold tracking-tight" style={{ fontSize }}>{label}</span>
              </button>
            );
          })}
        </div>
      </div>
    </nav>
  );
}
