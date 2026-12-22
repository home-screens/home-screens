import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { promises as fs } from 'fs';
import {
  enqueueCommand,
  drainCommands,
  reserveDisplayPlaces,
  getDisplayStatus,
  setDisplayStatus,
  recordViewportReport,
  recordSharedStateReport,
  getSharedStateReport,
  recordProviderHealthReport,
  getProviderHealthReport,
  markSharedStateInterest,
  hasSharedStateInterest,
  type DisplayCommandPayloadArgs,
  type DisplayCommandType,
  type DisplayStatus,
} from '@/lib/display-commands';
import { getAdoptedDisplayIds } from '@/lib/adopted-display-cache';
import { updateConfigAtomic } from '@/lib/config';
import { readConfigCached } from '@/lib/config-cache';
import { readDisplayRevisions } from '@/lib/display-revisions';
import { findMainDisplay, getDisplayProfiles, getDisplayScreens, isValidDisplayId } from '@/lib/display-filter';
import { resolveScreenTargetIndex } from '@/lib/resolve-screen-target';
import { isModuleVisible } from '@/lib/schedule';
import { rememberHouseholdPlace } from '@/lib/sun-clock';
import { hubTimezone } from '@/lib/household-day';
import { wallClockParts } from '@/lib/timezone';
import { errorResponse, withDisplayAuth, getClientIP, parseJsonBody } from '@/lib/api-utils';
import { validateBrowserStats } from '@/lib/hardware-stats';
import { safeLibraryPath } from '@/lib/library-files';
import { cleanLibraryPath } from '@/lib/library-moves';
import { mediaKindOf } from '@/lib/media-formats';
import { mintMediaToken } from '@/lib/media-token';
import { wallCookieForHeartbeat } from '@/lib/wall-heartbeat';
import { readImageDimensions } from '@/lib/image-dimensions';
import { readMealData } from '@/lib/meal-data';
import { mealHasRecipe } from '@/lib/meal-recipe';
import { getMealieContext, getMealieRecipe, MealieError } from '@/lib/mealie';
import { claimsMealieId, mealieRecipeToMeal, parseMealieMealId } from '@/lib/mealie-map';
import { mealieErrorResponse } from '@/lib/mealie-api';
import { addressDescribesAlert, readAlertRequest } from '@/lib/alert-request';
import type { ModuleInstance, SavedMeal, Screen, ScreenConfiguration } from '@/types/config';

export const dynamic = 'force-dynamic';

/** Commands that take no payload, just an action name. */
type SimpleCommand = Extract<
  DisplayCommandType,
  'wake' | 'sleep' | 'next-screen' | 'prev-screen' | 'reload' | 'clear-alerts'
>;

const SIMPLE_COMMANDS: ReadonlySet<string> = new Set<SimpleCommand>([
  'wake',
  'sleep',
  'next-screen',
  'prev-screen',
  'reload',
  'clear-alerts',
]);

function isSimpleCommand(action: string): action is SimpleCommand {
  return SIMPLE_COMMANDS.has(action);
}

type RouteContext = { params: Promise<{ action: string }> };

/** Tell the display table which names are real before it records one. With no list (one display, or a config that cannot be read) nothing changes. */
async function reserveAdoptedPlaces(): Promise<void> {
  const ids = await getAdoptedDisplayIds();
  if (ids) reserveDisplayPlaces(ids);
}

/** Validate a target string. Returns the value or a 400 NextResponse. */
function validateDisplayTarget(
  value: string | null | undefined,
  { allowBroadcast }: { allowBroadcast: boolean },
): string | undefined | NextResponse {
  if (value == null || value.length === 0) return undefined;
  if (value === 'all') {
    // The literal "all" is only meaningful as a broadcast keyword in
    // enqueue paths. Read-only and mutation actions must reject it rather
    // than treat it as a normal slug, otherwise "all" becomes a ghost
    // key in knownDisplays / statusMap, and future broadcasts push commands
    // to a queue nobody ever drains.
    if (allowBroadcast) return 'all';
    return NextResponse.json(
      { error: '"all" is only valid for broadcast-capable command actions' },
      { status: 400 },
    );
  }
  if (!isValidDisplayId(value)) {
    return NextResponse.json(
      { error: `Invalid display id "${value}": must be lowercase letters, digits, hyphens (e.g. kitchen, bedroom-tv)` },
      { status: 400 },
    );
  }
  return value;
}

/**
 * The display a call aimed AT a display means when it names none: a bookmark,
 * an automation, a script reading the status.
 *
 * A single-display install keeps the default slot its one wall uses. Once the
 * hub has a display registry every wall, `/display` included, drains its
 * commands and reports its status under its own id, so the default slot stays
 * empty: a command left there answered ok and reached no wall, and a status
 * read answered null while the wall was running. With a registry the call
 * means the main display.
 *
 * Never for a wall's own command drain or heartbeat, which name the wall they
 * come from: resolving those would let a stray tab with no id drain the main
 * display's commands or overwrite its status.
 */
async function resolveTarget(displayId: string | undefined): Promise<string | undefined> {
  if (displayId !== undefined) return displayId;
  return findMainDisplay((await readConfigCached()).displays)?.id;
}

/** Queue a command for the display it names, every display (`all`), or `resolveTarget`'s pick. */
async function enqueueForTarget<T extends DisplayCommandType>(
  displayId: string | undefined,
  type: T,
  ...payload: DisplayCommandPayloadArgs<T>
): Promise<void> {
  enqueueCommand(await resolveTarget(displayId), type, ...payload);
}

/** Pull the optional `?display=<id>` query parameter (or `?display=all` for broadcast). */
function getDisplayIdFromQuery(
  request: NextRequest,
  opts: { allowBroadcast: boolean },
): string | undefined | NextResponse {
  return validateDisplayTarget(request.nextUrl.searchParams.get('display'), opts);
}

