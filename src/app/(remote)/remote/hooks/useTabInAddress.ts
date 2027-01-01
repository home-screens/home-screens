'use client';

import { useEffect, useRef } from 'react';
import { FIRST_TAB } from '../components/remote-tabs';

/** What the Android app says when Back has nowhere left to go inside the pages (its `HubPages.goBack`). */
const FIRST_TAB_EVENT = 'homescreens:first-tab';

/**
 * Mirrors the tab that is showing into the address (`?tab=`), so a reload or
 * a shared link opens the same tab. The first tab (Today) is the bare address.
 *
 * The history entry's state is kept as it is: an overlay that is up holds
 * its entry through that state (`useBackGesture`), and one wiped here is
 * never given back, which leaves a Back press that does nothing.
 *
 * It runs again after every step through history. A card that was up when
 * the tab changed gives its entry back by stepping to the one under it, and
 * that entry still names the tab the card was opened on. A step that lands
 * on another page (Back out of the remote, which the app can take without
 * loading a new document) is not this page's address to write.
 */
export function useTabInAddress(activeTab: string): void {
  const page = useRef<string | null>(null);
  useEffect(() => {
    page.current ??= window.location.pathname;
    const sync = () => {
      if (window.location.pathname !== page.current) return;
      const url = new URL(window.location.href);
      if ((url.searchParams.get('tab') ?? FIRST_TAB) === activeTab) return;
      if (activeTab === FIRST_TAB) url.searchParams.delete('tab');
      else url.searchParams.set('tab', activeTab);
      window.history.replaceState(window.history.state, '', url);
    };
    sync();
    window.addEventListener('popstate', sync);
    return () => window.removeEventListener('popstate', sync);
  }, [activeTab]);
}

/**
 * Back on another tab leads to the first one before it leaves the app, as
 * Android apps do. Changing tabs leaves no step in the history, so the app
 * asks for it. It only does while the address names another tab (`?tab=`).
 */
export function useFirstTabWhenAsked(showFirstTab: () => void): void {
  useEffect(() => {
    const asked = (event: Event) => {
      // Tells the app that it was heard. It leaves when nobody does.
      event.preventDefault();
      showFirstTab();
    };
    window.addEventListener(FIRST_TAB_EVENT, asked);
    return () => window.removeEventListener(FIRST_TAB_EVENT, asked);
  }, [showFirstTab]);
}
