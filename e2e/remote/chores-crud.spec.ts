import { test, expect } from '../fixtures';
import { localDate } from '../helpers/dates';
import type { APIRequestContext, Page } from '@playwright/test';
import type { ChoreDefinition } from '@/types/config';
import { completionExists, putConfig, seedChores, seedHouseholdChores, seedRewards } from '../helpers/api';
import { confirmSheet } from '../helpers/remote';
import { baseConfig, choreChartModule, makeScreen } from '../helpers/config-fixtures';
import { SETTLE_MS } from '../helpers/timing';

/**
 * /remote chore & reward management: the UI-CRUD + persistence round-trip
 * layer. Data-shape/reset semantics are covered at the lib level
 * (src/lib/__tests__/{chore,reward}-data.test.ts); these specs drive the real
 * ChoresTab / ChoresManageView / RewardsView UI and assert the write reaches
 * the on-disk stores the display reads back.
 *
 * ChoresTab is rendered on BOTH /remote (isAdmin) and /chores (kid). The final
 * block pins the dual-context invariant: the kid surface cannot manage or
 * backdate.
 */

const ONE_MEMBER = {
  members: [{ id: 'm1', name: 'Avery', emoji: '🦊', color: '#f59e0b' }],
  chores: [],
};

const TWO_MEMBERS = {
  members: [
    { id: 'm1', name: 'Avery', emoji: '🦊', color: '#f59e0b' },
    { id: 'm2', name: 'Blair', emoji: '🐼', color: '#3b82f6' },
  ],
  chores: [],
};

// A member + a fixed daily chore (appears in "today" regardless of date).
const MEMBER_AND_CHORE = {
  members: [{ id: 'm1', name: 'Avery', emoji: '🦊', color: '#f59e0b' }],
  chores: [{
    id: 'c1',
    name: 'Feed the dog',
    emoji: '🐶',
    points: 3,
    frequency: 'daily',
    daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
    timeOfDay: 'anytime',
    assigneeIds: ['m1'],
    rotation: 'fixed',
  }],
};

async function getChoreData(request: APIRequestContext) {
  const res = await request.get('/api/chores/data');
  expect(res.ok()).toBe(true);
  const family = await request.get('/api/family');
  expect(family.ok()).toBe(true);
  return { ...(await res.json()), members: (await family.json()).members } as {
    members: Array<{ id: string; name: string }>;
    chores: Array<{ id: string; name: string; assigneeIds: string[]; rotation: string }>;
  };
}

/**
 * Enter Chores tab → Manage sub-view (admin-only).
 *
 * Pass `members` (how many people the test seeded) whenever the test goes on
 * to tap "Add chore". That button sends you to Family while the family list
 * is still empty, so a tap that beats the list never opens the chore form and
 * the spec times out filling a name field that is not there.
 */
async function openManage(page: Page, members?: number) {
  await page.getByRole('button', { name: 'Chores', exact: true }).click();
  await page.getByRole('tab', { name: 'Manage', exact: true }).click();
  if (members !== undefined) await expect(page.getByRole('tab', { name: `Family ${members}`, exact: true })).toBeVisible();
}

/**
 * Open the blank chore form from Manage. The bottom-of-list button reads
 * "Write your own" while the list is empty (the starter card sits above it)
 * and "Add chore" once chores exist, so match either.
 */
async function openChoreForm(page: Page) {
  await page.getByRole('button', { name: /^(Write your own|Add Chore)$/ }).first().click();
}

test.beforeEach(async ({ request }) => {
  // A chore-chart module in config is what surfaces the Chores tab on /remote.
  await putConfig(request, baseConfig({
    screens: [makeScreen('s1', 'S1', [choreChartModule()])],
  }));
  await request.get('/api/display/commands'); // drain queue from a prior test
});

// ── Members ───────────────────────────────────────────────────────────