/**
 * GET handler: used for:
 * - /api/display/commands?display=<id>      → drain that display's queue (the wall's heartbeat)
 * - /api/display/revisions                  → the heartbeat's revisions alone, draining nothing
 * - /api/display/status?display=<id>        → read last-known status (per display), null before the first heartbeat
 * - /api/display/shared-state?display=<id>  → read last-reported shared-state snapshot
 * - /api/display/wake?display=<id>          → simple commands via GET (bookmarkable)
 * - /api/display/wake?display=all           → broadcast simple command to all displays
 * - /api/display/alert?title=...            → an alert described in the address, for a
 *                                             sender that cannot write a body (a camera's webhook)
 */
export const GET = withDisplayAuth<RouteContext>(async (request, { params }) => {
  const { action } = await params;

  // Drain, status, shared-state and revisions are read-only and have no
  // broadcast meaning. Simple commands and broadcast (`?display=all`) are
  // only valid through the command-enqueue path below.
  const isCommandAction = isSimpleCommand(action) || action === 'alert';
  const validated = getDisplayIdFromQuery(request, { allowBroadcast: isCommandAction });
  if (validated instanceof NextResponse) return validated;
  const displayId = validated;

  switch (action) {
    case 'commands': {
      // The wall's one 3 s request. `revisions` says whether its config,
      // plugins, timer session or build changed, so it fetches those only
      // when they do. Read before draining: once drained, commands exist
      // only in this response, so nothing may be awaited between the two.
      // The id is the wall's own, never resolveTarget's: an untargeted
      // drain is a single-display wall emptying the default queue.
      // The wall cookie first: once drained, commands exist only in this
      // answer, so nothing slow may come after the drain. A cookie that
      // could not be worked out costs the wall nothing it had before.
      const wallCookie = await wallCookieForHeartbeat(request, displayId).catch(() => null);
      const revisions = await readDisplayRevisions();
      await reserveAdoptedPlaces();
      const commands = drainCommands(displayId);
      // `sharedStateWatched` tells the display whether an editor is
      // currently polling its shared-state snapshot; only then does the
      // client arm its fast bus-change status re-reporting.
      const answer = NextResponse.json({
        commands,
        sharedStateWatched: hasSharedStateInterest(displayId),
        revisions,
      });
      if (wallCookie) answer.headers.set('Set-Cookie', wallCookie);
      return answer;
    }
    case 'revisions': {
      // An editor preview window follows edits like a wall does, but must
      // neither drain the real display's commands nor count as its
      // heartbeat (a live-looking preview could hold a panel off).
      return NextResponse.json({ revisions: await readDisplayRevisions() });
    }
    case 'status': {
      // `null` (not a 404) until the display's first heartbeat: the phone and
      // the editor poll this, and "has not reported yet" is an expected state
      // on a new install, not an error to fill their consoles with.
      return NextResponse.json(getDisplayStatus(await resolveTarget(displayId)) ?? null);
    }
    case 'shared-state': {
      // Empty response (not a 404) when nothing has reported: the editor
      // polls this while a condition panel is open and "no snapshot yet" is
      // an expected state, not an error. The poll doubles as the editor's
      // interest signal: it arms the display's fast bus-change re-reporting
      // via the `sharedStateWatched` flag on the commands drain above.
      const target = await resolveTarget(displayId);
      markSharedStateInterest(target);
      const report = getSharedStateReport(target);
      const base = report ?? { entries: {}, reportedAt: null };
      // `providerHealth` rides the same response: only unhealthy plugins,
      // and the field is omitted while empty (same convention as the snapshot).
      const health = getProviderHealthReport(target);
      return NextResponse.json(
        health && Object.keys(health.health).length > 0
          ? { ...base, providerHealth: health.health }
          : base,
      );
    }
    case 'alert':
      return handleAlert(request, displayId);
    default:
      // Allow GET for simple commands (bookmarkable from phones)
      if (isSimpleCommand(action)) {
        await enqueueForTarget(displayId, action);
        return NextResponse.json({ ok: true, command: action });
      }
      return NextResponse.json({ error: `Unknown action: ${action}` }, { status: 404 });
  }
}, 'Display command failed');

/**
 * POST handler: used for all command types.
 * Simple commands need no body; brightness/goto-screen/profile/alert require JSON payloads.
 *
 * The optional `displayId` field on the body targets a specific display.
 * Falling back to the query string lets simple URL-based clients
 * (Home Assistant, curl) target displays without needing a JSON body.
 *
 * Each action dispatches to a focused handler below so the branch bodies
 * can be read (and tested) without the surrounding switch noise. The
 * dispatch itself is intentionally tiny.
 */
export const POST = withDisplayAuth<RouteContext>(async (request, { params }) => {
  const { action } = await params;

  // Broadcast is allowed for command-enqueue actions (simple commands, brightness,
  // alert) and disallowed for read-only or mutate-config actions (status, profile,
  // module-enabled). goto-screen is an enqueue action but still excluded: screen
  // sets differ per display, so a name/id target has no meaning fanned out to
  // every display.
  const noBroadcast = action === 'profile'
    || action === 'module-enabled'
    || action === 'status'
    || action === 'goto-screen';
  const validated = getDisplayIdFromQuery(request, { allowBroadcast: !noBroadcast });
  if (validated instanceof NextResponse) return validated;
  const queryDisplayId = validated;

  // Simple commands (no body needed)
  if (isSimpleCommand(action)) {
    await enqueueForTarget(queryDisplayId, action);
    return NextResponse.json({ ok: true, command: action });
  }

  switch (action) {
    case 'brightness':
      return handleBrightness(request, queryDisplayId);
    case 'goto-screen':
      return handleGotoScreen(request, queryDisplayId);
    case 'sleep-override':
      return handleSleepOverride(request, queryDisplayId);
    case 'profile':
      return handleProfile(request, queryDisplayId);
    case 'module-enabled':
      return handleModuleEnabled(request, queryDisplayId);
    case 'alert':
      return handleAlert(request, queryDisplayId);
    case 'module-command':
      return handleModuleCommand(request, queryDisplayId);
    case 'show-photo':
      return handleShowPhoto(request, queryDisplayId);
    case 'show-recipe':
      return handleShowRecipe(request, queryDisplayId);
    case 'hide-recipe':
      return handleHideRecipe(request, queryDisplayId);
    case 'status':
      return handleStatus(request, queryDisplayId);
    default:
      return NextResponse.json(
        { error: `Unknown action: ${action}` },
        { status: 404 },
      );
  }
}, 'Display command failed');

