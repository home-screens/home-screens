import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs';
import path from 'path';
import { expect, type APIResponse, type APIRequestContext } from '@playwright/test';
import type { ScreenConfiguration } from '@/types/config';
import type { TimetableData } from '@/types/timetables';
import { NOTE_LIFE_MS, type Note, type NoteLife } from '@/types/notes';
import type { TimerView } from '@/types/timers';
import { localDate } from './dates';

export async function getConfig(request: APIRequestContext): Promise<ScreenConfiguration> {
  const res = await request.get('/api/config');
  expect(res.ok()).toBe(true);
  return res.json();
}

export async function putConfig(request: APIRequestContext, config: ScreenConfiguration): Promise<void> {
  const res = await request.put('/api/config', { data: config });
  // Status and body in the message: a bare ok() assertion hid what the server
  // answered every time this setup call failed in a full run.
  expect(res.ok(), `PUT /api/config answered ${res.status()}: ${(await res.text()).slice(0, 300)}`).toBe(true);
}

/**
 * Secrets live in `data/secrets.json`, outside config.json, so the per-test
 * `PUT /api/config` reset leaves whatever an earlier spec in the same worker
 * seeded. A spec that asserts a key is missing has to clear it first, or it
 * passes or fails on file ordering.
 */
export async function clearSecrets(request: APIRequestContext, keys: string[]): Promise<void> {
  for (const key of keys) {
    const res = await request.delete('/api/secrets', { data: { key } });
    expect(res.ok()).toBe(true);
  }
}

/**
 * A member + a daily fixed-rotation chore assigned to them. A fixed daily chore
 * appears in "today"'s list regardless of the calendar date, so specs can assert
 * the chore name deterministically. Seeded via `PUT /api/chores/data`.
 */
export const CHORE_DATA = {
  members: [{ id: 'm1', name: 'Avery', emoji: '🦊', color: '#f59e0b' }],
  chores: [{
    id: 'c1',
    name: 'Feed the dog',
    emoji: '🐶',
    points: 1,
    frequency: 'daily',
    daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
    timeOfDay: 'anytime',
    assigneeIds: ['m1'],
    rotation: 'fixed',
  }],
};

/** Seed fixed identities in the worker's isolated store, before navigating. */
export function seedFamily(sandboxDir: string, members: unknown[] = CHORE_DATA.members, groups: unknown[] = []): void {
  const now = '2026-01-01T00:00:00.000Z';
  const directory = path.join(sandboxDir, 'data');
  mkdirSync(directory, { recursive: true });
  writeFileSync(path.join(directory, 'family.json'), JSON.stringify({
    members: members.map((member) => ({ createdAt: now, updatedAt: now, ...(member as object) })),
    ...(groups.length > 0 ? { groups: groups.map((group) => ({ createdAt: now, updatedAt: now, ...(group as object) })) } : {}),
    migrated: true,
  }, null, 2));
}

/** Chore definitions only: members belong to seedFamily and /api/family. */
export async function seedChores(request: APIRequestContext, data: unknown = { chores: CHORE_DATA.chores }): Promise<APIResponse> {
  const d = data as { chores: unknown[] };
  // A whole-list write quotes the revision it was built from.
  const current = await request.get('/api/chores/data');
  expect(current.ok(), `GET /api/chores/data answered ${current.status()}`).toBe(true);
  const { revision } = await current.json() as { revision: string };
  const res = await request.put('/api/chores/data', {
    data: { chores: d.chores, force: d.chores.length === 0, revision },
  });
  expect(res.ok(), `PUT /api/chores/data answered ${res.status()}: ${(await res.text()).slice(0, 300)}`).toBe(true);
  return res;
}

/** Seed the two stores together while keeping deterministic fixture references. */
export async function seedHouseholdChores(request: APIRequestContext, sandboxDir: string, data: unknown = CHORE_DATA): Promise<APIResponse> {
  const d = data as { members: unknown[]; chores: unknown[]; groups?: unknown[] };
  seedFamily(sandboxDir, d.members, d.groups ?? []);
  return seedChores(request, { chores: d.chores });
}