test('admin adds a member and it round-trips to family.json', async ({ page, request }) => {
  await page.goto('/remote?tab=control');
  await openManage(page);

  await page.getByRole('tab', { name: /^Family \d+$/ }).click();
  await page.getByRole('button', { name: 'Add person' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Charlie');
  // The list-add and overlay-save buttons share the name "Add Member"; the
  // overlay renders after the list, so the save is the last match.
  await page.getByTestId('family-manager').getByRole('button', { name: 'Save', exact: true }).click();

  await expect
    .poll(async () => (await getChoreData(request)).members.map((m) => m.name))
    .toContain('Charlie');
});

// The save that fails happens in Manage, so the warning has to be visible in
// Manage. It previously rendered only inside the Today sub-view's non-empty
// branch, which is unreachable from here: the member vanished on reload with
// nothing on screen to say why.
test('a failed member save warns in the sub-view where the edit happened', async ({ page }) => {
  await page.route('**/api/family', async (route) => {
    if (route.request().method() === 'PUT') {
      await route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"nope"}' });
      return;
    }
    await route.fallback();
  });

  await page.goto('/remote?tab=control');
  await openManage(page);

  await page.getByRole('tab', { name: /^Family \d+$/ }).click();
  await page.getByRole('button', { name: 'Add person' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Charlie');
  await page.getByTestId('family-manager').getByRole('button', { name: 'Save', exact: true }).click();

  // Not getByRole('alert'): Next's route announcer is also role="alert". The
  // hub's own sentence is never shown; an answer without a refusal code gets
  // the surface's fallback in the family's language.
  await expect(page.getByTestId('family-manager').getByRole('status')).toHaveText("That didn't save. Try again.");
});

test('admin edits a member name and it round-trips', async ({ page, request, sandboxDir }) => {
  await seedHouseholdChores(request, sandboxDir, ONE_MEMBER);
  await page.goto('/remote?tab=control');
  await openManage(page);

  await page.getByRole('tab', { name: /^Family \d+$/ }).click();
  await page.getByRole('button', { name: 'Edit Avery' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Avery Rose');
  await page.getByRole('button', { name: 'Save', exact: true }).click();

  await expect
    .poll(async () => (await getChoreData(request)).members.map((m) => m.name))
    .toContain('Avery Rose');
});

test('admin deletes a member and it round-trips', async ({ page, request, sandboxDir }) => {
  await seedHouseholdChores(request, sandboxDir, ONE_MEMBER);
  await page.goto('/remote?tab=control');
  await openManage(page);

  await page.getByRole('tab', { name: /^Family \d+$/ }).click();
  await page.getByRole('button', { name: 'Remove Avery?' }).click();
  // The overlay's delete button and the ConfirmSheet's confirm both read
  // "Delete Member", scope to the sheet so the click waits for it.
  await page.getByTestId('confirm-sheet').getByRole('button', { name: 'Remove person' }).click();

  await expect
    .poll(async () => (await getChoreData(request)).members.length)
    .toBe(0);
});

// ── Chores ────────────────────────────────────────────────────────────

test('admin adds a chore assigned to a member and it round-trips', async ({ page, request, sandboxDir }) => {
  // "Add chore" is a no-op with zero members, so seed one first.
  await seedHouseholdChores(request, sandboxDir, ONE_MEMBER);
  await page.goto('/remote?tab=control');
  await openManage(page, 1);

  await openChoreForm(page);
  await page.getByPlaceholder('Chore name…').fill('Water the plants');
  await page.getByRole('button', { name: 'Avery' }).click(); // assignee toggle
  await page.getByRole('button', { name: 'Add chore' }).last().click();

  await expect
    .poll(async () => {
      const chore = (await getChoreData(request)).chores.find((c) => c.name === 'Water the plants');
      return chore?.assigneeIds ?? null;
    })
    .toEqual(['m1']);
});

// A group is saved as a group, never as the people in it: storing the
// expansion is what would stop a later group member from getting the chore.
test('admin gives a chore to a group and it is saved as the group, with its rotation kept', async ({ page, request, sandboxDir }) => {
  await seedHouseholdChores(request, sandboxDir, {
    ...TWO_MEMBERS,
    groups: [{ id: 'g-kids', name: 'Kids', memberIds: ['m1', 'm2'] }],
  });
  await page.goto('/remote?tab=control');
  await openManage(page, 2);

  await openChoreForm(page);
  await page.getByPlaceholder('Chore name…').fill('Empty the dishwasher');
  await page.getByRole('button', { name: /^Kids/ }).click();

  // One group of two is two people, so taking turns is on offer.
  const rotation = page.locator('select').filter({ has: page.locator('option[value="rotate-weekly"]') });
  // Ticking the group does not tick its people, so each one says the group has them.
  await expect(page.getByText('In Kids', { exact: true })).toHaveCount(2);
  await rotation.selectOption('rotate-weekly');
  await page.getByRole('button', { name: 'Add chore' }).last().click();

  await expect
    .poll(async () => {
      const chore = (await getChoreData(request)).chores.find((c) => c.name === 'Empty the dishwasher') as
        { assigneeIds: string[]; assigneeGroupIds?: string[]; rotation: string } | undefined;
      return chore ? [chore.assigneeIds, chore.assigneeGroupIds, chore.rotation] : null;
    })
    .toEqual([[], ['g-kids'], 'rotate-weekly']);

  // The list names the group, not a blank "who" line.
  await expect(page.getByRole('button', { name: 'Edit Empty the dishwasher' })).toContainText('Kids');
});

test('removing a group says how many chores go to it and leaves them in the list with nobody on them', async ({ page, request, sandboxDir }) => {
  await seedHouseholdChores(request, sandboxDir, {
    ...TWO_MEMBERS,
    groups: [{ id: 'g-kids', name: 'Kids', memberIds: ['m1', 'm2'] }],
    chores: [{
      id: 'gc1', name: 'Empty the dishwasher', emoji: '', points: 1, frequency: 'daily',
      daysOfWeek: [0, 1, 2, 3, 4, 5, 6], timeOfDay: 'anytime',
      assigneeIds: [], assigneeGroupIds: ['g-kids'], rotation: 'fixed',
    }],
  });
  await page.goto('/remote?tab=control');
  await openManage(page, 2);
  await page.getByRole('tab', { name: 'Family 2', exact: true }).click();

  await page.getByRole('button', { name: 'Remove Kids?' }).click();
  const sheet = page.getByTestId('confirm-sheet');
  await expect(sheet).toContainText('1 chore goes to Kids');
  await sheet.getByRole('button', { name: 'Remove group' }).click();

  await expect
    .poll(async () => (await getChoreData(request)).chores.find((c) => c.id === 'gc1'))
    .toEqual(expect.not.objectContaining({ assigneeGroupIds: expect.anything() }));

  // The chore list picked up the change, so a later chore save is not refused
  // as stale, and the row says nobody has it rather than showing a blank.
  await page.getByRole('tab', { name: /^Chores 1/ }).click();
  await expect(page.getByRole('button', { name: 'Edit Empty the dishwasher' })).toContainText('Nobody yet');
  await page.getByRole('button', { name: 'Edit Empty the dishwasher' }).click();
  await page.getByRole('button', { name: 'Avery' }).click();
  await page.getByTestId('form-overlay').getByRole('button', { name: 'Save', exact: true }).click();
  await expect
    .poll(async () => (await getChoreData(request)).chores.find((c) => c.id === 'gc1')?.assigneeIds)
    .toEqual(['m1']);
});

test('picking a group nobody is in yet warns that the chore would go to no one', async ({ page, request, sandboxDir }) => {
  await seedHouseholdChores(request, sandboxDir, { ...ONE_MEMBER, groups: [{ id: 'g-cousins', name: 'Cousins', memberIds: [] }] });
  await page.goto('/remote?tab=control');
  await openManage(page, 1);
  await openChoreForm(page);
  await page.getByPlaceholder('Chore name…').fill('Walk the dog');
  await expect(page.getByText('Everyone in a group gets the chore.', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: /^Cousins/ }).click();
  await expect(page.getByText('Nobody is in the group you picked yet', { exact: false })).toBeVisible();
  // Naming a person as well means somebody has it, so the warning goes.
  await page.getByRole('button', { name: /Avery$/ }).click();
  await expect(page.getByText('Nobody is in the group you picked yet', { exact: false })).toHaveCount(0);
});

// A group gets a row of its own on a schedule, saved as the group: storing
// its people as rows is what would leave a later group member with no days.
test('a group gets its own row on a schedule and is saved with its days', async ({ page, request, sandboxDir }) => {
  await seedHouseholdChores(request, sandboxDir, {
    ...TWO_MEMBERS,
    groups: [{ id: 'g-kids', name: 'Kids', memberIds: ['m1', 'm2'] }],
    chores: [{
      id: 'sc1', name: 'Dishes', emoji: '', points: 1, frequency: 'daily', daysOfWeek: [1, 2],
      timeOfDay: 'anytime', assigneeIds: ['m1', 'm2'], rotation: 'schedule', schedule: { m1: [1], m2: [2] },
    }],
  });
  await page.goto('/remote?tab=control');
  await openManage(page, 2);
  await page.getByRole('button', { name: 'Edit Dishes' }).click();

  await page.getByRole('button', { name: 'Add Kids to the schedule' }).click();
  const row = page.getByTestId('schedule-group-g-kids');
  await row.getByRole('button', { name: 'Kids, Wed' }).click();
  await row.getByRole('button', { name: 'Kids, Fri' }).click();
  await expect(row.getByRole('button', { name: 'Kids, Wed' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('form-overlay').getByRole('button', { name: 'Save', exact: true }).click();

  await expect
    .poll(async () => {
      const chore = (await getChoreData(request)).chores.find((c) => c.id === 'sc1') as ChoreDefinition | undefined;
      return chore && { groups: chore.assigneeGroupIds, rows: chore.groupSchedule, people: chore.schedule, days: chore.daysOfWeek };
    })
    .toEqual({ groups: ['g-kids'], rows: { 'g-kids': [3, 5] }, people: { m1: [1], m2: [2] }, days: [1, 2, 3, 5] });
  await expect(page.getByText('Kids, Avery, Blair', { exact: false })).toBeVisible();

  // Taking it off the schedule keeps the group picked rather than dropping it.
  await page.getByRole('button', { name: 'Edit Dishes' }).click();
  await page.locator('select').filter({ has: page.locator('option[value="schedule"]') }).selectOption('fixed');
  await expect(page.getByRole('button', { name: /^Kids/ })).toHaveAttribute('aria-pressed', 'true');
});

// A group row's days are edits like any other: leaving has to ask first, and
// taking the last day away has to say why Save went grey.
test('changing only a group row on a schedule counts as an unsaved change', async ({ page, request, sandboxDir }) => {
  await seedHouseholdChores(request, sandboxDir, {
    ...TWO_MEMBERS,
    groups: [{ id: 'g-kids', name: 'Kids', memberIds: ['m1', 'm2'] }],
    chores: [{
      id: 'sc1', name: 'Dishes', emoji: '', points: 1, frequency: 'daily', daysOfWeek: [3],
      timeOfDay: 'anytime', assigneeIds: [], assigneeGroupIds: ['g-kids'], rotation: 'schedule', groupSchedule: { 'g-kids': [3] },
    }],
  });
  await page.goto('/remote?tab=control');
  await openManage(page, 2);
  await page.getByRole('button', { name: 'Edit Dishes' }).click();

  // An untouched form offers Back; one with an edit offers Cancel and asks first.
  await expect(page.getByRole('button', { name: 'Back' })).toBeVisible();
  await page.getByTestId('schedule-group-g-kids').getByRole('button', { name: 'Kids, Fri' }).click();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByText('Discard changes?')).toBeVisible();
  await page.getByRole('button', { name: 'Keep editing' }).click();

  const row = page.getByTestId('schedule-group-g-kids');
  await row.getByRole('button', { name: 'Kids, Fri' }).click();
  await row.getByRole('button', { name: 'Kids, Wed' }).click();
  await expect(page.getByText('Add at least one person or group to the schedule')).toBeVisible();
  await expect(page.getByTestId('form-overlay').getByRole('button', { name: 'Save', exact: true })).toBeDisabled();

  // Unticking the last day leaves the row where it was; taking it off is its own button.
  await expect(row).toBeVisible();
  await page.getByRole('button', { name: 'Take Kids off the schedule' }).click();
  await expect(row).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Add Kids to the schedule' })).toBeVisible();
});

test('a household with no groups sees no Groups block on the chore form', async ({ page, request, sandboxDir }) => {
  await seedHouseholdChores(request, sandboxDir, ONE_MEMBER);
  await page.goto('/remote?tab=control');
  await openManage(page, 1);
  await openChoreForm(page);
  await expect(page.getByRole('button', { name: 'Avery' })).toBeVisible();
  await expect(page.getByText('Groups', { exact: true })).toHaveCount(0);
});

test('admin edits a chore name and it round-trips', async ({ page, request, sandboxDir }) => {
  await seedHouseholdChores(request, sandboxDir, MEMBER_AND_CHORE);
  await page.goto('/remote?tab=control');
  await openManage(page);

  await page.getByRole('button', { name: 'Edit Feed the dog' }).click();
  await page.getByPlaceholder('Chore name…').fill('Feed the cat');
  await page.getByTestId('form-overlay').getByRole('button', { name: 'Save', exact: true }).click();

  await expect
    .poll(async () => (await getChoreData(request)).chores.map((c) => c.name))
    .toContain('Feed the cat');
});

/* Two phones editing the chore list. The other renamed the chore first; this
 * phone's rename is built from its older copy, so the hub refuses it and the
 * phone shows the current list with a note to make the change again. Nothing
 * either phone saved is lost, and the change can be made again on the fresh
 * copy without reloading. */
test('a chore edit made from an older copy is refused and the newer list shown', async ({ page, request, sandboxDir }) => {
  await seedHouseholdChores(request, sandboxDir, MEMBER_AND_CHORE);
  await page.goto('/remote?tab=control');
  await openManage(page);

  // The other phone saves first; its write moves the revision this page holds.
  await seedChores(request, { chores: [{ ...MEMBER_AND_CHORE.chores[0], name: 'Walk the dog' }] });

  await page.getByRole('button', { name: 'Edit Feed the dog' }).click();
  await page.getByPlaceholder('Chore name…').fill('Feed the cat');
  await page.getByTestId('form-overlay').getByRole('button', { name: 'Save', exact: true }).click();

  await expect(page.getByText("Someone else changed the chores. Your last change wasn't saved. Please try it again.")).toBeVisible();
  await expect(page.getByRole('button', { name: 'Edit Walk the dog' })).toBeVisible();
  expect((await getChoreData(request)).chores.map((c) => c.name)).toEqual(['Walk the dog']);

  // Made again on the copy the hub handed over, the change lands.
  await page.getByRole('button', { name: 'Edit Walk the dog' }).click();
  await page.getByPlaceholder('Chore name…').fill('Feed the cat');
  await page.getByTestId('form-overlay').getByRole('button', { name: 'Save', exact: true }).click();
  await expect
    .poll(async () => (await getChoreData(request)).chores.map((c) => c.name))
    .toEqual(['Feed the cat']);
});

test('admin explicitly deletes the last chore with force and it round-trips', async ({ page, request, sandboxDir }) => {
  await seedHouseholdChores(request, sandboxDir, MEMBER_AND_CHORE);
  await page.goto('/remote?tab=control');
  await openManage(page);

  await page.getByRole('button', { name: 'Edit Feed the dog' }).click();
  await page.getByRole('button', { name: 'Delete chore' }).click();
  const saved = page.waitForResponse((response) => response.url().endsWith('/api/chores/data') && response.request().method() === 'PUT');
  await confirmSheet(page).getByRole('button', { name: 'Delete', exact: true }).click();
  const response = await saved;
  expect(response.request().postDataJSON()).toEqual({ chores: [], force: true, revision: expect.any(String) });
  expect(response.ok()).toBe(true);

  await expect
    .poll(async () => (await getChoreData(request)).chores.length)
    .toBe(0);
});

for (const [label, reloadBody] of [['malformed', {}], ['empty', { chores: [] }]] as const) {
  test(`a family rename followed by ${label} chore data cannot force an empty overwrite`, async ({ page, request, sandboxDir }) => {
    await seedHouseholdChores(request, sandboxDir, MEMBER_AND_CHORE);
    await page.goto('/remote?tab=control');
    await openManage(page);
    await page.getByRole('tab', { name: /^Family \d+$/ }).click();
    await page.getByRole('button', { name: 'Edit Avery' }).click();
    await page.getByLabel('Name', { exact: true }).fill('Avery Rose');

    // Only corrupt the browser's post-save reload. A reload that is not a
    // chore snapshot (no list, or no revision to quote) is a failed reload:
    // it is neither shown as an empty list nor sent back as one.
    let puts = 0;
    await page.route('**/api/chores/data', async (route) => {
      if (route.request().method() === 'GET') {
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(reloadBody) });
      } else {
        if (route.request().method() === 'PUT') puts += 1;
        await route.fallback();
      }
    });
    await page.getByTestId('family-manager').getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByText("That didn't save. Try again.")).toBeVisible();
    await expect(page.getByRole('button', { name: 'Chores', exact: true })).toBeVisible();
    expect(puts).toBe(0);

    const persisted = await getChoreData(request);
    expect(persisted.chores).toEqual(MEMBER_AND_CHORE.chores);
    expect(persisted.members[0].name).toBe('Avery Rose');
    await page.unroute('**/api/chores/data');
    await page.reload();
    await openManage(page);
    await expect(page.getByRole('button', { name: 'Edit Feed the dog' })).toBeVisible();
  });
}

// ── Rotation ──────────────────────────────────────────────────────────

test('a single-assignee chore saves as fixed rotation', async ({ page, request, sandboxDir }) => {
  await seedHouseholdChores(request, sandboxDir, ONE_MEMBER);
  await page.goto('/remote?tab=control');
  await openManage(page, 1);

  await openChoreForm(page);
  await page.getByPlaceholder('Chore name…').fill('Solo chore');
  await page.getByRole('button', { name: 'Avery' }).click();

  // With one assignee the Rotation control never mounts and the save coerces
  // rotation to 'fixed' (see useChoreForm.submit).
  await expect(page.getByText('Rotation', { exact: true })).toBeHidden();
  await page.getByRole('button', { name: 'Add chore' }).last().click();

  await expect
    .poll(async () => {
      const chore = (await getChoreData(request)).chores.find((c) => c.name === 'Solo chore');
      return chore?.rotation ?? null;
    })
    .toBe('fixed');
});

test('a multi-assignee chore can be set to rotate daily and it round-trips', async ({ page, request, sandboxDir }) => {
  await seedHouseholdChores(request, sandboxDir, TWO_MEMBERS);
  await page.goto('/remote?tab=control');
  await openManage(page, 2);

  await openChoreForm(page);
  await page.getByPlaceholder('Chore name…').fill('Take out trash');
  await page.getByRole('button', { name: 'Avery' }).click();
  await page.getByRole('button', { name: 'Blair' }).click();

  // The Rotation <select> only mounts once ≥2 assignees are chosen. Target it
  // by an option only it carries.
  const rotationSelect = page.locator('select').filter({
    has: page.locator('option', { hasText: 'Fixed (all do it)' }),
  });
  await expect(rotationSelect).toBeVisible();
  await rotationSelect.selectOption({ label: 'Rotate daily' });
  await page.getByRole('button', { name: 'Add chore' }).last().click();

  await expect
    .poll(async () => {
      const chore = (await getChoreData(request)).chores.find((c) => c.name === 'Take out trash');
      return chore?.rotation ?? null;
    })
    .toBe('rotate-daily');
});

// ── Points display ────────────────────────────────────────────────────

test('the Today list shows a chore\'s ticket value', async ({ page, request, sandboxDir }) => {
  await seedHouseholdChores(request, sandboxDir, MEMBER_AND_CHORE); // 3-point fixed daily chore
  await page.goto('/remote?tab=control');
  await page.getByRole('button', { name: 'Chores', exact: true }).click();
  // Today is the default sub-view; the ticket pill renders when showPoints is on.
  await expect(page.getByText('Feed the dog')).toBeVisible();
  await expect(page.getByText('3 tickets')).toBeVisible();
});

// ── Rewards ───────────────────────────────────────────────────────────

test('admin creates a reward and it round-trips to rewards.json', async ({ page, request, sandboxDir }) => {
  await seedHouseholdChores(request, sandboxDir, ONE_MEMBER);
  await page.goto('/remote?tab=control');
  await page.getByRole('button', { name: 'Chores', exact: true }).click();
  // Outer chores sub-nav → Rewards (unambiguous: RewardsView isn't mounted yet).
  await page.getByRole('tab', { name: 'Rewards', exact: true }).click();

  // The inner rewards nav's own tab is "Edit list": the outer sub-nav owns the
  // word "Rewards", so no scoping dance is needed to tell them apart.
  await page.getByRole('tab', { name: 'Edit list', exact: true }).click();

  await page.getByRole('button', { name: 'Add reward' }).click();
  await page.getByPlaceholder('e.g. Extra screen time').fill('Ice Cream Trip');
  await page.getByPlaceholder('10').fill('5');
  await page.getByTestId('form-overlay').getByRole('button', { name: 'Add reward' }).click();

  await expect
    .poll(async () => {
      const res = await request.get('/api/rewards');
      const rewards = (await res.json()).rewards as Array<{ name: string; cost: number }>;
      return rewards.find((r) => r.name === 'Ice Cream Trip')?.cost ?? null;
    })
    .toBe(5);
});

test('admin redeems a reward and it records a redemption', async ({ page, request, sandboxDir }) => {
  await seedHouseholdChores(request, sandboxDir, ONE_MEMBER);
  // Seed a reward and a balance directly so this spec is independent of the
  // create-reward flow.
  await seedRewards(request, [{
        id: 'r1', name: 'Movie Night', emoji: '🎬', cost: 2,
        description: '', memberIds: [], enabled: true,
      }]);
  await request.post('/api/rewards/data', { data: { memberId: 'm1', amount: 5 } });

  await page.goto('/remote?tab=control');
  await page.getByRole('button', { name: 'Chores', exact: true }).click();
  await page.getByRole('tab', { name: 'Rewards', exact: true }).click();

  // Redeem is the default rewards sub-view; the reward row is a button named
  // for the reward, enabled because the balance (5) covers the cost (2).
  await page.getByRole('button', { name: /Movie Night/ }).click();
  await confirmSheet(page).getByRole('button', { name: /Redeem/ }).click();

  await expect
    .poll(async () => {
      const res = await request.get('/api/rewards');
      const body = await res.json();
      return (body.redemptions as Array<{ rewardName: string; memberId: string }>)
        .map((r) => r.rewardName);
    })
    .toContain('Movie Night');
});

// ── Dual-context invariant + kid-friendly language ────────────────────

test('kid /chores view hides all management affordances', async ({ page, request, sandboxDir }) => {
  await seedHouseholdChores(request, sandboxDir, MEMBER_AND_CHORE);
  await page.goto('/chores');

  // The chore is visible (kids see today's list) …
  await expect(page.getByText('Feed the dog')).toBeVisible();
  // … but the Manage sub-view and its add controls are gone.
  await expect(page.getByRole('tab', { name: 'Manage', exact: true })).toBeHidden();
  await expect(page.getByRole('button', { name: 'Add chore' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Add person' })).toHaveCount(0);
});

test('kid /chores rewards view exposes only redeem and history, not management', async ({ page, request, sandboxDir }) => {
  await seedHouseholdChores(request, sandboxDir, ONE_MEMBER);
  await page.goto('/chores');
  await page.getByRole('tab', { name: 'Rewards', exact: true }).click();

  await expect(page.getByRole('tab', { name: 'Get a reward', exact: true })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'History', exact: true })).toBeVisible();
  // Manage-tickets and Balances are admin-only inner tabs.
  await expect(page.getByRole('tab', { name: 'Balances', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Add reward' })).toHaveCount(0);
});

test('kid cannot check off a chore on a past day', async ({ page, request, sandboxDir }) => {
  await seedHouseholdChores(request, sandboxDir, MEMBER_AND_CHORE); // fixed daily chore, appears on every day

  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  const yISO = `${yesterday.getFullYear()}-${String(yesterday.getMonth() + 1).padStart(2, '0')}-${String(yesterday.getDate()).padStart(2, '0')}`;

  await page.goto('/chores');
  // Today the chore is an interactive toggle for the kid …
  await expect(page.getByRole('button', { name: 'Mark complete: Feed the dog' })).toBeVisible();

  // … navigate to yesterday. Kids get a Yesterday/Today toggle instead of the
  // grown-up 90-day strip.
  await page.getByRole('tab', { name: 'Yesterday', exact: true }).click();

  // The chore still renders, but as a read-only row (canEdit = !isViewingPast ||
  // isAdmin → false here), so no toggle button exists in either state.
  await expect(page.getByText('Feed the dog')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Mark complete: Feed the dog' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Completed: Feed the dog' })).toHaveCount(0);

  // Tapping the read-only row must not persist a backdated completion.
  await page.getByText('Feed the dog').click();
  const res = await request.get('/api/chores');
  const completions = (await res.json()).completions as Array<{ choreId: string; date: string }>;
  expect(completions.some((c) => c.choreId === 'c1' && c.date === yISO)).toBe(false);
});

test('the chore & reward management UI avoids developer jargon', async ({ page, request, sandboxDir }) => {
  await seedHouseholdChores(request, sandboxDir, MEMBER_AND_CHORE);
  await page.goto('/remote?tab=control');

  // These family surfaces are used by kids; no "admin"/"permission"/"backfill".
  // The body check covers the current view plus any open overlay (both stay in
  // the DOM), so opening a form is enough to sweep its labels too.
  const body = page.locator('body');
  const expectNoJargon = async () => {
    await expect(body).not.toContainText(/\badmin\b/i);
    await expect(body).not.toContainText(/\bpermission\b/i);
    await expect(body).not.toContainText(/\bbackfill\b/i);
  };

  // Chore list + chore edit form (Manage defaults to the Chores section).
  await openManage(page);
  await page.getByRole('button', { name: 'Edit Feed the dog' }).click();
  await expect(page.getByPlaceholder('Chore name…')).toBeVisible();
  await expectNoJargon();
  await page.getByRole('button', { name: 'Back' }).click();
  await expect(page.getByPlaceholder('Chore name…')).toBeHidden(); // let the overlay unmount

  // The family list.
  await page.getByRole('tab', { name: /^Family \d+$/ }).click();
  await expectNoJargon();

  // Reward add form.
  await page.getByRole('tab', { name: 'Rewards', exact: true }).click();
  await page.getByRole('tab', { name: 'Edit list', exact: true }).click();
  await page.getByRole('button', { name: 'Add reward' }).click();
  await expect(page.getByPlaceholder('e.g. Extra screen time')).toBeVisible();
  await expectNoJargon();
});

// ── Backdating & history navigation (admin) ───────────────────────────
//
// Admins keep edit rights on past days (`canEdit = !isViewingPast || isAdmin`,
// the inverse of the kid-block already pinned above). These specs use their own
// member/chore IDs: chore-completions.json persists per-worker across tests, so
// unique IDs keep one test's backdated completion from bleeding into another.

/** Yesterday as both a YYYY-MM-DD key and the long label the history strip renders. */
function yesterdayInfo() {
  const y = new Date();
  y.setDate(y.getDate() - 1);
  const iso = `${y.getFullYear()}-${String(y.getMonth() + 1).padStart(2, '0')}-${String(y.getDate()).padStart(2, '0')}`;
  // Matches ChoreHistoryNav's tile format under the default en-US formatting locale.
  const label = new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric' }).format(y);
  // The history banner uses the shorter month form ("Monday, Sep 1").
  const bannerLabel = new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'short', day: 'numeric' }).format(y);
  return { iso, label, bannerLabel };
}

// A member + a fixed daily chore (applies on every calendar day, past or present).
const BACKDATE_DATA = {
  members: [{ id: 'm-bd', name: 'Quinn', emoji: '🦊', color: '#f59e0b' }],
  chores: [{
    id: 'c-bd',
    name: 'Wipe the table',
    emoji: '🧽',
    points: 2,
    frequency: 'daily',
    daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
    timeOfDay: 'anytime',
    assigneeIds: ['m-bd'],
    rotation: 'fixed',
  }],
};

test('admin can backdate a completion on a past day and it persists', async ({ page, request, sandboxDir }) => {
  await seedHouseholdChores(request, sandboxDir, BACKDATE_DATA);
  const { iso, label } = yesterdayInfo();
  // Normalize to "not completed": a CI retry (retries=1) could start with the
  // completion already present, and re-toggling would remove it instead.
  if (await completionExists(request, 'c-bd', 'm-bd', iso)) {
    await request.post('/api/chores', { data: { choreId: 'c-bd', memberId: 'm-bd', date: iso } });
  }

  await page.goto('/remote?tab=control');
  await page.getByRole('button', { name: 'Chores', exact: true }).click();

  // Walk the history strip back to yesterday (tile aria-label starts "View <date>").
  await page.getByRole('button', { name: `View ${label}` }).click();

  // Admin retains the toggle on a past day (kids get a locked, non-interactive row).
  const markBtn = page.getByRole('button', { name: 'Mark complete: Wipe the table' });
  await expect(markBtn).toBeVisible();
  const toggled = page.waitForResponse(
    (r) => r.url().includes('/api/chores') && r.request().method() === 'POST' && r.ok(),
  );
  await markBtn.click();
  await toggled;

  // Completion lands on the backdated day, and the row flips to done.
  await expect.poll(async () => completionExists(request, 'c-bd', 'm-bd', iso)).toBe(true);
  await expect(page.getByRole('button', { name: 'Completed: Wipe the table' })).toBeVisible();
});

test('admin sees the editing-a-past-day banner when viewing history', async ({ page, request, sandboxDir }) => {
  await seedHouseholdChores(request, sandboxDir, BACKDATE_DATA);
  const { label, bannerLabel } = yesterdayInfo();

  await page.goto('/remote?tab=control');
  await page.getByRole('button', { name: 'Chores', exact: true }).click();
  await page.getByRole('button', { name: `View ${label}` }).click();

  // The editable-day banner (role="status") names the day and explains that
  // backdated tickets still count toward today, not the kid lock notice.
  const banner = page.getByRole('status').filter({ hasText: "You're checking off" });
  await expect(banner).toBeVisible();
  await expect(banner).toContainText(bannerLabel);
  await expect(banner).toContainText('Tickets still count toward today.');
  await expect(page.getByText('Ask a grown-up to add chores you missed.')).toHaveCount(0);
});

// ── Rewards: balances + reward form edit/delete (admin) ───────────────

test('admin adjusts a ticket balance up and down from the Balances tab', async ({ page, request, sandboxDir }) => {
  await seedHouseholdChores(request, sandboxDir, {
    members: [{ id: 'm-bal', name: 'Sasha', emoji: '🐼', color: '#3b82f6' }],
    chores: [],
  });

  await page.goto('/remote?tab=control');
  await page.getByRole('button', { name: 'Chores', exact: true }).click();
  await page.getByRole('tab', { name: 'Rewards', exact: true }).click();
  // "Balances" is unique to the admin-only inner rewards nav.
  await page.getByRole('tab', { name: 'Balances', exact: true }).click();

  const readBalance = async () => {
    const res = await request.get('/api/rewards');
    return ((await res.json()).balances as Record<string, number>)['m-bal'] ?? 0;
  };
  // Balances persist per-worker, so assert on deltas rather than an absolute start.
  const before = await readBalance();

  const addBtn = page.getByRole('button', { name: 'Add a ticket to Sasha' });
  const subBtn = page.getByRole('button', { name: 'Subtract a ticket from Sasha' });

  // Each adjust is guarded against concurrent taps, so poll between clicks.
  await addBtn.click();
  await expect.poll(readBalance).toBe(before + 1);
  await addBtn.click();
  await expect.poll(readBalance).toBe(before + 2);
  await subBtn.click();
  await expect.poll(readBalance).toBe(before + 1);
});

test('quick taps on a slow hub all count, and the number never drops back between them', async ({ page, request, sandboxDir }) => {
  await seedHouseholdChores(request, sandboxDir, {
    members: [{ id: 'm-quick', name: 'Noor', emoji: '', color: '#22c55e' }],
    chores: [],
  });
  const readBalance = async () => ((await (await request.get('/api/rewards')).json()).balances as Record<string, number>)['m-quick'] ?? 0;
  const before = await readBalance();

  await page.goto('/remote?tab=control');
  await page.getByRole('button', { name: 'Chores', exact: true }).click();
  await page.getByRole('tab', { name: 'Rewards', exact: true }).click();
  await page.getByRole('tab', { name: 'Balances', exact: true }).click();
  const shown = page.getByTestId('balance-m-quick');
  await expect(shown).toBeVisible();

  // A hub that takes 400 ms to answer each change.
  await page.route('**/api/rewards/data', async (route) => {
    if (route.request().method() === 'POST') await new Promise((resolve) => setTimeout(resolve, 400));
    await route.continue();
  });
  // Every number the row shows, in order.
  await shown.evaluate((el) => {
    const seen: string[] = [el.textContent ?? ''];
    (window as unknown as { __seen: string[] }).__seen = seen;
    new MutationObserver(() => seen.push(el.textContent ?? '')).observe(el, { subtree: true, childList: true, characterData: true });
  });

  const add = page.getByRole('button', { name: 'Add a ticket to Noor' });
  await add.click();
  await add.click();
  await add.click();

  await expect.poll(readBalance).toBe(before + 3);
  await expect(shown).toContainText(String(before + 3));
  // Let any late answer land, then check the number only ever climbed.
  await page.waitForTimeout(SETTLE_MS);
  const numbers = (await page.evaluate(() => (window as unknown as { __seen: string[] }).__seen))
    .map((text) => Number(/\d+/.exec(text)?.[0]));
  for (let i = 1; i < numbers.length; i++) expect(numbers[i], `shown ${numbers.join(', ')}`).toBeGreaterThanOrEqual(numbers[i - 1]);
  expect(numbers.at(-1)).toBe(before + 3);
});

test('admin gives several people tickets at once with a reason, and the history shows it', async ({ page, request, sandboxDir }) => {
  await seedHouseholdChores(request, sandboxDir, {
    members: [
      { id: 'm-ga', name: 'Ada', emoji: '', color: '#f472b6' },
      { id: 'm-gb', name: 'Bram', emoji: '', color: '#60a5fa' },
    ],
    chores: [],
  });
  const readBalances = async () => (await (await request.get('/api/rewards')).json()).balances as Record<string, number>;
  const before = await readBalances();

  await page.goto('/remote?tab=control');
  await page.getByRole('button', { name: 'Chores', exact: true }).click();
  await page.getByRole('tab', { name: 'Rewards', exact: true }).click();
  await page.getByRole('tab', { name: 'Balances', exact: true }).click();
  await page.getByTestId('adjust-tickets-open').click();

  const sheet = page.getByTestId('adjust-tickets-sheet');
  // Nobody is pre-ticked: a tired parent setting only the amount must not give to the first kid by accident.
  await expect(sheet.getByTestId('adjust-submit')).toHaveText('Pick someone');
  await sheet.getByTestId('adjust-member-m-ga').click();
  await sheet.getByTestId('adjust-member-m-gb').click();
  await sheet.getByRole('button', { name: 'One more' }).click();
  await sheet.getByRole('button', { name: 'One more' }).click();
  await expect(sheet.getByTestId('adjust-amount')).toHaveText('+3');
  await sheet.getByTestId('adjust-reason').fill('Helped carry the groceries');
  await expect(sheet.getByTestId('adjust-submit')).toHaveText('Give 3 tickets to Ada and Bram');

  const posted = page.waitForResponse((r) => r.url().includes('/api/rewards/data') && r.request().method() === 'POST' && r.ok());
  await sheet.getByTestId('adjust-submit').click();
  await posted;
  await expect(sheet).toBeHidden();

  await expect.poll(async () => (await readBalances())['m-ga'] ?? 0).toBe((before['m-ga'] ?? 0) + 3);
  await expect.poll(async () => (await readBalances())['m-gb'] ?? 0).toBe((before['m-gb'] ?? 0) + 3);
  const adjustments = (await (await request.get('/api/rewards')).json()).adjustments as Array<{ memberId: string; delta: number; reason?: string }>;
  expect(adjustments.filter((a) => a.reason === 'Helped carry the groceries').map((a) => [a.memberId, a.delta])).toEqual([['m-ga', 3], ['m-gb', 3]]);

  // The reason shows under Bram's adjusted row in the ticket history.
  await page.getByRole('tab', { name: 'History', exact: true }).click();
  const feed = page.getByTestId('tickets-feed');
  await feed.getByRole('button', { name: 'Bram' }).click();
  const row = feed.getByTestId('tickets-row').filter({ hasText: 'Helped carry the groceries' }).first();
  await expect(row).toBeVisible();
  await expect(row).toContainText('+3');
  await expect(feed.getByTestId('tickets-tile-adjusted')).toContainText('+');
});

test('admin edits a reward through the reward form and it round-trips', async ({ page, request, sandboxDir }) => {
  await seedHouseholdChores(request, sandboxDir, {
    members: [{ id: 'm-rw', name: 'Toby', emoji: '🦊', color: '#f59e0b' }],
    chores: [],
  });
  await seedRewards(request, [{
        id: 'rw-edit', name: 'Movie Night', emoji: 'lucide:popcorn', cost: 5,
        description: '', memberIds: [], enabled: true,
      }]);

  await page.goto('/remote?tab=control');
  await page.getByRole('button', { name: 'Chores', exact: true }).click();
  await page.getByRole('tab', { name: 'Rewards', exact: true }).click();
  await page.getByRole('tab', { name: 'Edit list', exact: true }).click();

  // Tapping the reward row opens RewardFormOverlay in edit mode (name pre-filled).
  await page.getByRole('button', { name: /Movie Night/ }).click();
  const nameInput = page.getByPlaceholder('e.g. Extra screen time');
  await expect(nameInput).toHaveValue('Movie Night');
  await nameInput.fill('Pizza Party');
  await page.getByPlaceholder('10').fill('8'); // Ticket Cost input
  await page.getByTestId('form-overlay').getByRole('button', { name: 'Save', exact: true }).click();

  await expect
    .poll(async () => {
      const rewards = (await (await request.get('/api/rewards')).json()).rewards as Array<{ id: string; name: string; cost: number }>;
      const r = rewards.find((x) => x.id === 'rw-edit');
      return r ? [r.name, r.cost] : null;
    })
    .toEqual(['Pizza Party', 8]);
});

test('admin deletes a reward through the reward form and it round-trips', async ({ page, request, sandboxDir }) => {
  await seedHouseholdChores(request, sandboxDir, {
    members: [{ id: 'm-rd', name: 'Nina', emoji: '🐼', color: '#3b82f6' }],
    chores: [],
  });
  // The only reward: deleting it empties the list, which the data route
  // refuses (guardEmptyOverwrite, 409) unless the client sends force. A
  // confirmed delete does, so the last reward can actually be deleted:
  // it used to bounce with a failed save
  await seedRewards(request, [
        { id: 'rw-del', name: 'Bike Ride', emoji: 'lucide:bike', cost: 4, description: '', memberIds: [], enabled: true },
      ]);

  await page.goto('/remote?tab=control');
  await page.getByRole('button', { name: 'Chores', exact: true }).click();
  await page.getByRole('tab', { name: 'Rewards', exact: true }).click();
  await page.getByRole('tab', { name: 'Edit list', exact: true }).click();

  await page.getByRole('button', { name: /Bike Ride/ }).click();
  await page.getByRole('button', { name: 'Delete reward' }).click(); // footer → ConfirmSheet
  // ConfirmSheet confirm reads "Delete" (core.actions.delete); the footer button
  // is "Delete reward", so exact match targets the sheet's confirm.
  await page.getByRole('button', { name: 'Delete', exact: true }).click();

  await expect
    .poll(async () => {
      const rewards = (await (await request.get('/api/rewards')).json()).rewards as Array<{ id: string }>;
      return rewards.some((x) => x.id === 'rw-del');
    })
    .toBe(false);
});

// ── Failed writes: error surface + optimistic rollback ────────────────
//
// `editorFetch` resolves for every status except 401, so a 500 used to read as
// success: the tap stayed checked, the reward stayed in the list, and both were
// gone after a reload with nothing on screen to say why. The fix (a save that
// rejects when the answer is not ok, plus an explicit rollback) is covered here on the two chores-surface shapes:
//
//   toggle  → rolls back, no error banner (the row itself is the feedback)
//   rewards → rolls back AND raises the "Failed to save" banner
//
// The meal-planner panels roll back through the same useDebouncedSave
// rule, so one surface is enough to pin the behavior.

// The sentence is built on the phone from its own dictionary; the route only
// sends the numbers. It used to arrive as English text whatever the language.
for (const [locale, tab, sentence] of [
  ['en-US', 'Chores', 'Avery already spent those tickets and now has -3 tickets. 3 more tickets have to be earned before the next reward.'],
  ['de-DE', 'Aufgaben', 'Avery hat diese Tickets schon ausgegeben und hat jetzt -3 Tickets. Vor der nächsten Belohnung müssen noch 3 Tickets verdient werden.'],
] as const) {
  test(`un-ticking a chore after its tickets were spent warns in ${locale}`, async ({ page, request, sandboxDir }) => {
    await putConfig(request, baseConfig({
      screens: [makeScreen('s1', 'S1', [choreChartModule()])],
      settings: { locale },
    }));
    await seedHouseholdChores(request, sandboxDir, MEMBER_AND_CHORE);
    await seedRewards(request, [{ id: 'r1', name: 'Movie Night', emoji: '🎬', cost: 3, description: '', memberIds: [], enabled: true }]);
    expect((await request.post('/api/chores', { data: { choreId: 'c1', memberId: 'm1', date: localDate() } })).ok()).toBe(true);
    expect((await request.post('/api/rewards', { data: { rewardId: 'r1', memberId: 'm1' } })).ok()).toBe(true);

    await page.goto('/remote?tab=control');
    await page.getByRole('button', { name: tab, exact: true }).click();
    await page.getByRole('button', { name: /: Feed the dog$/ }).click();
    await expect(page.getByText(sentence, { exact: true })).toBeVisible();
  });
}

// Own member/chore ids: chore-completions.json persists per worker, so unique
// ids keep this test's toggling out of the other specs' assertions.
const ROLLBACK_DATA = {
  members: [{ id: 'm-rb', name: 'Rowan', emoji: '🦊', color: '#f59e0b' }],
  chores: [{
    id: 'c-rb',
    name: 'Rinse the dishes',
    emoji: '🧼',
    points: 1,
    frequency: 'daily',
    daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
    timeOfDay: 'anytime',
    assigneeIds: ['m-rb'],
    rotation: 'fixed',
  }],
};

test('a failed chore toggle rolls the check back and the retry succeeds', async ({ page, request, sandboxDir }) => {
  await seedHouseholdChores(request, sandboxDir, ROLLBACK_DATA);
  const today = localDate();
  // Normalize to "not completed": a CI retry could start with the completion
  // already present, and the toggle would then be an un-complete.
  if (await completionExists(request, 'c-rb', 'm-rb', today)) {
    await request.post('/api/chores', { data: { choreId: 'c-rb', memberId: 'm-rb', date: today } });
  }

  // Only the toggle POST fails. The GET must fall through: the rollback is a
  // re-read of the server's real completions, not a local undo.
  await page.route('**/api/chores', async (route) => {
    if (route.request().method() !== 'POST') {
      await route.fallback();
      return;
    }
    // Hold the response open so the optimistic check is observable.
    await new Promise((resolve) => setTimeout(resolve, 1000));
    await route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"nope"}' });
  });

  await page.goto('/remote?tab=control');
  await page.getByRole('button', { name: 'Chores', exact: true }).click();

  const markBtn = page.getByRole('button', { name: 'Mark complete: Rinse the dishes' });
  const doneBtn = page.getByRole('button', { name: 'Completed: Rinse the dishes' });
  await expect(markBtn).toBeVisible();
  await markBtn.click();

  // Optimistic: the row reads as done while the write is in flight …
  await expect(doneBtn).toBeVisible();
  // … and returns to its pre-tap state once the 500 lands, with a word
  // under the row about why.
  await expect(markBtn).toBeVisible();
  await expect(page.getByTestId('chore-notice-c-rb')).toHaveText("That didn't save. Try again.");
  expect(await completionExists(request, 'c-rb', 'm-rb', today)).toBe(false);

  // The interception was the only failure: the same tap now sticks.
  await page.unroute('**/api/chores');
  await markBtn.click();
  await expect(doneBtn).toBeVisible();
  await expect(page.getByTestId('chore-notice-c-rb')).toBeHidden();
  await expect.poll(async () => completionExists(request, 'c-rb', 'm-rb', today)).toBe(true);
});

test('a failed reward save warns and drops the reward back out of the list', async ({ page, request, sandboxDir }) => {
  await seedHouseholdChores(request, sandboxDir, {
    members: [{ id: 'm-err', name: 'Wren', emoji: '🐼', color: '#3b82f6' }],
    chores: [],
  });
  // A pre-existing reward gives the rollback something to restore *to*, so the
  // assertion distinguishes "reverted to the snapshot" from "wiped the list".
  await seedRewards(request, [{
        id: 'rw-snap', name: 'Board Game', emoji: 'lucide:puzzle', cost: 6,
        description: '', memberIds: [], enabled: true,
      }]);

  // PUT is the rewards-list write; POST on the same path is a balance adjust.
  await page.route('**/api/rewards/data', async (route) => {
    if (route.request().method() !== 'PUT') {
      await route.fallback();
      return;
    }
    await route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"nope"}' });
  });

  await page.goto('/remote?tab=control');
  await page.getByRole('button', { name: 'Chores', exact: true }).click();
  await page.getByRole('tab', { name: 'Rewards', exact: true }).click();
  await page.getByRole('tab', { name: 'Edit list', exact: true }).click();

  const addReward = async (name: string, cost: string) => {
    await page.getByRole('button', { name: 'Add reward' }).click();
    await page.getByPlaceholder('e.g. Extra screen time').fill(name);
    await page.getByPlaceholder('10').fill(cost);
    await page.getByTestId('form-overlay').getByRole('button', { name: 'Add reward' }).click();
  };
  const savedRewardNames = async () => {
    const rewards = (await (await request.get('/api/rewards')).json()).rewards as Array<{ name: string }>;
    return rewards.map((r) => r.name);
  };

  await addReward('Trampoline Park', '7');

  await expect(page.getByText("That didn't save. Try again.")).toBeVisible();
  // Rolled back to the snapshot: the new reward is gone, the old one survives.
  await expect(page.getByRole('button', { name: /Trampoline Park/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Board Game/ })).toBeVisible();
  expect(await savedRewardNames()).toEqual(['Board Game']);

  await page.unroute('**/api/rewards/data');
  await addReward('Trampoline Park', '7');

  await expect(page.getByRole('button', { name: /Trampoline Park/ })).toBeVisible();
  await expect(page.getByText("That didn't save. Try again.")).toHaveCount(0);
  await expect.poll(savedRewardNames).toContain('Trampoline Park');
});

// ── Member avatar + color pickers (admin) ─────────────────────────────

test('member avatar and color picks persist through the member form', async ({ page, request, sandboxDir }) => {
  await seedHouseholdChores(request, sandboxDir, {
    members: [{ id: 'm-av', name: 'Pat', emoji: '🦊', color: '#f59e0b' }],
    chores: [],
  });

  await page.goto('/remote?tab=control');
  await openManage(page);
  await page.getByRole('tab', { name: /^Family \d+$/ }).click();
  await page.getByRole('button', { name: 'Edit Pat' }).click();

  await page.getByLabel('Emoji (optional)').fill('👑');
  await page.getByRole('button', { name: 'Color: #a78bfa', exact: true }).click();

  await page.getByRole('button', { name: 'Save', exact: true }).click();

  await expect
    .poll(async () => {
      const members = (await (await request.get('/api/family')).json()).members as Array<{ id: string; emoji: string; color: string }>;
      const m = members.find((x) => x.id === 'm-av');
      return m ? [m.emoji, m.color] : null;
    })
    .toEqual(['👑', '#a78bfa']);
});
