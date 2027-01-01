import { describe, it, expect } from 'vitest';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { BACKUP_SECTIONS, type BackupSectionKey } from '../backup-sections';
import { MEMBER_REFERENCE_DOMAINS } from '../member-references';

/**
 * Data files the app keeps that a backup deliberately leaves out, each with
 * the reason. A new store under `data/` has to be named here or get a row in
 * `BACKUP_SECTIONS`; this is what makes forgetting a restore impossible.
 */
const NOT_IN_A_BACKUP: Record<string, string> = {
  'data/secrets.json': 'the credentials section, exported and encrypted on its own',
  'data/auth.json': 'the credentials section',
  'data/display-walls.json': 'which browsers this hub has let in as walls. It belongs to this hub and those browsers: on the same hub a restore leaves it alone, and on a rebuilt hub the restore that brings back the password starts the changeover window, so the same walls are let back in with no click',
  'data/modules.json': 'which modules and services this hub offers, written by whoever runs it. It describes the hub, not the household, so a backup from another hub must not loosen or tighten it',
  'data/phone-keys.json': "the phones signed in to this hub, with a hash of each one's key. A restore never brings one back, and one that changes the password signs them all out",
  'data/phone-news.json': 'the last day the signed-in phones were told that all chores are done, bookkeeping of the hub that told them',
  'data/phone-schedule.json': 'which daily summaries and event reminders the signed-in phones were already sent in the last two days, bookkeeping of the hub that sent them',
  'data/remote-access.json': "this hub's link to the remote access service. The key in it names this one hub, so a restored or rebuilt hub links again and a backup never carries a key somebody else could use",
  'data/remote-access-offer.json': "a grown-up's yes to offering remote access on this hub. A rebuilt hub links again, so it is asked again by the same link",
  'data/grown-up-code.json': 'the grown-up code, kept with this hub like the password, so a restore keeps the code the household set here',
  'data/icloud-accounts.json': 'the credentials section',
  'data/google-tokens.json': 'the credentials section',
  'data/plugin-member-tokens.json': 'the credentials section, which leaves out anyone not in the restored family',
  'data/google-picker-tokens.json': 'the credentials section',
  'data/onedrive-tokens.json': 'the credentials section',
  'data/restart-needed.json': 'whether this device is waiting on a restart',
  'data/saved-notes/index.json': 'the savedNotes section, in every bundle: a restore adds its notes to the ones the hub has and never replaces the file',
  'data/custom-icons/index.json': 'the customIcons section, which carries pictures and is checked by the icon store',
  'data/timer-session.json': 'the running timer, hot state that is only right on the device it runs on',
  'data/backup-state.json': 'when this device last made a backup',
  'data/auto-update-state.json': 'this device\'s update bookkeeping',
  'data/auto-update-setting.json': 'this device\'s update bookkeeping',
  'data/system-update.json': 'the last update of this Raspberry Pi itself',
  'data/system-update-check.json': 'what updates were waiting for this Raspberry Pi',
  'data/auto-backup-state.json': 'this device\'s automatic backup bookkeeping',
  'data/auto-backup-secrets.json': 'the credentials section (its backup password and storage folder; the download link stays with the hub)',
  'data/update-notification-state.json': 'this device\'s update bookkeeping',
  'data/telemetry.json': 'this device\'s anonymous id',
  'data/family-transaction.json': 'the write journal',
  'data/family-migration.json': 'evidence a restore writes, never restored',
  'data/background-cache.json': 'downloaded pictures, fetched again',
  'data/school-holidays.json': 'a cache, fetched again',
  'data/icloud-albums.json': 'a cache of what each shared album holds, read from iCloud again',
  'data/weather-today.json': 'a cache, fetched again',
  'data/plugins/installed.json': 'installed plugins, whose bundles live beside it and are installed again',
};

async function dataFilesNamedInLib(): Promise<Set<string>> {
  const root = path.join(process.cwd(), 'src', 'lib');
  const found = new Set<string>();
  async function walk(dir: string) {
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { if (entry.name !== '__tests__') await walk(full); continue; }
      if (!entry.name.endsWith('.ts')) continue;
      const source = await fs.readFile(full, 'utf8');
      for (const match of source.matchAll(/['"`](data\/[A-Za-z0-9_./-]+\.json)['"`]/g)) found.add(match[1]);
    }
  }
  await walk(root);
  return found;
}

describe('backup sections', () => {
  it('has one row for every section of the bundle, each at its own file', () => {
    // The literal makes tsc list every key of BackupContent here, so a section
    // added to the type without a row fails to compile, and the other way
    // round fails below.
    const sections: Record<BackupSectionKey, true> = {
      config: true, family: true, chores: true, choreCompletions: true, meals: true, rewards: true,
      routines: true, todos: true, notes: true, dayNotes: true, hiddenEvents: true, timetables: true,
    };
    expect(BACKUP_SECTIONS.map((section) => section.key).sort()).toEqual(Object.keys(sections).sort());
    expect(new Set(BACKUP_SECTIONS.map((section) => section.path)).size).toBe(BACKUP_SECTIONS.length);
  });

  it('covers every data file the app keeps, or the file says why it is left out', async () => {
    const restored = new Set<string>(BACKUP_SECTIONS.map((section) => section.path));
    const unaccounted = [...await dataFilesNamedInLib()].filter((file) => !restored.has(file) && !(file in NOT_IN_A_BACKUP));
    expect(unaccounted, 'give each a BACKUP_SECTIONS row or a reason in NOT_IN_A_BACKUP').toEqual([]);
    const stale = Object.keys(NOT_IN_A_BACKUP).filter((file) => restored.has(file));
    expect(stale, 'listed as left out but has a row').toEqual([]);
  });

  it('restores every file that names a family member', () => {
    // Saved notes come back through their own section, merged by the restore,
    // and each person's plugin sign-ins with the other saved keys. Phones are
    // never restored: the plan clears whose each one is in the file here.
    const restored = new Set<string>([...BACKUP_SECTIONS.map((section) => section.path), 'data/saved-notes/index.json', 'data/plugin-member-tokens.json', 'data/phone-keys.json']);
    for (const domain of MEMBER_REFERENCE_DOMAINS) expect(restored, domain.path).toContain(domain.path);
  });

  it('holds each section to a rule and reports it as a plain sentence', () => {
    for (const section of BACKUP_SECTIONS) {
      const error = section.validate('not a document');
      expect(error, section.key).toEqual(expect.any(String));
      expect(error, section.key).toMatch(/ /);
    }
  });
});