/**
 * The rewards file for the seeded kid: two rewards (one they can afford with
 * their 10 tickets, one nobody can) and three redemptions, newest first,
 * stamped relative to now because the store drops anything older than 90 days.
 * Written straight to `data/rewards.json`: the API only records a redemption
 * by spending a balance.
 */
export function seedRedemptions(sandboxDir: string, names: string[] = ['Movie night', 'Ice cream trip', 'Stay up late']): void {
  const [member] = CHORE_DATA.members;
  const directory = path.join(sandboxDir, 'data');
  mkdirSync(directory, { recursive: true });
  writeFileSync(path.join(directory, 'rewards.json'), JSON.stringify({
    rewards: [
      { id: 'reward-candy', name: 'Candy', emoji: '', cost: 2, description: '', memberIds: [], enabled: true },
      { id: 'reward-book', name: 'New Book', emoji: '', cost: 50, description: '', memberIds: [], enabled: true },
    ],
    balances: { [member.id]: 10 },
    redemptions: names.map((rewardName, i) => ({
      id: `red-${i}`,
      rewardId: `reward-${i}`,
      rewardName,
      memberId: member.id,
      memberName: member.name,
      cost: 5,
      redeemedAt: new Date(Date.now() - (i + 1) * 3_600_000).toISOString(),
    })),
  }, null, 2));
}

/**
 * One saved meal planned for today. The default week/today meal-planner views
 * filter the plan to the current week, so the plan date is stamped to "today"
 * at call time rather than a fixed string that would fall out of the window.
 * Seeded via `PUT /api/meals/data`.
 */
export function mealData() {
  return {
    savedMeals: [{ id: 'meal-1', name: 'Spaghetti Night', emoji: '🍝', prepTime: 25 }],
    plan: [{ slot: 'dinner', mealId: 'meal-1', date: localDate(0) }],
  };
}

export async function seedMeals(request: APIRequestContext, data: unknown = mealData()): Promise<void> {
  // `force` for the same reason as seedChores: /api/meals/data carries the
  // identical empty-overwrite guard.
  const d = data as { savedMeals?: unknown[]; plan?: unknown[] } | null;
  const isEmpty = Array.isArray(d?.savedMeals) && d.savedMeals.length === 0
    && Array.isArray(d?.plan) && d.plan.length === 0;
  // A write of savedMeals/plan quotes the revision it was built from.
  const current = await request.get('/api/meals/data');
  expect(current.ok()).toBe(true);
  const { revision } = await current.json() as { revision: string };
  const res = await request.put('/api/meals/data', {
    data: { ...(d ?? {}), ...(isEmpty ? { force: true } : {}), revision },
  });
  expect(res.ok()).toBe(true);
}

/**
 * Replace the reward definitions. A whole-list write quotes the revision it
 * was built from, which `GET /api/rewards` hands out.
 */
export async function seedRewards(request: APIRequestContext, rewards: unknown[]): Promise<void> {
  const current = await request.get('/api/rewards');
  expect(current.ok(), `GET /api/rewards answered ${current.status()}`).toBe(true);
  const { revision } = await current.json() as { revision: string };
  const res = await request.put('/api/rewards/data', {
    data: { rewards, force: rewards.length === 0, revision },
  });
  expect(res.ok(), `PUT /api/rewards/data answered ${res.status()}: ${(await res.text()).slice(0, 300)}`).toBe(true);
}

/** The list every todo fixture points at. */
export const E2E_TODO_LIST_ID = 'e2e-todo-list';

export interface TodoSeedItem {
  id: string;
  text: string;
  completed?: boolean;
  dueDate?: string;
  /** Family member ids; see `TodoSeed.members`. */
  assigneeIds?: string[];
}

