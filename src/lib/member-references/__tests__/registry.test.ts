import { describe, it, expect } from 'vitest';
import { MEMBER_REFERENCE_DOMAINS, type Doc, type RestorePlan } from '@/lib/member-references';
import { FamilyError } from '@/lib/family-errors';
import { removeChoreGroups } from '@/lib/member-references/chores';

const now = '2026-01-01T00:00:00.000Z';

/**
 * One row per registered file: a document naming a person who is leaving
 * (`gone`) and one who stays (`kept`), what removal must leave behind, and
 * what a restore into a family holding only `kept` must decide. The rows are
 * matched against the registry both ways, so a new member-based domain fails
 * here until it declares its policies and a row exercises them.
 */
const CASES: Record<string, { doc: Doc; afterRemoval: Doc; restore: { missing: number; doc?: Doc; evidence?: RestorePlan['evidence'] } }> = {
  'data/config.json': {
    doc: { settings: { calendar: { personSources: { gone: ['c1'], kept: ['c2'] } } } },
    afterRemoval: { settings: { calendar: { personSources: { kept: ['c2'] } } } },
    // Calendar ownership is settled by the family merge on the way in.
    restore: { missing: 0 },
  },
  'data/chores.json': {
    doc: { chores: [
      { id: 'solo', assigneeIds: ['gone'] },
      { id: 'pair', assigneeIds: ['gone', 'kept'], rotation: 'schedule', daysOfWeek: [1, 2], schedule: { gone: [1], kept: [2] } },
      // Goes to a group and names nobody directly: an empty `assigneeIds` is
      // how it is saved, not a chore nobody is left on.
      { id: 'crew', assigneeIds: [], assigneeGroupIds: ['kids'] },
    ] },
    afterRemoval: { chores: [
      { id: 'pair', assigneeIds: ['kept'], rotation: 'fixed', daysOfWeek: [2] },
      { id: 'crew', assigneeIds: [], assigneeGroupIds: ['kids'] },
    ] },
    // Two assignee lists and one schedule name the missing person.
    restore: { missing: 3 },
  },
  'data/chore-completions.json': {
    doc: {
      completions: [{ choreId: 'x', memberId: 'gone' }, { choreId: 'x', memberId: 'kept' }],
      grabs: [{ choreId: 'y', memberId: 'gone' }, { choreId: 'z', memberId: 'kept' }],
    },
    afterRemoval: { completions: [{ choreId: 'x', memberId: 'kept' }], grabs: [{ choreId: 'z', memberId: 'kept' }] },
    restore: { missing: 0, evidence: { historicalOrphans: { policy: 'preserve-ledger-entries-without-creating-members', completions: [{ choreId: 'x', memberId: 'gone' }] } } },
  },
  'data/rewards.json': {
    doc: {
      rewards: [{ id: 'r', memberIds: ['gone', 'kept'], enabled: true }, { id: 'o', memberIds: ['gone'], enabled: true }],
      balances: { gone: 3, kept: 4 },
      goals: { gone: 'o', kept: 'r' },
      redemptions: [{ memberId: 'gone' }],
      adjustments: [{ id: 'a1', memberId: 'gone', delta: 2, at: now }],
      requests: [
        { id: 'q1', rewardId: 'r', rewardName: 'R', emoji: '', cost: 2, memberId: 'gone', memberName: 'Gone', askedAt: now, status: 'waiting' },
        { id: 'q2', rewardId: 'r', rewardName: 'R', emoji: '', cost: 1, memberId: 'kept', memberName: 'Kept', askedAt: now, status: 'waiting' },
      ],
    },
    afterRemoval: {
      // The reward that was only theirs is switched off, not opened to everyone.
      rewards: [{ id: 'r', memberIds: ['kept'], enabled: true }, { id: 'o', memberIds: [], enabled: false }],
      balances: { kept: 4 },
      goals: { kept: 'r' },
      redemptions: [{ memberId: 'gone' }],
      adjustments: [{ id: 'a1', memberId: 'gone', delta: 2, at: now }],
      requests: [{ id: 'q2', rewardId: 'r', rewardName: 'R', emoji: '', cost: 1, memberId: 'kept', memberName: 'Kept', askedAt: now, status: 'waiting' }],
    },
    restore: {
      missing: 0,
      doc: {
        rewards: [{ id: 'r', memberIds: ['kept'], enabled: true }, { id: 'o', memberIds: [], enabled: false }],
        // The two tickets the missing person's request held are theirs again.
        balances: { gone: 5, kept: 4 },
        goals: { kept: 'r' },
        redemptions: [{ memberId: 'gone' }],
        adjustments: [{ id: 'a1', memberId: 'gone', delta: 2, at: now }],
        requests: [{ id: 'q2', rewardId: 'r', rewardName: 'R', emoji: '', cost: 1, memberId: 'kept', memberName: 'Kept', askedAt: now, status: 'waiting' }],
      },
      evidence: {
        historicalOrphans: { policy: 'preserve-ledger-entries-without-creating-members', balances: { gone: 5 } },
        rewardAssignmentRepairs: { policy: 'remove-missing-members-disable-if-none-remain', records: [
          { before: { id: 'r', memberIds: ['gone', 'kept'], enabled: true }, removedMemberIds: ['gone'], disabled: false },
          { before: { id: 'o', memberIds: ['gone'], enabled: true }, removedMemberIds: ['gone'], disabled: true },
        ] },
        savingsGoalRepairs: { policy: 'drop-goal-without-member-or-reward', records: [{ memberId: 'gone', rewardId: 'o', missing: 'member' }] },
        rewardRequestRepairs: { policy: 'drop-request-without-member-and-return-its-tickets', records: [
          { id: 'q1', rewardId: 'r', rewardName: 'R', emoji: '', cost: 2, memberId: 'gone', memberName: 'Gone', askedAt: now, status: 'waiting' },
        ] },
      },
    },
  },
  'data/todos.json': {
    doc: { migratedFromConfig: true, lists: [{
      id: 'list', name: 'List', slug: 'list', repeat: 'never', createdAt: now, updatedAt: now,
      items: [{ id: 'item', text: 'Task', completed: false, createdAt: now, assigneeIds: ['gone', 'kept'] }],
    }] },
    afterRemoval: { migratedFromConfig: true, lists: [{
      id: 'list', name: 'List', slug: 'list', repeat: 'never', createdAt: now, updatedAt: now,
      items: [{ id: 'item', text: 'Task', completed: false, createdAt: now, assigneeIds: ['kept'] }],
    }] },
    restore: { missing: 1 },
  },
  'data/timetables.json': {
    doc: { schools: [], subjects: [], timetables: [{ memberId: 'gone' }, { memberId: 'kept' }] },
    afterRemoval: { schools: [], subjects: [], timetables: [{ memberId: 'kept' }] },
    restore: {
      missing: 0,
      doc: { schools: [], subjects: [], timetables: [{ memberId: 'kept' }] },
      evidence: { timetableRepairs: { policy: 'drop-timetables-whose-person-is-missing', records: [{ before: { memberId: 'gone' }, removedMemberId: 'gone' }] } },
    },
  },
  'data/notes.json': {
    doc: { notes: [
      { id: 'n1', text: 'Dentist at 3:40', authorId: 'gone', pinned: false, important: true, life: '1d', createdAt: now, updatedAt: now, expiresAt: null },
      { id: 'n2', text: 'Tacos Friday?', authorId: 'kept', pinned: false, important: false, life: '1d', createdAt: now, updatedAt: now, expiresAt: null },
    ] },
    afterRemoval: { notes: [
      { id: 'n1', text: 'Dentist at 3:40', pinned: false, important: true, life: '1d', createdAt: now, updatedAt: now, expiresAt: null },
      { id: 'n2', text: 'Tacos Friday?', authorId: 'kept', pinned: false, important: false, life: '1d', createdAt: now, updatedAt: now, expiresAt: null },
    ] },
    restore: { missing: 1 },
  },
  'data/saved-notes/index.json': {
    doc: { keepDrawings: true, notes: [
      { id: 's1', kind: 'drawing', text: '', authorId: 'gone', authorName: 'Mia', postedAt: now, savedAt: now, how: 'auto', bytes: 40 },
      { id: 's2', kind: 'text', text: 'Tacos Friday?', authorId: 'kept', authorName: 'Dad', postedAt: now, savedAt: now, how: 'hand', bytes: 13 },
    ] },
    // The id goes and the name stays: a keepsake still says who made it.
    afterRemoval: { keepDrawings: true, notes: [
      { id: 's1', kind: 'drawing', text: '', authorName: 'Mia', postedAt: now, savedAt: now, how: 'auto', bytes: 40 },
      { id: 's2', kind: 'text', text: 'Tacos Friday?', authorId: 'kept', authorName: 'Dad', postedAt: now, savedAt: now, how: 'hand', bytes: 13 },
    ] },
    // A keepsake never stops a restore: the missing author's id is taken off instead.
    restore: { missing: 0, doc: { keepDrawings: true, notes: [
      { id: 's1', kind: 'drawing', text: '', authorName: 'Mia', postedAt: now, savedAt: now, how: 'auto', bytes: 40 },
      { id: 's2', kind: 'text', text: 'Tacos Friday?', authorId: 'kept', authorName: 'Dad', postedAt: now, savedAt: now, how: 'hand', bytes: 13 },
    ] } },
  },
  'data/meals.json': {
    doc: { savedMeals: [{ id: 'recipe', name: 'Soup', rating: 3 }], plan: [], familyRatings: [
      { mealId: 'recipe', memberId: 'gone', rating: 2, updatedAt: now },
      { mealId: 'recipe', memberId: 'kept', rating: 5, updatedAt: now },
    ] },
    afterRemoval: { savedMeals: [{ id: 'recipe', name: 'Soup', rating: 3 }], plan: [], familyRatings: [
      { mealId: 'recipe', memberId: 'kept', rating: 5, updatedAt: now },
    ] },
    restore: { missing: 1 },
  },
  'data/plugin-member-tokens.json': {
    doc: { plugins: {
      garmin: { gone: { access_token: 'g' }, kept: { access_token: 'k' } },
      strava: { gone: { access_token: 's' } },
    } },
    afterRemoval: { plugins: { garmin: { kept: { access_token: 'k' } } } },
    // Dropped without evidence: the evidence file is no place for a sign-in.
    restore: { missing: 0, doc: { plugins: { garmin: { kept: { access_token: 'k' } } } } },
  },
  'data/phone-keys.json': {
    doc: {
      signedInWith: 'mark', phones: [{ id: 'a', signIn: 's1', memberId: 'gone' }, { id: 'b', memberId: 'kept' }, { id: 'c', memberId: null }], turnedAway: ['s2'],
      gone: [{ id: 'd', goneKey: 'k', since: 1, installId: 'i1', view: { kind: 'kid', memberId: 'gone', everybody: false } }, { id: 'e', goneKey: null, since: 2, installId: 'i2', view: { kind: 'kid', memberId: 'kept', everybody: false } }, { id: 'f', goneKey: 'k', since: 3, installId: null, view: null }],
    },
    // The phone stays signed in and only stops saying whose it is. What is kept of one that went comes back in kid view for nobody.
    afterRemoval: {
      signedInWith: 'mark', phones: [{ id: 'a', signIn: 's1', memberId: null }, { id: 'b', memberId: 'kept' }, { id: 'c', memberId: null }], turnedAway: ['s2'],
      gone: [{ id: 'd', goneKey: 'k', since: 1, installId: 'i1', view: { kind: 'kid', memberId: null, everybody: false } }, { id: 'e', goneKey: null, since: 2, installId: 'i2', view: { kind: 'kid', memberId: 'kept', everybody: false } }, { id: 'f', goneKey: 'k', since: 3, installId: null, view: null }],
    },
    restore: { missing: 0, doc: {
      signedInWith: 'mark', phones: [{ id: 'a', signIn: 's1', memberId: null }, { id: 'b', memberId: 'kept' }, { id: 'c', memberId: null }], turnedAway: ['s2'],
      gone: [{ id: 'd', goneKey: 'k', since: 1, installId: 'i1', view: { kind: 'kid', memberId: null, everybody: false } }, { id: 'e', goneKey: null, since: 2, installId: 'i2', view: { kind: 'kid', memberId: 'kept', everybody: false } }, { id: 'f', goneKey: 'k', since: 3, installId: null, view: null }],
    } },
  },
};

