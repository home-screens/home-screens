'use client';

/**
 * `<I18nProvider>` for a page that stays open for months: the wall. The
 * server hands it the language the page was rendered in; `useSwitchLanguage`
 * lets the page move to another one while it runs, with no reload.
 */

import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import type { Dictionary } from './types';
import { I18nProvider } from './provider';

/** The language words are read in, and the one dates and numbers are written in. */
export interface PageLanguage {
  locale: string;
  formattingLocale: string;
}

interface PageLanguageControl {
  language: PageLanguage;
  /** The dictionaries the page was rendered with, so a switch can bring the same ones. */
  namespaces: readonly string[];
  setLanguage: (next: PageLanguage) => void;
}

const PageLanguageContext = createContext<PageLanguageControl | null>(null);

export function LiveI18nProvider({ locale, formattingLocale, blob, children }: PageLanguage & {
  blob: Record<string, Dictionary>;
  children: ReactNode;
}) {
  const [language, setLanguageState] = useState<PageLanguage>({ locale, formattingLocale });
  // The words the page came with, in the language it came in. A later blob is
  // left alone: it would be read as the language the page has moved on to.
  const [firstBlob] = useState(blob);
  const [namespaces] = useState(() => Object.keys(blob));
  const setLanguage = useCallback((next: PageLanguage) => {
    // The browser's own language features (hyphens, a screen reader's voice)
    // follow the document, which only the server writes otherwise.
    document.documentElement.lang = next.locale;
    setLanguageState(next);
  }, []);
  const control = useMemo(() => ({ language, namespaces, setLanguage }), [language, namespaces, setLanguage]);

  return (
    <PageLanguageContext.Provider value={control}>
      <I18nProvider locale={language.locale} formattingLocale={language.formattingLocale} blob={firstBlob}>
        {children}
      </I18nProvider>
    </PageLanguageContext.Provider>
  );
}

/** The page's language and the way to change it; null on a page whose language is the server's alone. */
export function usePageLanguage(): PageLanguageControl | null {
  return useContext(PageLanguageContext);
}