export interface TodoSeed {
  lists?: Array<{ id?: string; name: string; color?: string; repeat?: 'never' | 'daily' | 'weekly'; items: TodoSeedItem[] }>;
  /** Written to the family roster (`data/family.json`), the store initials are read from. */
  members?: Array<{ id: string; name: string; color?: string; emoji?: string }>;
}

/** Default seed: one list, one open item, one done item. */
export function todoSeed(): TodoSeed {
  return {
    lists: [{
      id: E2E_TODO_LIST_ID,
      name: 'E2E TODO',
      items: [
        { id: 'a', text: 'ACTIVE ITEM', completed: false },
        { id: 'b', text: 'DONE ITEM', completed: true },
      ],
    }],
  };
}

/**
 * Seed the shared to-do store. Unlike chores and meals this writes the
 * worker's private `data/todos.json` directly: the API mints list ids, and
 * a fixture row has to name its list up front (`listId` in the module
 * config), so the ids must be chosen here. The server reads the file on
 * every request, so the next poll sees it.
 */
export function seedTodos(sandboxDir: string, seed: TodoSeed = todoSeed()): void {
  const now = new Date().toISOString();
  const lists = (seed.lists ?? []).map((l, i) => ({
    id: l.id ?? `e2e-todo-list-${i}`,
    name: l.name,
    slug: l.name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'list',
    color: l.color,
    items: l.items.map((it) => ({
      id: it.id,
      text: it.text,
      completed: !!it.completed,
      completedAt: it.completed ? now : undefined,
      createdAt: now,
      dueDate: it.dueDate,
      assigneeIds: it.assigneeIds,
    })),
    repeat: l.repeat ?? 'never',
    createdAt: now,
    updatedAt: now,
  }));
  const dataDir = path.join(sandboxDir, 'data');
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(path.join(dataDir, 'todos.json'), JSON.stringify({ lists, migratedFromConfig: true }, null, 2));
  if (seed.members) {
    seedFamily(sandboxDir, seed.members.map((m, i) => ({ color: SEED_MEMBER_COLORS[i % SEED_MEMBER_COLORS.length], ...m })));
  }
}

/** Default swatches for seeded members that name none (the roster's own first few). */
const SEED_MEMBER_COLORS = ['#f472b6', '#60a5fa', '#4ade80', '#fbbf24', '#a78bfa'];

/** The two people the default notes seed names as authors. */
export const E2E_NOTE_MEMBERS = {
  sam: { id: 'notes-sam', name: 'Sam', color: '#f472b6' },
  riley: { id: 'notes-riley', name: 'Riley', color: '#60a5fa' },
} as const;

/**
 * The texts of the default notes seed, one per kind of note. Plain sentences
 * that share no word with the module's own labels ("Pinned", "Important",
 * "Notes", "Someone"), so a text match can only be the note itself.
 */
export const E2E_NOTE_TEXTS = {
  /** Pinned, by Sam, posted three hours ago, kept until taken down. */
  pinned: 'Grandma visits on Friday',
  /** Important, by Riley, posted two hours ago, for three days. */
  important: 'Dentist at four today',
  /** By nobody in particular, posted an hour ago, for one day: the newest note. */
  plain: 'Pizza is in the fridge',
} as const;

export interface NoteSeedItem {
  /** Omitted = `e2e-note-<index>`. */
  id?: string;
  text: string;
  authorId?: string;
  pinned?: boolean;
  important?: boolean;
  /** Omitted = '1d', the store's own default. */
  life?: NoteLife;
  /** How long ago the note was posted, in minutes. Omitted = 60. */
  ageMinutes?: number;
  /**
   * When the note leaves the wall, in minutes from now: negative for a note
   * already gone. Omitted = worked out from `life` and the posting time, the
   * way the store does it (`keep` never leaves).
   */
  expiresInMinutes?: number;
}

export interface NotesSeed {
  notes?: NoteSeedItem[];
  /** Written to the family roster (`data/family.json`), where the wall reads authors' names and colours. */
  members?: Array<{ id: string; name: string; color?: string; emoji?: string }>;
}