async function handleBrightness(
  request: NextRequest,
  queryDisplayId: string | undefined,
): Promise<NextResponse> {
  const body = await readBody(request);
  if (body instanceof NextResponse) return body;
  const value = typeof body?.value === 'number' ? body.value : null;
  if (value === null || value < 0 || value > 100) {
    return NextResponse.json(
      { error: 'value must be a number 0-100' },
      { status: 400 },
    );
  }
  const displayId = pickDisplayId(body, queryDisplayId, { allowBroadcast: true });
  if (displayId instanceof NextResponse) return displayId;
  await enqueueForTarget(displayId, 'brightness', { value });
  return NextResponse.json({ ok: true, command: 'brightness', value });
}

/**
 * The queue payload carries the raw target string; the display client resolves
 * it against its own screen list (id first, then case-insensitive name; see
 * resolveScreenTargetIndex). The hub can't validate the target here because
 * screen sets are per-display and the queue layer deliberately never reads
 * config. The length cap only bounds queue memory: real screen names and ids
 * are far shorter.
 */
const MAX_GOTO_TARGET_LENGTH = 256;

async function handleGotoScreen(
  request: NextRequest,
  queryDisplayId: string | undefined,
): Promise<NextResponse> {
  const body = await readBody(request);
  if (body instanceof NextResponse) return body;
  const screen = typeof body?.screen === 'string' ? body.screen.trim() : '';
  if (screen.length === 0 || screen.length > MAX_GOTO_TARGET_LENGTH) {
    return NextResponse.json(
      { error: 'screen must be a screen id or name (non-empty string)' },
      { status: 400 },
    );
  }
  const displayId = pickDisplayId(body, queryDisplayId, { allowBroadcast: false });
  if (displayId instanceof NextResponse) return displayId;
  // The hub holds the display's screens, so a name the wall would ignore is
  // refused here in words a phone shortcut can show, rather than queued and
  // dropped with a green tick.
  const config = await readConfigCached();
  const display = config.displays?.find((d) => d.id === (displayId ?? findMainDisplay(config.displays)?.id));
  const screens: Screen[] = display ? getDisplayScreens(display) : config.screens;
  const index = resolveScreenTargetIndex(screens, screen);
  if (index === -1) {
    return NextResponse.json({ error: `No screen called "${screen}" on this display` }, { status: 404 });
  }
  if (screens[index].enabled === false) {
    return NextResponse.json({ error: `${screens[index].name} is switched off` }, { status: 409 });
  }
  // A screen that shows only when opened obeys its own hours; its live
  // conditions are the wall's to judge, so only the schedule is checked here.
  // The time zone is household-wide; a display cannot override it.
  const timezone = config.settings?.timezone;
  rememberHouseholdPlace({ ...config.settings, timezone: timezone || hubTimezone() });
  if (screens[index].rotation === 'opened' && !isModuleVisible(screens[index].schedule, wallClockParts(new Date(), timezone || undefined))) {
    return NextResponse.json({ error: `${screens[index].name} is outside its hours right now` }, { status: 409 });
  }
  await enqueueForTarget(displayId, 'goto-screen', { screen });
  return NextResponse.json({ ok: true, command: 'goto-screen', screen });
}

const MODULE_COMMAND_ID_RE = /^[a-z0-9][a-z0-9:_-]{0,63}$/;

/**
 * POST /api/display/module-command  { module: 'news', action: 'next', value? }
 *
 * Pokes every mounted module of one type on the target display (or all
 * displays). The hub does not know which actions a module understands; the
 * module ignores what it does not handle. `module` and `action` are short
 * lowercase tokens so a typo cannot smuggle markup into the display.
 */
async function handleModuleCommand(
  request: NextRequest,
  queryDisplayId: string | undefined,
): Promise<NextResponse> {
  const body = await readBody(request);
  if (body instanceof NextResponse) return body;
  const moduleType = typeof body?.module === 'string' ? body.module.trim().toLowerCase() : '';
  const action = typeof body?.action === 'string' ? body.action.trim().toLowerCase() : '';
  if (!MODULE_COMMAND_ID_RE.test(moduleType) || !MODULE_COMMAND_ID_RE.test(action)) {
    return NextResponse.json(
      { error: 'module and action must be short lowercase names, e.g. { "module": "news", "action": "next" }' },
      { status: 400 },
    );
  }
  const rawValue = body?.value;
  const value = typeof rawValue === 'number' && Number.isFinite(rawValue)
    ? rawValue
    : typeof rawValue === 'string' && rawValue.length <= 200 ? rawValue : undefined;
  const displayId = pickDisplayId(body, queryDisplayId, { allowBroadcast: true });
  if (displayId instanceof NextResponse) return displayId;
  await enqueueForTarget(displayId, 'module-command', { module: moduleType, action, ...(value !== undefined ? { value } : {}) });
  return NextResponse.json({ ok: true, command: 'module-command', module: moduleType, action });
}

/** How long a photo stays up when the request does not say. */
const DEFAULT_SHOW_PHOTO_SECONDS = 60;
/** The longest a photo may stay up; a tap on the wall takes it down anyway. */
const MAX_SHOW_PHOTO_SECONDS = 10 * 60;
const MIN_SHOW_PHOTO_SECONDS = 5;

/**
 * POST /api/display/show-photo  { file: '<library path>', duration?: seconds }
 *
 * Puts one picture or video from the library over the wall's screen until the
 * time is up or someone taps it: the "put it on the TV" moment from a phone.
 * The hub resolves the path itself, so a request can only ever show a file
 * that is in the library, and a video gets the media token its bare <video>
 * needs to be fetched. `expiresAt` lets a wall that was offline when the
 * command was queued skip a photo whose moment has passed.
 */
