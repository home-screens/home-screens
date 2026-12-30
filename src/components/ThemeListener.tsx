'use client';

import { useEffect } from 'react';
import { getThemeChoice } from '@/lib/theme';

/**
 * Listens to OS theme changes and re-resolves `data-theme` when
 * the choice is "system". Mounted once in the root layout.
 */
export default function ThemeListener() {
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: light)');
    const handler = (e: MediaQueryListEvent) => {
      if (getThemeChoice() !== 'system') return;
      document.documentElement.setAttribute('data-theme', e.matches ? 'light' : 'dark');
    };
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, []);

  return null;
}