/** The day notes `seedDayNotes` writes by default, on today and tomorrow. */
export const E2E_DAY_NOTES = { today: 'E2E DAY NOTE TODAY', tomorrow: 'E2E DAY NOTE TOMORROW' } as const;

/**
 * Seed the calendar's day notes: the worker's private `data/day-notes.json`,
 * keyed by days from today on this machine's clock (the sandbox sets no
 * household zone, so the hub's day is the browser's), one note or several
 * per day. Written through a rename like the store's own writes, so the
 * file's ETag and the heartbeat's `dayNotes` revision always move.
 */
export function seedDayNotes(sandboxDir: string, byOffset: Record<number, string | string[]> = { 0: E2E_DAY_NOTES.today, 1: E2E_DAY_NOTES.tomorrow }): void {
  const notes: Array<{ id: string; date: string; text: string }> = [];
  for (const [offset, texts] of Object.entries(byOffset)) {
    const date = localDate(Number(offset));
    for (const text of [texts].flat()) notes.push({ id: `e2e-day-note-${notes.length + 1}`, date, text });
  }
  const dataDir = path.join(sandboxDir, 'data');
  mkdirSync(dataDir, { recursive: true });
  const file = path.join(dataDir, 'day-notes.json');
  writeFileSync(`${file}.e2e-tmp`, JSON.stringify({ notes }, null, 2));
  renameSync(`${file}.e2e-tmp`, file);
}

/** Default seed: one pinned note, one important note and one from nobody, by two people. */
export function notesSeed(): NotesSeed {
  return {
    members: [E2E_NOTE_MEMBERS.sam, E2E_NOTE_MEMBERS.riley],
    notes: [
      { id: 'e2e-note-pinned', text: E2E_NOTE_TEXTS.pinned, authorId: E2E_NOTE_MEMBERS.sam.id, pinned: true, life: 'keep', ageMinutes: 180 },
      { id: 'e2e-note-important', text: E2E_NOTE_TEXTS.important, authorId: E2E_NOTE_MEMBERS.riley.id, important: true, life: '3d', ageMinutes: 120 },
      { id: 'e2e-note-plain', text: E2E_NOTE_TEXTS.plain, life: '1d', ageMinutes: 60 },
    ],
  };
}

/**
 * Seed the family notes board. Like the to-do seed this writes the worker's
 * private `data/notes.json` directly rather than posting: the API stamps
 * every note "now", and the wall's order, its ages and its expiry are all
 * about time, so a fixture has to choose when each note was posted and when
 * it leaves. Written through a rename like the store's own writes, so the
 * file's signature (and with it the board's ETag and the heartbeat's
 * `notes` revision) always moves. `{}` empties the board and leaves the
 * roster alone.
 */
export function seedNotes(sandboxDir: string, seed: NotesSeed = notesSeed()): void {
  const now = Date.now();
  const notes: Note[] = (seed.notes ?? []).map((n, i) => {
    const posted = now - (n.ageMinutes ?? 60) * 60_000;
    const life = n.life ?? '1d';
    const expires = n.expiresInMinutes !== undefined
      ? now + n.expiresInMinutes * 60_000
      : life === 'keep' ? null : posted + NOTE_LIFE_MS[life];
    return {
      id: n.id ?? `e2e-note-${i}`,
      text: n.text,
      ...(n.authorId ? { authorId: n.authorId } : {}),
      pinned: !!n.pinned,
      important: !!n.important,
      life,
      createdAt: new Date(posted).toISOString(),
      updatedAt: new Date(posted).toISOString(),
      expiresAt: expires === null ? null : new Date(expires).toISOString(),
    };
  });
  const dataDir = path.join(sandboxDir, 'data');
  mkdirSync(dataDir, { recursive: true });
  const file = path.join(dataDir, 'notes.json');
  writeFileSync(`${file}.e2e-tmp`, JSON.stringify({ notes }, null, 2));
  renameSync(`${file}.e2e-tmp`, file);
  if (seed.members) {
    seedFamily(sandboxDir, seed.members.map((m, i) => ({ color: SEED_MEMBER_COLORS[i % SEED_MEMBER_COLORS.length], ...m })));
  }
}