async function handleShowPhoto(
  request: NextRequest,
  queryDisplayId: string | undefined,
): Promise<NextResponse> {
  const body = await readBody(request);
  if (body instanceof NextResponse) return body;
  const file = typeof body?.file === 'string' ? cleanLibraryPath(body.file) : null;
  const absolute = file ? safeLibraryPath(file) : null;
  const kind = file ? mediaKindOf(file) : null;
  if (!file || !absolute || !kind) {
    return NextResponse.json({ error: 'file must be a picture or video in the library' }, { status: 400 });
  }
  try {
    if (!(await fs.stat(absolute)).isFile()) throw new Error('not a file');
  } catch {
    return NextResponse.json({ error: 'File not found' }, { status: 404 });
  }
  const requested = body?.duration;
  const seconds = typeof requested === 'number' && Number.isFinite(requested)
    ? Math.min(MAX_SHOW_PHOTO_SECONDS, Math.max(MIN_SHOW_PHOTO_SECONDS, Math.round(requested)))
    : DEFAULT_SHOW_PHOTO_SECONDS;
  const displayId = pickDisplayId(body, queryDisplayId, { allowBroadcast: true });
  if (displayId instanceof NextResponse) return displayId;
  let url = `/api/backgrounds/serve?file=${encodeURIComponent(file)}`;
  // The picture's size as people see it, so the wall asks for a copy that fits
  // it whole rather than one that covers the screen.
  const size = kind === 'image' ? await readImageDimensions(absolute, (await fs.stat(absolute)).size) : undefined;
  if (kind === 'video') {
    // Bound to the same `file` value the serve route reads back.
    const token = await mintMediaToken(file);
    if (token) url += `&mt=${encodeURIComponent(token)}`;
  }
  const durationMs = seconds * 1000;
  await enqueueForTarget(displayId, 'show-photo', { url, kind, durationMs, expiresAt: Date.now() + durationMs, ...(size ?? {}) });
  return NextResponse.json({ ok: true, command: 'show-photo', durationMs });
}

/**
 * How long a recipe sent from a phone waits for a wall that was off. Longer
 * than a photo's minute: someone may still be at the stove ten minutes on.
 */
const SHOW_RECIPE_MS = 10 * 60_000;
const MAX_MEAL_ID_LENGTH = 200;

/**
 * POST /api/display/show-recipe  { mealId }
 *
 * Opens one recipe on a card over the wall's screen, the same card a tapped
 * meal opens: "Show on the wall" from the phone's Meals. `mealId` is a Mealie
 * recipe (`mealie:<recipe id>`) or one of the family's saved meals with
 * ingredients or notes. The hub looks the meal up itself, so the wall draws
 * the meal every other view draws (name, photo, times, servings, link) and a
 * request can only show a recipe the family has. The card reads the steps
 * itself. `expiresAt` lets a wall that was off skip a recipe whose moment has
 * passed.
 */
async function handleShowRecipe(
  request: NextRequest,
  queryDisplayId: string | undefined,
): Promise<NextResponse> {
  const body = await readBody(request);
  if (body instanceof NextResponse) return body;
  const mealId = typeof body?.mealId === 'string' ? body.mealId.trim() : '';
  const mealieId = parseMealieMealId(mealId);
  if (!mealId || mealId.length > MAX_MEAL_ID_LENGTH || (claimsMealieId(mealId) && !mealieId)) {
    return NextResponse.json({ error: 'mealId must be a Mealie recipe (mealie:<recipe id>) or a saved meal id' }, { status: 400 });
  }
  const displayId = pickDisplayId(body, queryDisplayId, { allowBroadcast: true });
  if (displayId instanceof NextResponse) return displayId;

  let meal: SavedMeal | undefined;
  if (mealieId) {
    try {
      const [recipe, mealie] = await Promise.all([getMealieRecipe(mealieId), getMealieContext()]);
      meal = mealieRecipeToMeal(recipe, mealie);
    } catch (err) {
      // Deleted in Mealie since the phone listed it: gone, not Mealie down.
      if (err instanceof MealieError && err.status === 404) {
        return NextResponse.json({ error: 'That recipe is not in Mealie anymore', reason: 'gone' }, { status: 404 });
      }
      return mealieErrorResponse(err);
    }
  } else {
    meal = (await readMealData()).savedMeals.find((m) => m.id === mealId);
    if (!meal) return NextResponse.json({ error: 'That meal is not saved anymore', reason: 'gone' }, { status: 404 });
    if (!mealHasRecipe(meal)) {
      return NextResponse.json({ error: 'That meal has no ingredients or notes to show' }, { status: 400 });
    }
  }
  await enqueueForTarget(displayId, 'show-recipe', { meal, expiresAt: Date.now() + SHOW_RECIPE_MS });
  return NextResponse.json({ ok: true, command: 'show-recipe', mealId: meal.id });
}

/**
 * POST /api/display/hide-recipe  { mealId? }
 *
 * Takes down a recipe a phone put on the wall with show-recipe: "Take it
 * down" on the phone, which otherwise had no way to close a recipe sent to
 * the wrong wall, or to every wall. With `mealId` only that recipe closes,
 * so taking yours down never closes one someone sent since; without it,
 * whatever recipe a phone put up closes. Queued like show-recipe, so on a
 * wall that was off it follows the recipe it takes down.
 */
async function handleHideRecipe(
  request: NextRequest,
  queryDisplayId: string | undefined,
): Promise<NextResponse> {
  const body = await readBody(request);
  if (body instanceof NextResponse) return body;
  const given = body?.mealId;
  const mealId = typeof given === 'string' ? given.trim() : '';
  if (given != null && (!mealId || mealId.length > MAX_MEAL_ID_LENGTH)) {
    return NextResponse.json({ error: 'mealId must be the id the recipe was shown with' }, { status: 400 });
  }
  const displayId = pickDisplayId(body, queryDisplayId, { allowBroadcast: true });
  if (displayId instanceof NextResponse) return displayId;
  await enqueueForTarget(displayId, 'hide-recipe', mealId ? { mealId } : undefined);
  return NextResponse.json({ ok: true, command: 'hide-recipe' });
}