describe('meal votes with a bad row', () => {
  const domain = MEMBER_REFERENCE_DOMAINS.find((d) => d.path === 'data/meals.json')!;
  const kept = { mealId: 'recipe', memberId: 'kept', rating: 5, updatedAt: now };
  const doc: Doc = { savedMeals: [], plan: [], familyRatings: [
    { mealId: 'recipe', memberId: 'gone', rating: 2, updatedAt: now },
    { mealId: 'recipe', memberId: 'gone', rating: 99, updatedAt: 'never' },
    kept,
  ] };

  it('still lets a person be removed, taking their real votes along', () => {
    expect(domain.removeMembers(doc, new Set(['gone']))).toEqual({ savedMeals: [], plan: [], familyRatings: [kept] });
  });
});

describe('chores handed to a group', () => {
  const domain = MEMBER_REFERENCE_DOMAINS.find((entry) => entry.path === 'data/chores.json')!;

  it('stops a restore that names a group the restored family does not have', () => {
    const doc = { chores: [{ id: 'crew', name: 'Dishes', assigneeIds: [], assigneeGroupIds: ['kids', 'teens'] }] };
    const plan = domain.planRestore(doc, new Set(['kept']), new Set(['kids']));
    expect(plan.missing).toHaveLength(1);
    expect(plan.missing[0]).toContain('assigneeGroupIds');
    expect(plan.missing[0]).toContain('"teens"');
    expect(plan.missing[0]).not.toContain('"kids"');
  });

  it('stops a restore whose schedule has a row for a group the restored family does not have', () => {
    const doc = { chores: [{ id: 'crew', name: 'Dishes', assigneeIds: [], assigneeGroupIds: ['kids'], rotation: 'schedule', groupSchedule: { kids: [1], teens: [2] } }] };
    const plan = domain.planRestore(doc, new Set(['kept']), new Set(['kids']));
    expect(plan.missing).toHaveLength(1);
    expect(plan.missing[0]).toContain('groupSchedule');
    expect(plan.missing[0]).toContain('"teens"');
    expect(() => domain.planRestore({ chores: [{ id: 'crew', assigneeIds: [], groupSchedule: { kids: [9] } }] }, new Set(), new Set(['kids']))).toThrow(FamilyError);
  });

  it('keeps a schedule with a group row when the last person on it leaves', () => {
    const chore = { id: 'mix', assigneeIds: ['gone'], assigneeGroupIds: ['kids'], rotation: 'schedule', daysOfWeek: [1, 2], schedule: { gone: [1] }, groupSchedule: { kids: [2] } };
    expect(domain.removeMembers({ chores: [chore] }, new Set(['gone']))).toEqual({ chores: [
      { id: 'mix', assigneeIds: [], assigneeGroupIds: ['kids'], rotation: 'schedule', daysOfWeek: [2], groupSchedule: { kids: [2] } },
    ] });
  });

  it('takes a removed group off the schedule, along with the days only it covered', () => {
    const base = { assigneeGroupIds: ['kids'], rotation: 'schedule', daysOfWeek: [1, 2, 3], groupSchedule: { kids: [3] } };
    const doc = { chores: [
      { id: 'pair', ...base, assigneeIds: ['ann', 'ben'], schedule: { ann: [1], ben: [2] } },
      // One person left alone goes back to a fixed chore on that person's days.
      { id: 'one', ...base, assigneeIds: ['ann'], schedule: { ann: [1] } },
      // Nobody left: the chore stays, fixed, so its name and days are not lost.
      { id: 'none', ...base, assigneeIds: [] },
      { id: 'other', assigneeIds: [], assigneeGroupIds: ['teens'], rotation: 'schedule', daysOfWeek: [4], groupSchedule: { teens: [4] } },
    ] };
    expect(removeChoreGroups(doc, new Set(['kids']))).toEqual({ chores: [
      { id: 'pair', assigneeIds: ['ann', 'ben'], rotation: 'schedule', daysOfWeek: [1, 2], schedule: { ann: [1], ben: [2] } },
      { id: 'one', assigneeIds: ['ann'], rotation: 'fixed', daysOfWeek: [1] },
      { id: 'none', assigneeIds: [], rotation: 'fixed', daysOfWeek: [1, 2, 3] },
      doc.chores[3],
    ] });
    expect(removeChoreGroups(doc, new Set(['nobody']))).toBe(doc);
  });

  it('refuses a removal when a saved group list is not a list of ids', () => {
    expect(() => domain.removeMembers({ chores: [{ id: 'crew', assigneeIds: [], assigneeGroupIds: 'kids' }] }, new Set(['gone']))).toThrow();
  });
});

