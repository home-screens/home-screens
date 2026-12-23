import { lookupKey, resolveShippedLocale } from './fallback';
import { readNamespaceWithFallback } from './file-reader';
import type { TranslateFn } from './types';

/**
 * `useTranslate` for the hub's own answers: the few words it says itself to
 * something with no dictionary of its own, like the phone app. Server-only,
 * as `file-reader.ts` is.
 */
export async function serverTranslate(locale: string, namespace: string): Promise<TranslateFn> {
  const shipped = resolveShippedLocale(locale);
  const dictionary = await readNamespaceWithFallback(shipped, namespace);
  return (key, vars) => lookupKey(dictionary, key, vars, shipped) ?? key;
}