/**
 * "Keep the display on tonight": a wake whose hold suppresses the automatic
 * sleep machinery (sleep schedule, dim schedule, idle) for `minutes`. Bounded
 * at 24h so a mis-spoken duration can't pin a display awake for a month; an
 * explicit sleep command always cancels the hold client-side regardless.
 */
const MAX_SLEEP_OVERRIDE_MINUTES = 24 * 60;

async function handleSleepOverride(
  request: NextRequest,
  queryDisplayId: string | undefined,
): Promise<NextResponse> {
  const body = await readBody(request);
  if (body instanceof NextResponse) return body;
  const minutes = typeof body?.minutes === 'number' ? body.minutes : null;
  if (
    minutes === null
    || !Number.isFinite(minutes)
    || minutes < 1
    || minutes > MAX_SLEEP_OVERRIDE_MINUTES
  ) {
    return NextResponse.json(
      { error: `minutes must be a number 1-${MAX_SLEEP_OVERRIDE_MINUTES}` },
      { status: 400 },
    );
  }
  // Broadcast allowed: "keep the displays on" is a natural whole-house ask,
  // same posture as wake/brightness.
  const displayId = pickDisplayId(body, queryDisplayId, { allowBroadcast: true });
  if (displayId instanceof NextResponse) return displayId;
  await enqueueForTarget(displayId, 'sleep-override', { minutes });
  return NextResponse.json({ ok: true, command: 'sleep-override', minutes });
}

/**
 * No extra session gate beyond the route's `withDisplayAuth` wrapper: display-
 * token callers (Home Assistant, curl) may switch profiles, same as the other
 * command verbs. Profile switching writes config, but only the `activeProfile`
 * pointer (the same value the display's own rules engine flips) so the
 * display-token trust level is appropriate.
 */
async function handleProfile(
  request: NextRequest,
  queryDisplayId: string | undefined,
): Promise<Response> {
  const body = await readBody(request);
  if (body instanceof NextResponse) return body;
  const profile = body?.profile;
  if (typeof profile !== 'string') {
    return NextResponse.json(
      { error: 'profile must be a string' },
      { status: 400 },
    );
  }
  const displayIdRaw = pickDisplayId(body, queryDisplayId, { allowBroadcast: false });
  if (displayIdRaw instanceof NextResponse) return displayIdRaw;
  const displayId = displayIdRaw;
  try {
    // Atomic read-modify-write: without this the editor's PUT /api/config
    // can land between our read and write and lose unrelated edits.
    //
    // Validation errors are captured into `validationError` and returned
    // outside the mutator. The mutator returns the original `config`
    // reference unchanged on validation failure; `updateConfigAtomic`
    // detects the no-op (mutated === current) and skips the disk write,
    // so failed validations don't trigger spurious serialize+fsync work
    // or extend the critical section. The happy path returns a NEW
    // config object (immutable update) so the reference comparison
    // correctly identifies it as a real write.
    let validationError: NextResponse | null = null;
    await updateConfigAtomic((config) => {
      // Per-display profile: write display.activeProfile on the matching node.
      // Single-display mode (no displayId): mutate settings.activeProfile.
      // Broadcast ('all') is rejected upstream via allowBroadcast: false, so
      // displayId is either a specific slug or undefined here.
      if (displayId) {
        const display = config.displays?.find((d) => d.id === displayId);
        if (!display) {
          validationError = NextResponse.json(
            { error: `Unknown display: ${displayId}` },
            { status: 404 },
          );
          return config;
        }
        // Resolve the effective profile pool for this display:
        //   - owned profiles (display.profiles), OR
        //   - the unrestricted global pool
        // `getDisplayProfiles` implements that precedence in one place.
        if (profile) {
          const pool = getDisplayProfiles(display, config.profiles);
          if (!pool.some((p) => p.id === profile)) {
            validationError = NextResponse.json(
              { error: `Unknown profile: ${profile}` },
              { status: 404 },
            );
            return config;
          }
        }
        const updatedDisplay = { ...display, activeProfile: profile || undefined };
        return {
          ...config,
          displays: config.displays!.map((d) => (d.id === displayId ? updatedDisplay : d)),
        };
      }
      if (profile && !config.profiles?.some((p) => p.id === profile)) {
        validationError = NextResponse.json(
          { error: `Unknown profile: ${profile}` },
          { status: 404 },
        );
        return config;
      }
      return {
        ...config,
        settings: { ...config.settings, activeProfile: profile || undefined },
      };
    });
    if (validationError) return validationError;
    return NextResponse.json({ ok: true, profile, displayId });
  } catch (error) {
    return errorResponse(error, 'Failed to update profile');
  }
}

const MAX_MODULE_ID_LENGTH = 128;

/**
 * POST /api/display/module-enabled  { moduleId, enabled? }
 *
 * Shows or hides one module by writing its `enabled` flag, the same switch as
 * the editor's Show / Hide menu item. Leaving out `enabled` toggles. Walls pick
 * the change up on their next config poll.
 *
 * Display access, like `profile`, so Home Assistant can drive it with the
 * display token instead of holding the editor password. Unlike `profile` this
 * is a layout edit the display never makes itself, but the reach is the same
 * as the other command verbs: it hides a module, it cannot add, move or
 * reconfigure one.
 */
