import { describe, it, expect } from 'vitest';
import { applyAllowances, codeMatches, describeHits, readSource, sourceFiles, type GuardAllowance, type GuardHit } from './source-guards';

/**
 * A request from a browser to the hub always has a deadline. A half-open
 * request (the hub restarting, a phone on weak signal) otherwise sits for
 * minutes, a poller keeps starting more, and the browser's six connections
 * to the hub fill with dead ones, so the page looks frozen even once the hub
 * is back. `displayFetch` (the wall), `editorFetch` (signed-in editor and
 * phone) and `publicFetch` (pages open before sign-in, or that handle a 401
 * themselves) each carry one; a bare `fetch(` does not.
 *
 * What counts as browser code: every source file under `src/` that is not
 * provably server-only. Server-only is a route handler or the proxy, or a
 * file that imports something only a server can (a Node built-in,
 * `next/server`, `next/headers`, `server-only`). A file with no such import
 * is read as browser code even without a `'use client'` line, because
 * nothing stops a component from importing it. A server file is left alone:
 * its outside requests go through `fetchWithTimeout` and the address-checked
 * fetches, which are other rules.
 */

/**
 * The global `fetch` called (bare, or through `window`, `globalThis` or
 * `self`), or handed over as a value: a default (`fetchFn = fetch`) or an
 * argument (`useThing(fetch)`). Not `store.fetch(`, not `fetchImpl(`.
 */
const BARE_FETCH = /(?<![\w$.])fetch\(|\b(?:window|globalThis|self)\.fetch\b|(?<=[=(,]\s*)(?<![\w$.])fetch(?=\s*[,)\n;])/g;

const SERVER_PATH = [/^src\/app\/api\//, /\/route\.ts$/, /^src\/proxy\.ts$/, /^src\/instrumentation(?:-node)?\.ts$/];
const NODE_BUILTINS = 'assert|buffer|child_process|crypto|dgram|dns|events|fs|http|http2|https|net|os|path|stream|tls|url|util|zlib';
/** An import (or require) of something that cannot be bundled for a browser. */
const SERVER_IMPORT = new RegExp(
  `(?:from\\s+|import\\s+|require\\(\\s*|import\\(\\s*)['"](?:node:[\\w/]+|(?:${NODE_BUILTINS})(?:/[\\w/]+)?|next/server|next/headers|server-only)['"]`,
);

export function isServerOnly(file: string, source: string): boolean {
  return SERVER_PATH.some((p) => p.test(file)) || SERVER_IMPORT.test(source);
}

export function bareFetchHits(file: string, source: string): GuardHit[] {
  if (isServerOnly(file, source)) return [];
  const lines = source.split('\n');
  return codeMatches(file, source, BARE_FETCH)
    // `async fetch(key) {` declares a method of that name; it asks for nothing.
    .filter((hit) => !/^\s*(?:async\s+)?fetch\([^)]*\)\s*(?::[^{]+)?\{/.test(lines[hit.line - 1]))
    .map(({ file: f, line }) => ({ file: f, line, text: lines[line - 1].trim().slice(0, 120) }));
}

const ALLOWED: GuardAllowance[] = [
  { file: 'src/lib/display-fetch.ts', reason: 'displayFetch itself: the one place the wall calls fetch, with its deadline' },
  { file: 'src/lib/remote-service-fetch.ts', reason: 'askService itself, which only the hub\'s own server code calls: the one place a request to the remote access service is made, with the deadline each caller gives it' },
  { file: 'src/lib/hub-request.ts', reason: 'publicFetch itself, which editorFetch is built on: the one place the editor and phone call fetch, with its deadline' },
  { file: 'src/components/modules/rain-map-preload.ts', match: 'fetchImpl =', reason: 'the stand-in a test replaces; every caller passes its own signal and the store aborts a tile it no longer wants' },
  { file: 'src/lib/plugin-loader.ts', match: '${base}/', reason: 'a plugin author loading from their own dev server, not the hub; a failure is shown to them at once' },
  { file: 'src/lib/plugin-loader.ts', match: '${dev.url}/', reason: 'the dev-server hot-reload check, not the hub; one at a time through pollInFlight and only while a developer has a dev plugin set' },
];

describe('a request from the browser to the hub', () => {
  const files = sourceFiles(['src']);
  const hits = files.flatMap((file) => bareFetchHits(file, readSource(file)));

  it('goes through a fetch with a deadline', () => {
    const { offenders } = applyAllowances(hits, ALLOWED);
    expect(
      offenders,
      `A bare fetch has no deadline. Use displayFetch (@/lib/display-fetch) on the wall, editorFetch (@/lib/editor-fetch) in the editor and on the phone, or publicFetch (@/lib/hub-request) where a 401 must not send the page to the login screen:\n${describeHits(offenders)}`,
    ).toEqual([]);
  });

  it('lists only exceptions that still apply', () => {
    expect(applyAllowances(hits, ALLOWED).stale).toEqual([]);
  });

  it('reads the pages and hooks it is there to hold as browser code', () => {
    const browser = files.filter((file) => !isServerOnly(file, readSource(file)));
    expect(browser).toEqual(expect.arrayContaining([
      'src/app/(auth)/login/page.tsx',
      'src/app/(connect)/editor/connect/google/GoogleSignInReturn.tsx',
      'src/components/editor/settings/useSystemActions.ts',
      'src/hooks/useStorageProblem.ts',
      'src/i18n/loader.ts',
      'src/lib/plugin-loader.ts',
    ]));
    expect(isServerOnly('src/lib/api-utils.ts', readSource('src/lib/api-utils.ts'))).toBe(true);
  });

  it('tells a bare fetch from the things that only look like one', () => {
    const found = (code: string, file = 'src/hooks/x.ts') => bareFetchHits(file, code).length;
    expect(found(`const res = await fetch('/api/health');`)).toBe(1);
    expect(found(`fetch(url).catch(() => {});`)).toBe(1);
    expect(found(`const res = await window.fetch(url);`)).toBe(1);
    expect(found(`const ask = (u: string) => globalThis.fetch(u);`)).toBe(1);
    expect(found(`function useThing({ fetchFn = fetch, other = 1 }) {}`)).toBe(1);
    expect(found(`const status = useGrownUpStatus(fetch);`)).toBe(1);
    expect(found(`const load = window.fetch;`)).toBe(1);
    expect(found(`const res = await publicFetch('/api/health');`)).toBe(0);
    expect(found(`const { fetch: load } = store;\nconst fetchFn = prefetch;`)).toBe(0);
    expect(found(`const res = await displayFetch(url);\nawait cache.fetch(key);\nrefetch();`)).toBe(0);
    expect(found(`// fetch('/api/health') would hang\nconst x = 1;`)).toBe(0);
    expect(found(`return {\n  async fetch(key: string): Promise<string | null> {\n    return key;\n  },\n};`)).toBe(0);
    expect(found(`import { readFile } from 'fs/promises';\nconst res = await fetch(url);`)).toBe(0);
    expect(found(`import path from 'node:path';\nconst res = await fetch(url);`)).toBe(0);
    expect(found(`import { NextResponse } from 'next/server';\nconst res = await fetch(url);`)).toBe(0);
    expect(found(`const res = await fetch(url);`, 'src/app/api/weather/route.ts')).toBe(0);
  });
});
