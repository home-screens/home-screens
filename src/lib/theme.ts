export type ThemeChoice = 'light' | 'dark' | 'system';
export type ThemeScope = 'editor' | 'remote';

const STORAGE_KEY: Record<ThemeScope, string> = {
  editor: 'hs-theme',
  remote: 'hs-theme-remote',
};

/** Until somebody picks. The phone's pages go along with the phone; the editor starts dark. */
const START: Record<ThemeScope, ThemeChoice> = { editor: 'dark', remote: 'system' };

/**
 * Detect scope from the current address. The password page on the way to the
 * remote looks like the remote. The script in `app/layout.tsx` that sets the
 * theme before the first paint decides the same way, and starts the same way
 * (`START`).
 */
function detectScope(): ThemeScope {
  const p = window.location.pathname;
  if (p === '/login') return new URLSearchParams(window.location.search).get('from')?.startsWith('/remote') ? 'remote' : 'editor';
  return p.startsWith('/remote') || p.startsWith('/chores') ? 'remote' : 'editor';
}

export function getThemeChoice(scope?: ThemeScope): ThemeChoice {
  if (typeof window === 'undefined') return 'dark';
  const from = scope ?? detectScope();
  const stored = localStorage.getItem(STORAGE_KEY[from]);
  return stored === 'light' || stored === 'dark' || stored === 'system' ? stored : START[from];
}

export function setThemeChoice(choice: ThemeChoice, scope?: ThemeScope): void {
  const key = STORAGE_KEY[scope ?? detectScope()];
  localStorage.setItem(key, choice);
  const resolved =
    choice === 'system'
      ? (window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark')
      : choice;
  document.documentElement.setAttribute('data-theme', resolved);
}
