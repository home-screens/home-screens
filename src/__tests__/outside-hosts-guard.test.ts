import { describe, it, expect } from 'vitest';
import { codeMatches, readSource, sourceFiles } from './source-guards';
import { MODULE_SOURCES } from '@/lib/module-sources';

/**
 * Whoever runs a hub can say which outside services it may call
 * (`src/lib/module-manifest.ts`), by the ids in `MODULE_SOURCES`. That only
 * holds while the table knows every service: the next module that calls a
 * new one would otherwise get past a list nobody could have put it on.
 *
 * So every host written in the code is either in the table, or in one of the
 * lists below with the reason it is not a module's service.
 */

/** Files whose addresses are not calls the hub makes for a module. */
const FILES_LEFT_OUT: Record<string, string> = {
  'src/lib/news-presets.ts': 'The news presets are links to publishers, and people can type any address. The switch for them is the News modules themselves.',
  'src/lib/news/sources.ts': 'How a typed news address is read. Same switch.',
  'src/lib/migrations/v9-to-v10.ts': 'A news preset as an old config saved it.',
  'src/lib/module-sources.ts': 'The table itself.',
};

/** Hosts that are not a module's service, each with why. A trailing match covers the names under it. */
const NOT_A_MODULE_SERVICE: Record<string, string> = {
  // Home Screens' own addresses and where it gets its updates and plugins.
  'homescreens.dev': 'Our own site.',
  'auth.homescreens.dev': 'Our own sign-in helper.',
  'account.homescreens.dev': 'Our own account pages.',
  'home-screens-telemetry.agent462.workers.dev': 'The anonymous beacon, which has its own switch.',
  'github.com': 'Links to the project and its releases.',
  'api.github.com': 'Checking for updates.',
  'raw.githubusercontent.com': 'The plugin directory.',
  'discord.gg': 'A link to the community.',
  // Accounts the people using the hub sign in to themselves.
  'accounts.google.com': 'Google sign-in.',
  'oauth2.googleapis.com': 'Google sign-in.',
  'www.googleapis.com': 'Their own Google Calendar, once signed in.',
  'photospicker.googleapis.com': 'Their own Google Photos, once signed in.',
  'console.cloud.google.com': 'A link in the setup steps.',
  'docs.google.com': 'A link in the setup steps.',
  'www.google.com': 'A link in the setup steps.',
  'login.microsoftonline.com': 'Microsoft sign-in.',
  'microsoft.com': 'A link in the setup steps.',
  'sso.garmin.com': 'Garmin sign-in, for a plugin that asks for it.',
  'connectapi.garmin.com': 'Garmin sign-in, for a plugin that asks for it.',
  'mobile.integration.garmin.com': 'Garmin sign-in, for a plugin that asks for it.',
  'thegarth.s3.amazonaws.com': 'Garmin sign-in, for a plugin that asks for it.',
  'feeds.bbci.co.uk': 'The feed a new News module starts with. News has its own switch: the module.',
  // Links to a service's own pages. Nothing is fetched from them.
  'unsplash.com': 'A link to where a collection is found.',
  'youtube.com': 'A shape of YouTube link the Video module reads.',
  // Not addresses anything is fetched from.
  'www.w3.org': 'The SVG namespace.',
  'example.com': 'A placeholder.',
  'cloud.example.com': 'A placeholder.',
  'media-url.local': 'A made-up base for reading a relative address.',
  'door.invalid': 'A made-up base for reading a relative address.',
};

const HOST = /https?:\/\/([a-z0-9][a-z0-9.-]*\.[a-z]{2,})/gi;

function inTable(host: string): boolean {
  return MODULE_SOURCES.some((source) =>
    (source.hosts as readonly string[]).some((known) => (known.startsWith('*.') ? host.endsWith(known.slice(1)) : host === known)),
  );
}

describe('an outside host written in the code', () => {
  const seen = new Map<string, string>();
  for (const file of sourceFiles(['src'])) {
    if (FILES_LEFT_OUT[file]) continue;
    for (const hit of codeMatches(file, readSource(file), HOST)) {
      const host = hit.match[1]!.toLowerCase();
      if (!seen.has(host)) seen.set(host, `${file}:${hit.line}`);
    }
  }

  it('is found at all, so the pattern has not gone stale', () => {
    expect(seen.size).toBeGreaterThan(30);
  });

  it('is in the table of services, or listed here with why it is not one', () => {
    const offenders = [...seen].filter(([host]) => !inTable(host) && !NOT_A_MODULE_SERVICE[host]).map(([host, where]) => `${host}  (${where})`);
    expect(
      offenders,
      `These hosts are in neither MODULE_SOURCES (src/lib/module-sources.ts) nor this test's list. A service a module calls goes in the table, so a hub's modules file can turn it off; anything else goes in NOT_A_MODULE_SERVICE with its reason:\n${offenders.join('\n')}`,
    ).toEqual([]);
  });

  it('has no entry left over for a host that is gone', () => {
    const stale = Object.keys(NOT_A_MODULE_SERVICE).filter((host) => !seen.has(host));
    expect(stale, `These hosts are listed but no longer in the code:\n${stale.join('\n')}`).toEqual([]);
  });

  it('is there for every host the table names', () => {
    const missing = MODULE_SOURCES.flatMap((source) => (source.hosts as readonly string[]).filter((host) => !host.startsWith('*.') && !seen.has(host)));
    expect(missing, `The table names hosts the code no longer calls:\n${missing.join('\n')}`).toEqual([]);
  });
});