async function handleModuleEnabled(
  request: NextRequest,
  queryDisplayId: string | undefined,
): Promise<Response> {
  const body = await readBody(request);
  if (body instanceof NextResponse) return body;
  const moduleId = typeof body?.moduleId === 'string' ? body.moduleId.trim() : '';
  if (moduleId.length === 0 || moduleId.length > MAX_MODULE_ID_LENGTH) {
    return NextResponse.json(
      { error: 'moduleId must be a module id from the config (non-empty string)' },
      { status: 400 },
    );
  }
  // Only a missing key toggles: a string "false" or a null must not quietly
  // flip the module the other way.
  const requested = body?.enabled;
  if (requested !== undefined && typeof requested !== 'boolean') {
    return NextResponse.json(
      { error: 'enabled must be true or false, or left out to toggle' },
      { status: 400 },
    );
  }
  const displayId = pickDisplayId(body, queryDisplayId, { allowBroadcast: false });
  if (displayId instanceof NextResponse) return displayId;
  try {
    const seen: { outcome?: ModuleEnabledOutcome } = {};
    await updateConfigAtomic((config) => {
      const outcome = setModuleEnabled(config, moduleId, requested, displayId);
      seen.outcome = outcome;
      return 'config' in outcome ? outcome.config : config;
    });
    // updateConfigAtomic only resolves after running the mutator.
    const outcome = seen.outcome!;
    if ('error' in outcome) {
      return NextResponse.json({ error: outcome.error }, { status: 404 });
    }
    return NextResponse.json({ ok: true, command: 'module-enabled', moduleId, enabled: outcome.enabled });
  } catch (error) {
    return errorResponse(error, 'Failed to update module');
  }
}

type ModuleEnabledOutcome =
  | { config: ScreenConfiguration; enabled: boolean }
  | { error: string };

/**
 * The scope is every screen a wall can render: `config.screens` on a
 * single-display install, every display's screens once the registry exists
 * (`config.screens` is then a frozen snapshot nothing renders), or only
 * `displayId`'s screens when one is named.
 *
 * The editor mints fresh module ids on every copy, but an imported layout can
 * still repeat one. Every match takes the state the first match resolves to,
 * so a toggle never leaves the copies disagreeing. Already in that state
 * returns the same config reference, which `updateConfigAtomic` treats as no
 * write.
 */
function setModuleEnabled(
  config: ScreenConfiguration,
  moduleId: string,
  requested: boolean | undefined,
  displayId: string | undefined,
): ModuleEnabledOutcome {
  const displays = config.displays;
  if (displayId && !displays?.some((d) => d.id === displayId)) {
    return { error: `Unknown display: ${displayId}` };
  }
  const multiDisplay = !!displays && displays.length > 0;
  const inScope = (id: string) => !displayId || id === displayId;
  const screens: Screen[] = multiDisplay
    ? displays.filter((d) => inScope(d.id)).flatMap((d) => d.screens)
    : config.screens;
  const matches = screens.flatMap((s) => s.modules).filter((m) => m.id === moduleId);
  if (matches.length === 0) {
    return { error: `Unknown module: ${moduleId}` };
  }
  const enabled = requested ?? matches[0].enabled === false;
  if (matches.every((m) => (m.enabled !== false) === enabled)) {
    return { config, enabled };
  }
  // Showing clears the flag rather than writing `true`, as the editor does.
  const apply = (mod: ModuleInstance): ModuleInstance =>
    mod.id === moduleId ? { ...mod, enabled: enabled ? undefined : false } : mod;
  const applyToScreens = (list: Screen[]): Screen[] =>
    list.map((s) => (s.modules.some((m) => m.id === moduleId) ? { ...s, modules: s.modules.map(apply) } : s));
  const next = multiDisplay
    ? { ...config, displays: displays.map((d) => (inScope(d.id) ? { ...d, screens: applyToScreens(d.screens) } : d)) }
    : { ...config, screens: applyToScreens(config.screens) };
  return { config: next, enabled };
}

/**
 * An alert, described by a JSON body, by the address, or by both (the rules
 * are `readAlertRequest`). A GET has only the address.
 */
async function handleAlert(
  request: NextRequest,
  queryDisplayId: string | undefined,
): Promise<NextResponse> {
  const query = request.nextUrl.searchParams;
  let body: Record<string, unknown> | null = null;
  if (request.method === 'GET') {
    // A GET that puts words of the sender's choosing on the wall. A browser
    // says when another site's page made the request (an image tag is
    // enough to make one); a camera, a script or a bookmark never says so.
    if (request.headers.get('sec-fetch-site') === 'cross-site') {
      return NextResponse.json({ error: 'Access denied', reason: 'cross_origin' }, { status: 403 });
    }
  } else {
    const read = await readBody(request, ALERT_BODY_BYTES);
    if (!(read instanceof NextResponse)) {
      body = read;
    } else if (!addressDescribesAlert(query)) {
      return read;
    }
    // Otherwise the address already says what to show, and the body is
    // whatever the sender attaches to every call and could not be read (too
    // large, or not JSON). The alert goes up without it.
  }
  const result = readAlertRequest(query, body);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
  const displayId = pickDisplayId(body, queryDisplayId, { allowBroadcast: true });
  if (displayId instanceof NextResponse) return displayId;
  await enqueueForTarget(displayId, 'alert', result.alert);
  return NextResponse.json({ ok: true, command: 'alert' });
}

/**
 * What a browser heartbeat may put into the status store.
 *
 * `hwStats` is deliberately not part of it. Hardware stats come from the Pi's
 * reporter through `/api/display/hw-stats`, behind the adoption gate, and
 * `setDisplayStatus` keeps the stored `hwStats` whenever the incoming status
 * has none. Accepting the field here would let any holder of a display token
 * overwrite them with a heartbeat, so `parseStatusReport` drops it.
 */
type StatusReportBody = Omit<DisplayStatus, 'hwStats' | 'lastSeen' | 'browserSeen'>;

/** Validated + destructured status heartbeat, ready to apply. */
interface ParsedStatusReport {
  /** Body with the transport-only fields stripped; the persisted status shape. */
  statusPayload: StatusReportBody;
  bodyClientId: unknown;
  bodySharedState: unknown;
  bodyProviderHealth: unknown;
  browserStats: ReturnType<typeof validateBrowserStats> | undefined;
  /**
   * The viewport when it is sent as its own field. An adopted wall carries
   * its viewport inside `browserStats`; the not-yet-adopted page
   * (`DisplayNotFound`) sends only this field, and it is how a new Pi's screen
   * size reaches `/api/displays` and the adoption form.
   */
  reportedViewport: { width: number; height: number } | undefined;
  validatedDisplayId: string | undefined;
}