/**
 * The people the timetable fixtures name. A timetable points at a person by
 * family member id and holds nothing else about them, so the ids are fixed
 * here: a fixture row has to name the people it shows up front, and the
 * editor mints its own ids.
 */
export const E2E_TIMETABLE_MEMBER_IDS = {
  leon: 'leon',
  emma: 'emma',
  mia: 'mia',
  paul: 'paul',
  lina: 'lina',
  jonas: 'jonas',
} as const;

/** The two people `timetableSeed()` gives a week to, in card order. */
export const E2E_TIMETABLE_SEED_MEMBER_IDS: string[] = [
  E2E_TIMETABLE_MEMBER_IDS.leon,
  E2E_TIMETABLE_MEMBER_IDS.mia,
];

/** The schools both seeds use: one secondary with A/B weeks, one primary with after-school care. */
export const E2E_TIMETABLE_SCHOOL_IDS = { secondary: 'gar', primary: 'ggs' } as const;

/** The household behind both seeds. Colours are roster swatches, one each. */
const TIMETABLE_PEOPLE: Record<keyof typeof E2E_TIMETABLE_MEMBER_IDS, { id: string; name: string; color: string }> = {
  leon: { id: E2E_TIMETABLE_MEMBER_IDS.leon, name: 'Leon', color: '#60a5fa' },
  emma: { id: E2E_TIMETABLE_MEMBER_IDS.emma, name: 'Emma', color: '#f472b6' },
  mia: { id: E2E_TIMETABLE_MEMBER_IDS.mia, name: 'Mia', color: '#fbbf24' },
  paul: { id: E2E_TIMETABLE_MEMBER_IDS.paul, name: 'Paul', color: '#4ade80' },
  lina: { id: E2E_TIMETABLE_MEMBER_IDS.lina, name: 'Lina', color: '#a78bfa' },
  jonas: { id: E2E_TIMETABLE_MEMBER_IDS.jonas, name: 'Jonas', color: '#fb923c' },
};

export interface TimetableSeed {
  /** Written verbatim to `data/timetables.json`. Left out, nothing is saved, which is the first-run state. */
  data?: TimetableData;
  /** Written to the family roster. Every `memberId` in `data` has to be here; left out, the roster is left alone. */
  members?: Array<{ id: string; name: string; color?: string; emoji?: string }>;
}

/** Nothing saved: what a household that has never opened the timetables page has. */
const EMPTY_TIMETABLE_DATA: TimetableData = { schools: [], subjects: [], timetables: [] };

const TIMETABLE_FIXTURE_DIR = path.resolve(__dirname, '..', 'fixtures', 'timetables');

function timetableFixture(name: string): TimetableData {
  return JSON.parse(readFileSync(path.join(TIMETABLE_FIXTURE_DIR, `${name}.json`), 'utf8')) as TimetableData;
}

/**
 * Default seed: two kids at two schools. Leon is at the secondary school, so
 * he carries A and B weeks, a class room and a lunch period; Mia is at the
 * primary school, so she carries subject pictures and after-school care.
 * Both have lessons every school day, so an assertion holds whichever day the
 * real clock lands on.
 */
export function timetableSeed(): Required<TimetableSeed> {
  return { data: timetableFixture('two-kids'), members: [TIMETABLE_PEOPLE.leon, TIMETABLE_PEOPLE.mia] };
}

/**
 * The sample household the display audit renders: both schools, the full
 * subject list, and a week each for Leon, Emma, Mia, Paul and Jonas. Lina is
 * in the roster without one.
 */
export function timetableHouseholdSeed(): Required<TimetableSeed> {
  return { data: timetableFixture('sample-household'), members: Object.values(TIMETABLE_PEOPLE) };
}

