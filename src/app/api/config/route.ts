import os from 'os';
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { readConfig, updateConfigAtomic, configRevision } from '@/lib/config';
import { readConfigCached } from '@/lib/config-cache';
import { CONFIG_REVISION_HEADER, wallCopyRevision } from '@/lib/config-revision';
import { HUB_TIMEZONE_HEADER } from '@/lib/timezone';
import { HOST_CAPABILITIES_HEADER } from '@/lib/host-capabilities';
import { hostCapabilitiesHere } from '@/lib/system-update-state';
import { isPhoneApp } from '@/lib/phone-app';
import { REMOTE_ACCESS_HEADER, remoteAccessOffered } from '@/lib/remote-access-offer';
import { hubTimezone } from '@/lib/household-day';
import { settleTodoMigration } from '@/lib/todo-data';
import { saveImportedConfig } from '@/lib/family-import';
import { readTransactionFile, withDataTransaction } from '@/lib/data-transaction';
import { settleFamilyMigration } from '@/lib/family-data';
import { withFamilyData, validateMemberReferences } from '@/lib/family-api';
import { getAllScreens } from '@/lib/display-filter';
import { answersFor, configForWall, wallBody, wallEtag } from '@/lib/wall-config';
import { MODULE_OFFER_HEADER, manifestHeaderValue } from '@/lib/module-manifest';
import { moduleManifest } from '@/lib/module-manifest-file';
import { putHubPanelOnScreen } from '@/lib/hub-panel-sync';
import { currentConfigSavedAt, keepWhatTheEditorReplaced } from '@/lib/earlier-saves';
import { withAuth, withDisplayAuth, parseJsonBody } from '@/lib/api-utils';
import { hasEditorSession } from '@/lib/auth';
import { maybeSendBeacon } from '@/lib/telemetry';
import { validateConfigForWrite } from '@/lib/config-validation';
import { keepSetupMark } from '@/lib/setup-wizard';
import { repairConfigShape } from '@/lib/config-repair';
import { keepHomeName } from '@/lib/home-name';
import { getLatestSchemaVersion, migrateUp } from '@/lib/migrations';
import type { ScreenConfiguration } from '@/types/config';
import { logger } from '@/lib/logger';

const log = logger('config');

export const dynamic = 'force-dynamic';

/**
 * A whole config: every display, screen and card the household has built. A
 * busy home's is several hundred KB, so this leaves a wide margin and still
 * stops a body nobody could have made in the editor.
 */
const CONFIG_BODY_BYTES = 16 * 1024 * 1024;

/**
 * Every config response also names the hub's own zone. With none saved it is
 * the household's zone on every surface, and only the hub knows it: a kiosk or
 * a laptop asking `Intl` gets its own machine's zone instead.
 */
function withRevision(config: ScreenConfiguration): Record<string, string> {
  return { [CONFIG_REVISION_HEADER]: configRevision(config), [HUB_TIMEZONE_HEADER]: hubTimezone(), ...offerHeader() };
}

/**
 * Which modules and services this hub offers, on every config answer while a
 * modules file is in force. A hub without one sends nothing about it.
 */
function offerHeader(): Record<string, string> {
  const value = manifestHeaderValue(moduleManifest());
  return value ? { [MODULE_OFFER_HEADER]: value } : {};
}

export const GET = withDisplayAuth(async (request: NextRequest) => {
  // A kiosk names its display, and a single-display wall names the default
  // slot; the editor names none and gets the whole document.
  const displayId = new URL(request.url).searchParams.get('display');

  // Before reading: the upgrade fold rewrites config.json, and a revision
  // handed out just before it runs is stale by the time the editor saves.
  const config = await withFamilyData(async () => {
    await settleTodoMigration();
    // A wall reads the cache, which parses the file again only when it
    // changes; so does its 3 s heartbeat, whose config revision is the ETag
    // below, so the two can never disagree about a version. The editor's read
    // stays uncached: its revision has to be computed from bytes just read
    // or a save can be compared against a stale hash.
    return displayId ? readConfigCached() : readConfig();
  });
  // Start detached telemetry only after leaving the family transaction.
  maybeSendBeacon(config).catch(() => {});

  // The display key, a wall or an allowed network asking for the whole
  // document: an automation looking up a module's id. It gets every screen
  // but no private calendar address, under a revision no save can match.
  if (!displayId && !(await hasEditorSession(request))) {
    return NextResponse.json(configForWall(config), {
      headers: { ...withRevision(config), [CONFIG_REVISION_HEADER]: wallCopyRevision(configRevision(config)) },
    });
  }

  // The revision is always the WHOLE document's hash, filtered response or
  // not: it is the editor's compare-and-swap token, and a hash over a scoped
  // body would never match what PUT compares against.
  // The editor also learns what this install can do to its own computer, so
  // every Settings page can leave out what would only be refused.
  // And whether remote access is offered here, which adds its Settings
  // page; a hub that does not offer it sends nothing about it. Nor inside
  // the phone app, which may not lead to anything that is paid for elsewhere.
  if (!displayId) {
    return NextResponse.json(config, {
      headers: {
        ...withRevision(config),
        [HOST_CAPABILITIES_HEADER]: JSON.stringify(hostCapabilitiesHere()),
        ...(remoteAccessOffered() && !isPhoneApp(request.headers.get('user-agent')) ? { [REMOTE_ACCESS_HEADER]: '1' } : {}),
      },
    });
  }

  const answers = answersFor(config);
  const zone = hubTimezone();
  const headers = {
    [CONFIG_REVISION_HEADER]: answers.revision,
    [HUB_TIMEZONE_HEADER]: zone,
    ...offerHeader(),
    ETag: wallEtag(answers.revision, zone),
  };
  // The wall sends back the ETag of the answer it last applied.
  if (request.headers.get('if-none-match') === headers.ETag) {
    return new NextResponse(null, { status: 304, headers });
  }
  return new NextResponse(wallBody(config, answers, displayId), {
    headers: { ...headers, 'Content-Type': 'application/json' },
  });
}, 'Failed to read config');