/** Longest screen or profile id and name kept from a heartbeat. */
const MAX_STATUS_WORDS = 200;
/** Cache rows kept from a heartbeat; a wall holds far fewer. */
const MAX_CACHE_ROWS = 500;
const MAX_CACHE_URL = 2_000;

const shortText = (value: unknown): string => (typeof value === 'string' ? value.slice(0, MAX_STATUS_WORDS) : '');
const finite = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0);

function reportedCacheStats(raw: unknown): DisplayStatus['cacheStats'] {
  if (!raw || typeof raw !== 'object') return undefined;
  const stats = raw as Record<string, unknown>;
  if (!Array.isArray(stats.details)) return undefined;
  return {
    entries: finite(stats.entries),
    maxEntries: finite(stats.maxEntries),
    fresh: finite(stats.fresh),
    stale: finite(stats.stale),
    inflight: finite(stats.inflight),
    hits: finite(stats.hits),
    misses: finite(stats.misses),
    evictions: finite(stats.evictions),
    details: stats.details
      .filter((row): row is Record<string, unknown> => !!row && typeof row === 'object')
      .slice(0, MAX_CACHE_ROWS)
      .map((row) => ({
        url: typeof row.url === 'string' ? row.url.slice(0, MAX_CACHE_URL) : '',
        ageMs: finite(row.ageMs),
        ttlMs: finite(row.ttlMs),
        stale: row.stale === true,
      })),
  };
}

/**
 * The plain fields of a heartbeat, taken by name. Whatever else a caller
 * puts in the body is dropped, so nothing of its choosing sits in memory.
 * `parseStatusReport` has already checked the ones it refuses over.
 */
function reportedStatus(body: Record<string, unknown>): StatusReportBody {
  const screen = body.currentScreen as Record<string, unknown>;
  const cacheStats = reportedCacheStats(body.cacheStats);
  return {
    currentScreen: { index: finite(screen.index), id: shortText(screen.id), name: shortText(screen.name) },
    screenCount: finite(body.screenCount),
    activeProfile: typeof body.activeProfile === 'string' ? shortText(body.activeProfile) : null,
    displayState: body.displayState as DisplayStatus['displayState'],
    timestamp: finite(body.timestamp),
    ...(cacheStats ? { cacheStats } : {}),
  };
}

/**
 * Validate the status heartbeat body and resolve the target display id.
 * Returns a 400/validation NextResponse on failure, otherwise the parsed
 * pieces the handler needs.
 *
 * The check order is load-bearing: the body-shape check, displayState enum,
 * displayId slug, and browserStats each own a distinct 400 and must fire in
 * this sequence.
 */
function parseStatusReport(
  body: Record<string, unknown> | null,
  queryDisplayId: string | undefined,
): ParsedStatusReport | NextResponse {
  if (
    !body?.currentScreen ||
    typeof body.currentScreen !== 'object' ||
    typeof (body.currentScreen as Record<string, unknown>).id !== 'string' ||
    typeof body.displayState !== 'string' ||
    typeof body.timestamp !== 'number'
  ) {
    return NextResponse.json(
      { error: 'Invalid status: requires currentScreen, displayState, timestamp' },
      { status: 400 },
    );
  }
  // Gate displayState on the documented enum: the store has several
  // consumers (editor UI, StatsSection dot color) that branch on the
  // literal values, and a future or misbehaving client sending garbage
  // would silently render as "asleep" (the fallback color) forever.
  if (body.displayState !== 'active' && body.displayState !== 'dimmed' && body.displayState !== 'asleep') {
    return NextResponse.json(
      { error: 'displayState must be one of: active, dimmed, asleep' },
      { status: 400 },
    );
  }
  // Strip displayId and clientId out of the persisted status so the
  // body shape stays the same as before (the in-memory keying is
  // handled by setDisplayStatus / recordViewportReport).
  //
  // `hwStats` is dropped: see `StatusReportBody`. Without this, a heartbeat
  // sent with a display token would overwrite the hardware stats the
  // adoption-gated reporter posted.
  // `sharedState` is likewise stripped: it goes into its own in-memory
  // store (recordSharedStateReport) so the status body shape is unchanged.
  // `providerHealth` rides the same way into recordProviderHealthReport.
  const {
    displayId: bodyDisplayId,
    clientId: bodyClientId,
    hwStats: _droppedHwStats,
    browserStats: bodyBrowserStats,
    sharedState: bodySharedState,
    providerHealth: bodyProviderHealth,
    brightness: bodyBrightness,
    timerSessionId: bodyTimerSessionId,
    activeAlerts: bodyActiveAlerts,
    profileScheduled: bodyProfileScheduled,
    reportedViewport: bodyReportedViewport,
  } = body as Record<string, unknown>;
  void _droppedHwStats;
  const reportedViewport = parseReportedViewport(bodyReportedViewport);
  // The remote seeds controls from these, so a malformed value must read as
  // "unknown" (field absent), never as a bogus number the slider would jump
  // to or a schedule note the phone would show.
  const statusPayload: StatusReportBody = {
    ...reportedStatus(body),
    ...(typeof bodyBrightness === 'number' && Number.isFinite(bodyBrightness)
      ? { brightness: Math.max(0, Math.min(100, Math.round(bodyBrightness))) }
      : {}),
    ...(bodyTimerSessionId === null || (typeof bodyTimerSessionId === 'string' && bodyTimerSessionId.length <= 128)
      ? { timerSessionId: bodyTimerSessionId }
      : {}),
    ...(typeof bodyActiveAlerts === 'number' && Number.isInteger(bodyActiveAlerts) && bodyActiveAlerts >= 0
      ? { activeAlerts: bodyActiveAlerts }
      : {}),
    ...(typeof bodyProfileScheduled === 'boolean' ? { profileScheduled: bodyProfileScheduled } : {}),
  };
  const rawDisplayId =
    typeof bodyDisplayId === 'string' ? bodyDisplayId : queryDisplayId;
  // Validate the body field too: `pickDisplayId` only validates the body
  // when `validateDisplayTarget` is invoked, so do it here for status reports.
  const validatedDisplayId = validateDisplayTarget(rawDisplayId, { allowBroadcast: false });
  if (validatedDisplayId instanceof NextResponse) return validatedDisplayId;

  let browserStats: ReturnType<typeof validateBrowserStats> | undefined;
  if (bodyBrowserStats !== undefined) {
    const parsed = validateBrowserStats(bodyBrowserStats);
    if (!parsed) {
      return NextResponse.json({ error: 'Invalid browserStats' }, { status: 400 });
    }
    browserStats = parsed;
  }

  return {
    statusPayload,
    bodyClientId,
    bodySharedState,
    bodyProviderHealth,
    browserStats,
    reportedViewport,
    validatedDisplayId,
  };
}