describe('savings goals', () => {
  const domain = MEMBER_REFERENCE_DOMAINS.find((entry) => entry.path === 'data/rewards.json')!;

  it('drops a goal naming a reward the restored file does not have, and keeps the rest', () => {
    const doc = { rewards: [{ id: 'r', memberIds: [], enabled: true }], balances: {}, goals: { kept: 'vanished' }, redemptions: [] };
    const plan = domain.planRestore(doc, new Set(['kept']), new Set());
    expect(plan.doc).toEqual({ rewards: doc.rewards, balances: {}, redemptions: [] });
    expect(plan.evidence).toEqual({ savingsGoalRepairs: { policy: 'drop-goal-without-member-or-reward', records: [{ memberId: 'kept', rewardId: 'vanished', missing: 'reward' }] } });
  });

  it('leaves the goals key out once the last person saving is removed', () => {
    const doc = { rewards: [{ id: 'r', memberIds: [], enabled: true }], balances: { gone: 1 }, goals: { gone: 'r' }, redemptions: [] };
    expect(domain.removeMembers(doc, new Set(['gone']))).toEqual({ rewards: doc.rewards, balances: {}, redemptions: [] });
  });

  it('refuses goals that are not a member mapping', () => {
    const doc = { rewards: [], balances: {}, goals: ['r'], redemptions: [] };
    expect(() => domain.planRestore(doc, new Set(['kept']), new Set())).toThrow('Reward goals must be a member mapping.');
  });
});