/**
 * Whole-config save. When the client sends the revision it loaded
 * (`X-Config-Revision`), the write is a compare-and-swap: a config that
 * changed on disk since then is not overwritten, and the 409 body carries the
 * newer config (plus its revision in the header) so the editor can offer
 * "load theirs / keep mine" instead of silently undoing someone else's edit.
 * Clients that send no revision keep the old last-writer-wins behaviour.
 */
export const PUT = withAuth(async (request: NextRequest) => {
  // Parse and validate before taking the data lock: the body is the client's
  // input, not persisted state, and every display poll queues behind the
  // lock while it is held.
  const body = await parseJsonBody<ScreenConfiguration>(request, { maxBytes: CONFIG_BODY_BYTES });
  if (body instanceof NextResponse) return body;
  const invalid = validateConfigForWrite(body);
  if (invalid) return NextResponse.json({ error: invalid }, { status: 400 });
  return saveConfig(request, body);
}, 'Failed to write config');

async function saveConfig(request: NextRequest, config: ScreenConfiguration): Promise<NextResponse> {
  return withDataTransaction(async () => {
    // The revision check and the write happen inside the store's queue, so a
    // save that lands between our read and our write is seen, not clobbered.
    const expected = request.headers.get(CONFIG_REVISION_HEADER);
    const replacedAt = await currentConfigSavedAt();
    const seen: { prev: ScreenConfiguration | null; conflict: ScreenConfiguration | null } = { prev: null, conflict: null };
    // A validated editor copy can repair syntactically broken config data.
    // Only the replaced config may be corrupt: lock/recovery/permission errors
    // still fail, and the journal keeps its exact corrupt before-image.
    const raw = await readTransactionFile('data/config.json');
    let corrupt = false;
    if (raw !== null) {
      try { JSON.parse(raw); } catch { corrupt = true; }
    }
    if (!corrupt) await settleFamilyMigration();
    const current = corrupt ? null : await readConfig();
    if (current && expected && configRevision(current) !== expected) {
      return NextResponse.json(
        { error: 'The layout was changed somewhere else since it was loaded.', config: current },
        { status: 409, headers: withRevision(current) },
      );
    }
    let saved: ScreenConfiguration = config;
    const legacy = config.settings.calendar?.people !== undefined
      || getAllScreens(config).some((screen) => screen.modules.some((mod) => mod.type === 'todo' && Array.isArray((mod.config as { items?: unknown }).items)));
    if (legacy || corrupt) {
      seen.prev = current;
      saved = await saveImportedConfig(config);
    } else {
      const references = await validateMemberReferences(Object.keys(config.settings.calendar?.personSources ?? {}));
      if (references) return references;
      // An editor left open across an update still holds the older schema.
      // Stored as sent, the next read would bring it up to date and change
      // its revision, so every later save from that editor was refused as
      // "changed somewhere else". Bring it up to date here; the editor takes
      // the answer in place of its own copy.
      if ((config.version ?? 0) < getLatestSchemaVersion()) saved = migrateUp(config).config;
      await updateConfigAtomic((latest) => {
        seen.prev = latest;
        // The editor was handed the file as `readConfig` draws it, with what a
        // hand edit left half-written repaired, so its revision is the
        // repaired one. Comparing with the file as stored refused every save
        // from a hand-edited file as "changed somewhere else".
        const drawn = repairConfigShape(latest);
        if (expected && configRevision(drawn) !== expected) {
          seen.conflict = drawn;
          return latest;
        }
        // The home keeps its name when its first display is added. The
        // editor takes the answer in place of its own copy.
        // A save may take the first-setup mark off and never puts it on.
        saved = keepHomeName(latest, keepSetupMark(latest, saved), os.hostname());
        return saved;
      });
    }
    if (seen.conflict) {
      return NextResponse.json(
        { error: 'The layout was changed somewhere else since it was loaded.', config: seen.conflict },
        { status: 409, headers: withRevision(seen.conflict) },
      );
    }

    // What the first save of a stretch of editing replaced becomes an
    // earlier save, dated when it was itself saved. Losing one must not fail
    // the save it rides on.
    if (seen.prev && configRevision(seen.prev) !== configRevision(saved)) {
      await keepWhatTheEditorReplaced(seen.prev, replacedAt ?? new Date(), new Date())
        .catch((e) => log.error('Could not keep the earlier save:', e));
    }

    putHubPanelOnScreen(seen.prev, saved);

    return NextResponse.json(saved, { headers: withRevision(saved) });
  });
}
