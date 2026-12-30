import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { getThemeChoice, setThemeChoice } from '@/lib/theme';

/* -------------------------------------------------------------------------- */
/*  Minimal browser stubs: the test environment is `node`, not `jsdom`.      */
/* -------------------------------------------------------------------------- */

function makeLocalStorage() {
  const store: Record<string, string> = {};
  return {
    getItem: vi.fn((key: string) => store[key] ?? null),
    setItem: vi.fn((key: string, val: string) => { store[key] = val; }),
    removeItem: vi.fn((key: string) => { delete store[key]; }),
  };
}

let dataTheme: string | null = null;

function stubWindow(pathname = '/editor', search = '') {
  const mm = vi.fn().mockReturnValue({ matches: false });
  vi.stubGlobal('window', { matchMedia: mm, location: { pathname, search } });
  vi.stubGlobal('matchMedia', mm);
  return mm;
}

beforeEach(() => {
  dataTheme = null;
  const ls = makeLocalStorage();
  vi.stubGlobal('localStorage', ls);
  vi.stubGlobal('document', {
    documentElement: {
      setAttribute: vi.fn((_: string, v: string) => { dataTheme = v; }),
      getAttribute: vi.fn(() => dataTheme),
    },
  });
  stubWindow('/editor');
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/* -------------------------------------------------------------------------- */

describe('which of the two choices a page goes by', () => {
  const scope = () => (getThemeChoice() === 'light' ? 'remote' : 'editor');
  beforeEach(() => {
    localStorage.setItem('hs-theme', 'dark');
    localStorage.setItem('hs-theme-remote', 'light');
  });

  it('takes the password page for the remote only on the way there', () => {
    stubWindow('/login', '?from=%2Fremote%3Fsettings%3D1&needs=password');
    expect(scope()).toBe('remote');
    stubWindow('/login', '?from=%2Feditor');
    expect(scope()).toBe('editor');
    stubWindow('/login');
    expect(scope()).toBe('editor');
  });

  it("is the editor's for /editor paths", () => {
    stubWindow('/editor/settings');
    expect(scope()).toBe('editor');
  });

  it("is the remote's for /remote paths", () => {
    stubWindow('/remote');
    expect(scope()).toBe('remote');
  });

  it("is the remote's for /chores paths", () => {
    stubWindow('/chores');
    expect(scope()).toBe('remote');
  });
});

/* -------------------------------------------------------------------------- */

describe('getThemeChoice', () => {
  it('returns "dark" when localStorage has no key', () => {
    expect(getThemeChoice()).toBe('dark');
  });

  it('returns "dark" for an invalid stored value', () => {
    localStorage.setItem('hs-theme', 'purple');
    expect(getThemeChoice('editor')).toBe('dark');
  });

  it('goes along with the phone in the remote until somebody picks', () => {
    expect(getThemeChoice('remote')).toBe('system');
    localStorage.setItem('hs-theme-remote', 'purple');
    expect(getThemeChoice('remote')).toBe('system');
    localStorage.setItem('hs-theme-remote', 'dark');
    expect(getThemeChoice('remote')).toBe('dark');
  });

  it('returns "light" when stored for editor', () => {
    localStorage.setItem('hs-theme', 'light');
    expect(getThemeChoice('editor')).toBe('light');
  });

  it('returns "dark" when stored for editor', () => {
    localStorage.setItem('hs-theme', 'dark');
    expect(getThemeChoice('editor')).toBe('dark');
  });

  it('returns "system" when stored for editor', () => {
    localStorage.setItem('hs-theme', 'system');
    expect(getThemeChoice('editor')).toBe('system');
  });

  it('reads remote key for remote scope', () => {
    localStorage.setItem('hs-theme-remote', 'light');
    expect(getThemeChoice('remote')).toBe('light');
  });

  it('editor and remote keys are independent', () => {
    localStorage.setItem('hs-theme', 'light');
    localStorage.setItem('hs-theme-remote', 'dark');
    expect(getThemeChoice('editor')).toBe('light');
    expect(getThemeChoice('remote')).toBe('dark');
  });

  it('returns "dark" when window is undefined (SSR)', () => {
    vi.stubGlobal('window', undefined);
    expect(getThemeChoice()).toBe('dark');
  });
});

describe('setThemeChoice', () => {
  it('stores "light" and sets data-theme to "light" (editor)', () => {
    setThemeChoice('light', 'editor');
    expect(localStorage.setItem).toHaveBeenCalledWith('hs-theme', 'light');
    expect(document.documentElement.setAttribute).toHaveBeenCalledWith('data-theme', 'light');
  });

  it('stores "dark" and sets data-theme to "dark" (editor)', () => {
    setThemeChoice('dark', 'editor');
    expect(localStorage.setItem).toHaveBeenCalledWith('hs-theme', 'dark');
    expect(document.documentElement.setAttribute).toHaveBeenCalledWith('data-theme', 'dark');
  });

  it('stores to remote key for remote scope', () => {
    setThemeChoice('light', 'remote');
    expect(localStorage.setItem).toHaveBeenCalledWith('hs-theme-remote', 'light');
    expect(document.documentElement.setAttribute).toHaveBeenCalledWith('data-theme', 'light');
  });

  it('stores "system" and resolves to "light" when OS prefers light', () => {
    const mm = vi.fn().mockReturnValue({ matches: true });
    vi.stubGlobal('matchMedia', mm);
    vi.stubGlobal('window', { matchMedia: mm, location: { pathname: '/editor' } });
    setThemeChoice('system', 'editor');
    expect(localStorage.setItem).toHaveBeenCalledWith('hs-theme', 'system');
    expect(document.documentElement.setAttribute).toHaveBeenCalledWith('data-theme', 'light');
  });

  it('stores "system" and resolves to "dark" when OS prefers dark', () => {
    const mm = vi.fn().mockReturnValue({ matches: false });
    vi.stubGlobal('matchMedia', mm);
    vi.stubGlobal('window', { matchMedia: mm, location: { pathname: '/editor' } });
    setThemeChoice('system', 'editor');
    expect(localStorage.setItem).toHaveBeenCalledWith('hs-theme', 'system');
    expect(document.documentElement.setAttribute).toHaveBeenCalledWith('data-theme', 'dark');
  });
});