describe('notes board', () => {
  const domain = MEMBER_REFERENCE_DOMAINS.find((entry) => entry.path === 'data/notes.json')!;
  const note = (overrides: Doc = {}): Doc => ({ id: 'n1', text: 'Dentist at 3:40', pinned: false, important: false, life: '1d', createdAt: now, updatedAt: now, expiresAt: null, ...overrides });

  it('refuses to restore a board that would not pass the store check, with its plain reason', () => {
    expect(() => domain.planRestore({ notes: [note({ text: '   ' })] }, new Set(['kept']), new Set())).toThrow('Note 1 is missing its text');
    expect(() => domain.planRestore({ notes: [note(), note()] }, new Set(['kept']), new Set())).toThrow('Note 2 repeats the id of another note');
    expect(() => domain.planRestore({ notes: 'nope' }, new Set(['kept']), new Set())).toThrow('Notes must be an object with a notes array');
  });

  it('names the note by its text and id when its author is missing', () => {
    const plan = domain.planRestore({ notes: [note({ authorId: 'gone' })] }, new Set(['kept']), new Set());
    expect(plan.missing).toEqual(['data/notes.json, notes[0] "Dentist at 3:40" (id "n1"), authorId: "gone"']);
  });

  it('leaves a note posted by nobody alone on removal and on restore', () => {
    const doc = { notes: [note()] };
    expect(domain.removeMembers(doc, new Set(['gone']))).toEqual(doc);
    expect(domain.planRestore(doc, new Set(), new Set())).toEqual({ missing: [], evidence: {} });
  });
});

