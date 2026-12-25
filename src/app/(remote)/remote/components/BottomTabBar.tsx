'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslate } from '@/i18n';
import { REMOTE_LAYERS } from './remote-layers';
import { REMOTE_TABS } from './remote-tabs';

interface BottomTabBarProps {
  activeTab: string;
  onChange: (tab: string) => void;
}

/** `--remote-tabs-bottom` in `globals.css`. */
const USUAL_HEIGHT_PX = 64;
/** Room each tab keeps beside its word, for its padding and the gap to the next word. */
const TAB_ROOM_PX = 8;
/**
 * The average letter of the tab type (Inter semibold, tight tracking) is this
 * wide, in ems: measured at 0.47 to 0.52 across the first seven languages' words,
 * and the widest is used so no language comes out too big to fit.
 */
const LETTER_EM = 0.53;

/**
 * The tabs on a phone and any window under 1024px. A wider window shows them
 * down the left side instead (`SideTabBar`), and this bar is hidden.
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

  // A phone set to large text draws the words larger than asked, and the last
  // tabs would be off the screen with nothing to say so. Then only the open
  // tab keeps its word; the others keep their picture, and their name for a
  // screen reader. Looked at again, with every word in, when the bar gets
  // another width, or another height: the text size can change while it is open.
  const row = useRef<HTMLDivElement>(null);
  const [tight, setTight] = useState(false);
  useEffect(() => {
    const box = row.current;
    if (!box || typeof ResizeObserver === 'undefined') return;
    const shell = box.closest<HTMLElement>('.remote-shell');
    let measured = '';
    const look = () => {
      const size = `${box.clientWidth} ${box.clientHeight}`;
      if (size === measured) return;
      measured = size;
      box.dataset.measuring = '';
      setTight(box.scrollWidth > box.clientWidth + 1);
      delete box.dataset.measuring;
      // The words are taller too, and what is pinned above the bar goes up with
      // it. Beside a side list the bar is hidden and has no height.
      const { offsetHeight } = box;
      if (offsetHeight > USUAL_HEIGHT_PX) shell?.style.setProperty('--remote-tabs-bottom', `${offsetHeight}px`);
      else shell?.style.removeProperty('--remote-tabs-bottom');
    };
    const observer = new ResizeObserver(look);
    observer.observe(box);
    // The words are wider or narrower once the page's own letters are in.
    void document.fonts?.ready.then(() => { measured = ''; look(); });
    return () => {
      observer.disconnect();
      shell?.style.removeProperty('--remote-tabs-bottom');
    };
  }, [letters]);

  return (
    <nav style={{ zIndex: REMOTE_LAYERS.pageChrome }} className="fixed bottom-0 left-0 right-0 bg-hs-body/85 backdrop-blur-xl border-t border-hs-border-subtle pb-[env(safe-area-inset-bottom)] lg:hidden">
      {/* Should the words still not fit (a very narrow phone, a long
          language), the row scrolls sideways rather than cutting off the
          tabs at either end. */}
      <div ref={row} data-tight={tight || undefined} className="group overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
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
                <span className={`whitespace-nowrap font-semibold tracking-tight ${tight && activeTab !== tab.id ? 'hidden group-data-measuring:inline' : ''}`} style={{ fontSize }}>{label}</span>
              </button>
            );
          })}
        </div>
      </div>
    </nav>
  );
}
