'use client';

import { useModuleOffer } from '@/hooks/useModuleOffer';
import { useEffect, useRef, useState } from 'react';
import { useTranslate } from '@/i18n';
import { REMOTE_LAYERS } from './remote-layers';
import { useMoreGlance } from '../hooks/useMoreGlance';
import MoreSheet from './MoreSheet';
import { BAR_TABS, MORE_ICON, MORE_TABS, tabOffered } from './remote-tabs';

interface BottomTabBarProps {
  activeTab: string;
  onChange: (tab: string) => void;
  /** Settings, from its tile in More. */
  onSettings: () => void;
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
 * The tabs on a phone and any window under 1024px: Today, Control and the
 * three a family opens most, and More, which opens the rest as a sheet of tiles
 * (`MoreSheet`). More is lit while one of its tabs is open, and carries a dot
 * while a timer runs or somebody waits for a reward. A wider window shows
 * every tab down the left side instead (`SideTabBar`), and this bar is hidden.
 */
export default function BottomTabBar({ activeTab, onChange, onSettings }: BottomTabBarProps) {
  const t = useTranslate('remote');
  const [moreOpen, setMoreOpen] = useState(false);
  const { glance, again } = useMoreGlance();
  const offer = useModuleOffer();
  const inMore = MORE_TABS.some((tab) => tab.id === activeTab);
  const news = Boolean(glance?.timer) || (glance?.rewardsWaiting ?? 0) > 0;
  const tabs = [
    ...BAR_TABS.filter((tab) => tabOffered(offer, tab.id)).map((tab) => ({ id: tab.id, label: t(tab.labelKey), icon: tab.icon, on: !moreOpen && activeTab === tab.id, press: () => onChange(tab.id) })),
    { id: 'more', label: t('tabs.more'), icon: MORE_ICON, on: moreOpen || inMore, press: () => { again(); setMoreOpen(true); } },
  ];
  const labels = tabs.map((tab) => tab.label);
  // 12px on most phones; smaller only on a narrow one in a language whose
  // words are long, so all six fit across a 320px phone with room between them.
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
    <>
    <nav style={{ zIndex: REMOTE_LAYERS.pageChrome }} className="fixed bottom-0 left-0 right-0 bg-hs-body/85 backdrop-blur-xl border-t border-hs-border-subtle pb-[env(safe-area-inset-bottom)] lg:hidden">
      {/* Should the words still not fit (a very narrow phone, a long
          language), the row scrolls sideways rather than cutting off the
          tabs at either end. */}
      <div ref={row} data-tight={tight || undefined} className="group overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <div className="flex w-max min-w-full justify-center">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={tab.press}
              data-testid={`tab-${tab.id}`}
              // Equal tabs that meet edge to edge, so a tap anywhere on
              // the bar lands on one. A word is never cut: a tab is at least
              // as wide as its own.
              className={`press-btn flex-1 basis-0 min-w-max max-w-[160px] min-h-[44px] flex flex-col items-center gap-[3px] pt-[9px] pb-[9px] px-1 transition-colors ${
                tab.on ? 'text-hs-accent' : 'text-hs-text-faint'
              }`}
              aria-label={tab.label}
              aria-current={tab.id !== 'more' && tab.on ? 'page' : undefined}
              aria-haspopup={tab.id === 'more' ? 'dialog' : undefined}
              aria-expanded={tab.id === 'more' ? moreOpen : undefined}
            >
              <span className="relative block">
                <tab.icon className="block w-[25px] h-[25px]" strokeWidth={1.8} aria-hidden="true" />
                {tab.id === 'more' && news && (
                  <span data-testid="more-dot" aria-hidden="true" className="absolute -right-1 -top-0.5 h-2.5 w-2.5 rounded-full border-2 border-hs-body bg-hs-accent" />
                )}
              </span>
              {/* The line height follows the letters: a phone set to large text makes the bar
                  taller, which is what tells it to look at its room again. */}
              <span className={`whitespace-nowrap font-semibold leading-[1.34] tracking-[-0.01em] ${tight && !tab.on ? 'hidden group-data-measuring:inline' : ''}`} style={{ fontSize }}>{tab.label}</span>
            </button>
          ))}
        </div>
      </div>
    </nav>
    {/* Beside the bar, not in it: the bar's frosted glass would pin the sheet to the bar. */}
    {moreOpen && (
      <MoreSheet
        activeTab={activeTab}
        glance={glance}
        onSettings={() => { setMoreOpen(false); onSettings(); }}
        onClose={() => setMoreOpen(false)}
        onPick={(tab) => { setMoreOpen(false); onChange(tab); }}
      />
    )}
    </>
  );
}
