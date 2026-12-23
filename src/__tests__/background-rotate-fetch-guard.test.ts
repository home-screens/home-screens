import { describe, it, expect } from 'vitest';
import { codeMatches, describeHits, readSource, sourceFiles, type GuardHit } from './source-guards';

/**
 * The rotate route downloads the next picture before it answers, so an ask
 * can run far past an ordinary request's deadline. Every caller therefore
 * passes a named long budget: the default would cut a working download off,
 * and `null` would leave a tab waiting for good on a hub that went away.
 * This has been lost in a merge once, which is why a test holds it.
 */

const ROTATE_URL = /\/api\/backgrounds\/rotate\b/g;
/** `timeoutMs` set to a named long constant: `DISPLAY_FETCH_LONG_TIMEOUT_MS` or another `*_LONG_TIMEOUT_MS`. */
const NAMED_LONG_BUDGET = /\btimeoutMs:\s*[A-Z][A-Z0-9_]*LONG_TIMEOUT_MS\b/;
/** The route itself and the lists that only name the path fetch nothing. */
const NOT_A_CALLER = [/^src\/app\/api\//, /^src\/proxy\.ts$/, /^src\/lib\/phone-session-policy\.ts$/];

/** The text of the call a match sits in: from the match to the paren that closes the call around it. */
function callAround(source: string, index: number): string {
  let depth = 0;
  for (let i = index; i < source.length; i++) {
    const ch = source[i];
    if (ch === '(' || ch === '{' || ch === '[') depth++;
    else if (ch === ')' || ch === '}' || ch === ']') {
      if (depth === 0 && ch === ')') return source.slice(index, i);
      depth--;
    }
  }
  return source.slice(index);
}

/** Rotate URLs in a file's code that are not fetched with a named long budget. */
function unbudgetedRotateAsks(file: string, source: string): GuardHit[] {
  return codeMatches(file, source, ROTATE_URL)
    .filter((hit) => !NAMED_LONG_BUDGET.test(callAround(source, hit.match.index)))
    .map(({ file: f, line, text }) => ({ file: f, line, text }));
}

describe('asking for a rotating background', () => {
  const callers = sourceFiles(['src']).filter((file) => !NOT_A_CALLER.some((skip) => skip.test(file)));

  it('always carries a named long request budget', () => {
    const hits = callers.flatMap((file) => unbudgetedRotateAsks(file, readSource(file)));
    expect(
      hits,
      `The rotate route downloads a picture before it answers. Pass { timeoutMs: DISPLAY_FETCH_LONG_TIMEOUT_MS } (from @/lib/display-fetch) with the request, never the default budget and never null.\n${describeHits(hits)}`,
    ).toEqual([]);
  });

  it('still finds the callers it is there to hold', () => {
    const asking = callers.filter((file) => codeMatches(file, readSource(file), ROTATE_URL).length > 0);
    expect(asking).toEqual(expect.arrayContaining([
      'src/app/(remote)/remote/components/ArtNowCard.tsx',
      'src/components/display/useBackgroundRotation.ts',
      'src/components/editor/BackgroundPicker.tsx',
      'src/hooks/useActiveBackground.ts',
    ]));
  });

  it('refuses the default budget, an open-ended wait and a bare number', () => {
    const url = "`/api/backgrounds/rotate?screenId=${id}`";
    const found = (code: string) => unbudgetedRotateAsks('x.ts', code).length;
    expect(found(`const res = await displayFetch(${url});`)).toBe(1);
    expect(found(`const res = await editorFetch(${url}, { timeoutMs: null });`)).toBe(1);
    expect(found(`const res = await editorFetch(${url}, { timeoutMs: 60_000 });`)).toBe(1);
    expect(found(`const ask = () => editorFetch(${url});\nother({ timeoutMs: DISPLAY_FETCH_LONG_TIMEOUT_MS });`)).toBe(1);
    expect(found(`const res = await editorFetch(\n  ${url},\n  { timeoutMs: DISPLAY_FETCH_LONG_TIMEOUT_MS },\n);`)).toBe(0);
    expect(found(`// see /api/backgrounds/rotate\nconst x = 1;`)).toBe(0);
  });
});