function parseReportedViewport(raw: unknown): { width: number; height: number } | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const v = raw as { width?: unknown; height?: unknown };
  if (typeof v.width !== 'number' || typeof v.height !== 'number') return undefined;
  return { width: v.width, height: v.height };
}

/**
 * The viewport a heartbeat carries. An adopted wall sends it inside
 * `browserStats`; the not-yet-adopted page sends it as its own
 * `reportedViewport` field. Both end up in the one `reportedViewport` field
 * that `/api/displays`, the editor panels and the adoption form read.
 */
function heartbeatViewport(parsed: ParsedStatusReport): { width: number; height: number } | undefined {
  const { browserStats, reportedViewport } = parsed;
  if (
    browserStats &&
    typeof browserStats.viewportWidth === 'number' &&
    typeof browserStats.viewportHeight === 'number'
  ) {
    return { width: browserStats.viewportWidth, height: browserStats.viewportHeight };
  }
  return reportedViewport;
}

/** Push the heartbeat into the in-memory statusMap. */
function applyStatusHeartbeat(parsed: ParsedStatusReport): void {
  const { statusPayload, browserStats, validatedDisplayId } = parsed;
  const viewport = heartbeatViewport(parsed);
  const status: DisplayStatus = {
    ...statusPayload,
    ...(browserStats ? { browserStats } : {}),
    ...(viewport ? { reportedViewport: viewport } : {}),
  };
  setDisplayStatus(status, validatedDisplayId);
}

/**
 * Record the per-client viewport report so the editor can surface "N things
 * are reporting with this display ID" instead of silently flapping between
 * whichever client POSTed most recently. Also stashes the source IP so the
 * user can trace a phantom reporter back to its device on the LAN (critical
 * when the Pi they *think* is posting is actually off).
 */
function recordStatusViewport(request: NextRequest, parsed: ParsedStatusReport): void {
  const { bodyClientId, validatedDisplayId } = parsed;
  const viewport = heartbeatViewport(parsed);
  if (validatedDisplayId && typeof bodyClientId === 'string' && bodyClientId.length > 0 && viewport) {
    recordViewportReport(
      validatedDisplayId,
      bodyClientId,
      viewport.width,
      viewport.height,
      getClientIP(request),
    );
  }
}

async function handleStatus(
  request: NextRequest,
  queryDisplayId: string | undefined,
): Promise<NextResponse> {
  const body = await readBody(request, STATUS_BODY_BYTES);
  if (body instanceof NextResponse) return body;
  const parsed = parseStatusReport(body, queryDisplayId);
  if (parsed instanceof NextResponse) return parsed;

  await reserveAdoptedPlaces();
  applyStatusHeartbeat(parsed);

  // Shared-state bus snapshot piggybacking on the heartbeat: stored per
  // display so the editor can show live values next to condition inputs.
  if (parsed.bodySharedState !== undefined) {
    recordSharedStateReport(parsed.validatedDisplayId, parsed.bodySharedState);
  }
  // Provider-health snapshot piggybacks the same heartbeat, stored per display
  // so the editor can explain an unhealthy plugin next to its keys.
  if (parsed.bodyProviderHealth !== undefined) {
    recordProviderHealthReport(parsed.validatedDisplayId, parsed.bodyProviderHealth);
  }

  recordStatusViewport(request, parsed);

  return NextResponse.json({ ok: true });
}

/**
 * Body field overrides query string when both are provided. Returns the
 * validated value, or a 400 NextResponse on a slug violation.
 */
function pickDisplayId(
  body: Record<string, unknown> | null,
  fallback: string | undefined,
  opts: { allowBroadcast: boolean },
): string | undefined | NextResponse {
  const fromBody = body?.displayId;
  if (typeof fromBody === 'string' && fromBody.length > 0) {
    return validateDisplayTarget(fromBody, opts);
  }
  return fallback;
}

/**
 * An alert's title and message are free text an automation writes, and a
 * camera system's webhook can carry a picture of what it saw in the same
 * body, so an alert gets far more room than a command's few short fields.
 */
const ALERT_BODY_BYTES = 1024 * 1024;

/**
 * A heartbeat carries the wall's shared-state snapshot for the editor: up to
 * 256 keys of 1 KB each, which comes to about 300 KB, and more when the
 * values hold quotes or non-Latin letters. Usually it is under 1 KB.
 */
const STATUS_BODY_BYTES = 1024 * 1024;

/**
 * The body of a command. Most commands can be sent with none (the display
 * comes from the address), so an empty body answers null. One that is there
 * and does not parse is refused: a body cut off on the way has lost its
 * `displayId`, and reading it as "no body" would send the command to
 * another display with a 200.
 */
async function readBody(
  request: NextRequest,
  maxBytes?: number,
): Promise<Record<string, unknown> | null | NextResponse> {
  return parseJsonBody<Record<string, unknown>>(request, { allowEmpty: true, maxBytes });
}