/**
 * Seed the timetable store. Like the to-do store this writes the worker's
 * private `data/timetables.json` directly rather than going through the API:
 * a fixture row has to name the people and the school ids it points at up
 * front, and a save through the API mints its own. The people go in through
 * `seedFamily`, since a timetable names a person by family member id and
 * holds nothing else about them.
 *
 * `{ members }` on its own seeds people with no timetables, and `{}` clears
 * the store while leaving the roster as it is, which are the two empty states.
 *
 * Call this INSIDE the test body. The auto `resetFamily` fixture empties the
 * family before every test through the real removal cascade, and that cascade
 * deletes the timetables of everyone it removes, so a seed from a `beforeAll`
 * or any other module-level setup is gone before the test starts.
 */
export function seedTimetables(sandboxDir: string, seed: TimetableSeed = timetableSeed()): void {
  if (seed.members) {
    seedFamily(sandboxDir, seed.members.map((m, i) => ({ color: SEED_MEMBER_COLORS[i % SEED_MEMBER_COLORS.length], ...m })));
  }
  const dataDir = path.join(sandboxDir, 'data');
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(path.join(dataDir, 'timetables.json'), JSON.stringify(seed.data ?? EMPTY_TIMETABLE_DATA, null, 2));
}

/**
 * A single calendar event spanning today, for stubbing `/api/calendar`. The
 * calendar views only surface events within a few days / the agenda window of
 * the test clock, so the date is stamped at call time rather than hardcoded.
 * Returns the bare `CalendarEvent[]` array the route serves.
 */