describe('member reference registry', () => {
  it('lists every file this suite knows about, and nothing else', () => {
    expect(MEMBER_REFERENCE_DOMAINS.map((domain) => domain.path)).toEqual(Object.keys(CASES));
  });

  it('names each file once, under the data root', () => {
    const paths = MEMBER_REFERENCE_DOMAINS.map((domain) => domain.path);
    expect(new Set(paths).size).toBe(paths.length);
    for (const path of paths) expect(path).toMatch(/^data\/[a-z-]+(\/[a-z-]+)?\.json$/);
  });

  describe.each(MEMBER_REFERENCE_DOMAINS.map((domain) => [domain.path, domain] as const))('%s', (path, domain) => {
    const { doc, afterRemoval, restore } = CASES[path];
    const gone = new Set(['gone']);
    const family = new Set(['kept']);
    const groups = new Set(['kids']);

    it('removes a person the way its policy says, without touching the input', () => {
      const before = JSON.stringify(doc);
      expect(domain.removeMembers(doc, gone)).toEqual(afterRemoval);
      expect(JSON.stringify(doc)).toBe(before);
    });

    it('changes nothing when nobody is removed', () => {
      expect(domain.removeMembers(doc, new Set())).toEqual(doc);
    });

    it('plans a restore the way its policy says, without touching the input', () => {
      const before = JSON.stringify(doc);
      const plan = domain.planRestore(doc, family, groups);
      expect(plan.missing).toHaveLength(restore.missing);
      for (const entry of plan.missing) expect(entry).toContain('"gone"');
      expect(plan.doc).toEqual(restore.doc);
      expect(plan.evidence).toEqual(restore.evidence ?? {});
      expect(JSON.stringify(doc)).toBe(before);
    });

    it('has nothing to repair or refuse when everyone is present', () => {
      expect(domain.planRestore(doc, new Set(['gone', 'kept']), groups)).toEqual({ missing: [], evidence: {} });
    });

    it(`treats a document in another shape as "${domain.unreadable}" says`, () => {
      const stranger: Doc = { unrelated: true };
      if (domain.unreadable === 'skip') {
        expect(domain.removeMembers(stranger, gone)).toBe(stranger);
        expect(domain.planRestore(stranger, family, groups)).toEqual({ missing: [], evidence: {} });
      } else {
        expect(() => domain.removeMembers(stranger, gone)).toThrow(FamilyError);
        let status: unknown;
        try { domain.removeMembers(stranger, gone); } catch (error) { status = (error as FamilyError).status; }
        expect(status).toBe(409);
      }
    });
  });
});