export function todayCalendarEvents() {
  const start = new Date();
  start.setHours(0, 1, 0, 0);
  const end = new Date();
  end.setDate(end.getDate() + 1);
  end.setHours(23, 59, 0, 0);
  const iso = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}T${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:00`;
  return [{
    id: 'evt-1',
    title: 'Dentist Appointment',
    start: iso(start),
    end: iso(end),
    allDay: false,
    location: '123 Main St',
    calendarColor: '#4073ff',
    sourceId: 'cal-primary',
    sourceName: 'Personal',
  }];
}

/**
 * Simulate a display heartbeat by posting a status report the way a Pi kiosk
 * does. requireDisplayAuth is a no-op while auth is disabled, so no token is
 * needed. The remote control surface gates its screen-nav buttons on a live
 * heartbeat (screenCount > 0 and a non-null status), so a spec that clicks
 * "Next screen" must seed one first. With no `?display=` param and no body
 * displayId this lands in the default `__default__` slot the single-display
 * remote polls.
 */
export async function postHeartbeat(
  request: APIRequestContext,
  overrides: {
    screenCount?: number;
    currentIndex?: number;
    display?: string;
    displayState?: 'active' | 'dimmed' | 'asleep';
    /** Extra heartbeat facts the remote confirms against (see DisplayStatus). */
    brightness?: number;
    timerSessionId?: string | null;
    activeAlerts?: number;
    activeProfile?: string | null;
    /** A schedule chose `activeProfile` (the manual pick waits for it). */
    profileScheduled?: boolean;
  } = {},
): Promise<void> {
  const {
    screenCount = 2, currentIndex = 0, display, displayState = 'active',
    brightness, timerSessionId, activeAlerts, activeProfile = null, profileScheduled = false,
  } = overrides;
  // A specific `display` lands the heartbeat in that display's statusMap slot
  // (via ?display= and a matching body displayId); omit it for the default
  // __default__ slot the single-display remote polls.
  const url = display ? `/api/display/status?display=${encodeURIComponent(display)}` : '/api/display/status';
  const res = await request.post(url, {
    data: {
      ...(display ? { displayId: display } : {}),
      currentScreen: { index: currentIndex, id: `screen-${currentIndex}`, name: `Screen ${currentIndex}` },
      screenCount,
      activeProfile,
      profileScheduled,
      displayState,
      timestamp: Date.now(),
      ...(brightness !== undefined ? { brightness } : {}),
      ...(timerSessionId !== undefined ? { timerSessionId } : {}),
      ...(activeAlerts !== undefined ? { activeAlerts } : {}),
    },
  });
  expect(res.ok()).toBe(true);
}

/**
 * Seed a display shared-state snapshot into the hub the way a Pi kiosk does: a
 * status heartbeat carrying a `sharedState` field. recordSharedStateReport
 * replaces the whole slot, so each call is the latest snapshot.
 * requireDisplayAuth is a no-op while auth is disabled.
 *
 * ALWAYS pass a per-file-unique `display` id (with a matching entry in
 * `config.displays` and a `?display=<id>` editor URL): the worker's server is
 * shared by every spec file the worker runs, and the hub's snapshot slots
 * have no reset seam: a seed into the default `__default__` slot would leak
 * into any later file whose test expects "never reported" there.
 */
export async function seedDisplaySharedState(
  request: APIRequestContext,
  entries: Record<string, string>,
  display?: string,
  /** Optional provider-health snapshot, keyed by plugin id: rides the same
   *  heartbeat field the real reporter uses (recordProviderHealthReport). */
  providerHealth?: Record<string, { message: string; since: number }>,
): Promise<void> {
  const now = Date.now();
  const sharedState: Record<string, { value: string; updatedAt: number }> = {};
  for (const [key, value] of Object.entries(entries)) sharedState[key] = { value, updatedAt: now };
  const url = display
    ? `/api/display/status?display=${encodeURIComponent(display)}`
    : '/api/display/status';
  const res = await request.post(url, {
    data: {
      ...(display ? { displayId: display } : {}),
      currentScreen: { index: 0, id: 's1', name: 'S1' },
      screenCount: 1,
      displayState: 'active',
      timestamp: now,
      sharedState,
      ...(providerHealth ? { providerHealth } : {}),
    },
  });
  expect(res.ok()).toBe(true);
}

/** Whether the hub holds a completion of `choreId` by `memberId` on `date` (local `YYYY-MM-DD`). */
export async function completionExists(
  request: APIRequestContext,
  choreId: string,
  memberId: string,
  date: string,
): Promise<boolean> {
  const res = await request.get('/api/chores');
  const completions = (await res.json()).completions as Array<{ choreId: string; memberId: string; date: string }>;
  return completions.some((c) => c.choreId === choreId && c.memberId === memberId && c.date === date);
}

/** Delete every one of the family's own icons. */
export async function clearIcons(request: APIRequestContext): Promise<void> {
  const { icons } = await (await request.get('/api/custom-icons')).json() as { icons: Array<{ id: string }> };
  for (const icon of icons) expect((await request.delete(`/api/custom-icons/${icon.id}`)).ok()).toBe(true);
}

/** Start a silent quick timer on the hub, without going through the start UI. */
export async function startQuickTimer(
  request: APIRequestContext,
  opts: { durationSec: number; view: TimerView; targets?: 'all' | string[] },
): Promise<void> {
  const { durationSec, view, targets = 'all' } = opts;
  const res = await request.post('/api/timers/session', {
    data: { action: 'start', kind: 'quick', durationSec, targets, view, sound: false },
  });
  expect(res.ok()).toBe(true);
}

/**
 * The remote door's sign-in cookie (`name=value`, as the hub set it) for a
 * browser's cookie jar. Its name starts `__Host-`, which a browser keeps
 * only with Secure, Path=/ and no Domain, so it is put in that way, for the
 * door's address alone. (A test's door speaks http on this computer, which a
 * browser counts as safe enough to send it back.)
 */
export function doorCookieForBrowser(cookie: string, door: string): { name: string; value: string; domain: string; path: string; secure: boolean; httpOnly: boolean; sameSite: 'Lax' } {
  const at = cookie.indexOf('=');
  const name = cookie.slice(0, at);
  if (name !== '__Host-hs-session') throw new Error(`The door set "${name}" and not its own sign-in cookie.`);
  return { name, value: cookie.slice(at + 1), domain: new URL(door).hostname, path: '/', secure: true, httpOnly: true, sameSite: 'Lax' };
}
