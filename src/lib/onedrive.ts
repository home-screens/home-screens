import { requireSource } from './module-offer-refusal';
import { getSecret } from './secrets';
import { fetchWithTimeout, createTTLCache, type FetchRetryOptions } from './api-utils';
import { createPictureBytesCache } from './picture-proxy';
import { shuffleArray } from './shuffle';
import { createOAuthTokenStore } from './oauth-token-store';
import { classifyDeviceTokenAnswer, type DeviceTokenAnswer } from './oauth-device-flow';
import { requestDeviceCodeGrant } from './oauth-form-post';
import { ONEDRIVE_MAX_SAMPLE } from './onedrive-shared';
import { PICTURE_HEAD_BYTES, sniffImageContentType } from './media-formats';
import { logger } from './logger';
import type { MediaListItem } from '@/types/config';

/**
 * Microsoft Graph client for the OneDrive photo source.
 *
 * Sign-in is the OAuth device-code flow against personal Microsoft accounts
 * (the `consumers` authority): any device, including a phone, can finish
 * it at the verification URI, no redirect URI or client secret is needed,
 * and the user only supplies an Application (client) ID of their own app
 * registration. There is no revocation endpoint for consumer grants, so
 * disconnect just drops the stored tokens (the user can also revoke the
 * grant from their Microsoft account page).
 *
 * Photos are read-only (`Files.Read`); `User.Read` exists only so the status
 * line can say whose account is connected.
 */

const log = logger('onedrive');

const DEVICE_URL = 'https://login.microsoftonline.com/consumers/oauth2/v2.0/devicecode';
const TOKEN_URL = 'https://login.microsoftonline.com/consumers/oauth2/v2.0/token';
const GRAPH = 'https://graph.microsoft.com/v1.0';

/** Minimal read-only scopes: drive items, a refresh token, and /me for the status line. */
const ONEDRIVE_SCOPES = 'Files.Read offline_access User.Read';

const PAGE_SIZE = 200;
/** Bounds folders full of non-image files; stopping early only narrows the
 *  already-approximate sample. Both list calls pin $top to PAGE_SIZE, so this
 *  is a real ceiling: 25 x 200 items scanned to fill a 1,000-photo sample. */
const MAX_LIST_PAGES = 25;

/** What went wrong, for routes that let the editor translate the reason. */
export type OneDriveErrorCode = 'credentials_missing' | 'start_failed';

export class OneDriveError extends Error {
  /** HTTP status the API route should respond with. */
  constructor(message: string, readonly status: number = 502, readonly code?: OneDriveErrorCode) {
    super(message);
  }
}

// ── Token store ───────────────────────────────────────────────────────

export async function getMicrosoftClientId(): Promise<string | null> {
  const id = await getSecret('microsoft_client_id');
  return id?.trim() || null;
}

const tokenStore = createOAuthTokenStore({
  tokensPath: 'data/onedrive-tokens.json',
  logName: 'onedrive',
  getTokenClient: async () => {
    const clientId = await getMicrosoftClientId();
    if (!clientId) throw new Error('OneDrive Application ID is not set');
    return { tokenUrl: TOKEN_URL, params: { client_id: clientId } };
  },
  hasCredentials: async () => (await getMicrosoftClientId()) !== null,
});

/** The OneDrive grant's token store, exported for the credential backup. */
export const onedriveTokenStore = tokenStore;

export const onedriveVerifyConnected = tokenStore.verifyConnected;
export async function onedriveDisconnect(): Promise<void> {
  cancelDeviceFlow();
  await tokenStore.disconnect();
  // Dropping the grant has to drop what the grant already fetched: the byte
  // cache below holds photos for 24h, so without this "Disconnect OneDrive"
  // would leave them on the wall for another day.
  clearOneDriveCaches();
}

// ── Route caches ──────────────────────────────────────────────────────

/**
 * Both photo caches live here rather than in their route modules so that
 * `onedriveDisconnect` can empty them. Sizing matches the Immich equivalents:
 * five minutes for a photo list, a day for the decoded bytes.
 */
export const onedrivePhotoListCache = createTTLCache<MediaListItem[]>(5 * 60_000);
export const onedrivePhotoBytesCache = createPictureBytesCache();

/** Every picture seen in each folder that was listed, so the wall's route can tell one from any other file. */
const picturesByFolder = new Map<string, Set<string>>();
/** When a folder was last read only to answer `isPictureInFolders`, and the read if it is still out. */
const folderChecks = new Map<string, { at: number; read: Promise<unknown> }>();
const FOLDER_CHECK_MS = 60_000;

/**
 * Whether `itemId` is a picture in one of `folderIds`. A wall keeps its list
 * for a while, so a hub that restarted in between has not listed the folder
 * yet and reads it once here; at most once a minute, so made-up ids cannot
 * keep it asking Microsoft.
 */
export async function isPictureInFolders(itemId: string, folderIds: Iterable<string>): Promise<boolean> {
  const folders = [...folderIds];
  const seen = () => folders.some((id) => picturesByFolder.get(id)?.has(itemId));
  if (seen()) return true;
  await Promise.all(folders.map((id) => {
    let check = folderChecks.get(id);
    if (!check || Date.now() - check.at > FOLDER_CHECK_MS) {
      check = { at: Date.now(), read: listPhotos(id, 1).catch((error) => {
        log.warn('Could not read a folder to check a picture:', error instanceof Error ? error.message : error);
      }) };
      folderChecks.set(id, check);
    }
    return check.read;
  }));
  return seen();
}

function clearOneDriveCaches(): void {
  picturesByFolder.clear();
  folderChecks.clear();
  onedrivePhotoListCache.clear();
  onedrivePhotoBytesCache.clear();
}

// ── Device-code sign-in ───────────────────────────────────────────────

interface PendingDeviceFlow {
  deviceCode: string;
  clientId: string;
  expiresAt: number;
}

/** Single pending flow per hub: one Microsoft account, like Immich is one server. */
let pendingDeviceFlow: PendingDeviceFlow | null = null;

export function cancelDeviceFlow(): void {
  pendingDeviceFlow = null;
}

export interface DeviceFlowStart {
  userCode: string;
  verificationUri: string;
  intervalMs: number;
  expiresInSeconds: number;
}

export async function startDeviceFlow(): Promise<DeviceFlowStart> {
  requireSource('onedrive');
  const clientId = await getMicrosoftClientId();
  if (!clientId) throw new OneDriveError('Add your Microsoft Application ID in Settings, API keys first', 400, 'credentials_missing');

  const start = await requestDeviceCodeGrant(DEVICE_URL, { client_id: clientId, scope: ONEDRIVE_SCOPES }, 15_000);
  if (!start.ok) {
    log.error('Device flow failed to start:', start.detail || start.status);
    throw new OneDriveError('Microsoft would not start sign-in. Check the Application ID.', 400, 'start_failed');
  }
  const { grant } = start;
  const expiresInSeconds = grant.expiresIn ?? 900;
  pendingDeviceFlow = {
    deviceCode: grant.deviceCode,
    clientId,
    expiresAt: Date.now() + expiresInSeconds * 1000,
  };
  return {
    userCode: grant.userCode,
    verificationUri: grant.verificationUrl || 'https://microsoft.com/link',
    intervalMs: Math.max((grant.interval ?? 5) * 1000, 2000),
    expiresInSeconds,
  };
}

export type DevicePollState = 'idle' | 'pending' | 'connected' | 'expired' | 'declined' | 'failed';

export interface DevicePollResult {
  state: DevicePollState;
  message?: string;
  /** On pending: Microsoft asked for polls spaced further apart. */
  slowDown?: true;
}

/** One poll attempt of the pending flow. Callers space calls at the start's intervalMs. */
export async function pollDeviceFlow(): Promise<DevicePollResult> {
  requireSource('onedrive');
  const pending = pendingDeviceFlow;
  if (!pending) return { state: 'idle' };
  if (Date.now() > pending.expiresAt) {
    pendingDeviceFlow = null;
    return { state: 'expired' };
  }

  let answer: DeviceTokenAnswer;
  try {
    const res = await fetchWithTimeout(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
        client_id: pending.clientId,
        device_code: pending.deviceCode,
      }),
      timeout: 15_000,
    });
    answer = classifyDeviceTokenAnswer(res.status, await res.json().catch(() => null));
  } catch (err) {
    // Microsoft did not answer at all. The code on screen is still good for
    // its whole lifetime, so keep waiting rather than end a sign-in the
    // family may be halfway through.
    log.warn('Device poll got no answer:', err instanceof Error ? err.message : err);
    answer = { kind: 'transient' };
  }

  switch (answer.kind) {
    case 'granted': {
      const data = answer.tokens;
      if (typeof data.access_token !== 'string' || !data.access_token) {
        pendingDeviceFlow = null;
        log.error('Device flow answered without a token');
        return { state: 'failed', message: 'Microsoft did not return a sign-in' };
      }
      pendingDeviceFlow = null;
      await tokenStore.saveTokens({
        access_token: data.access_token,
        refresh_token: typeof data.refresh_token === 'string' ? data.refresh_token : null,
        expiry_date: Date.now() + (typeof data.expires_in === 'number' ? data.expires_in : 3600) * 1000,
        token_type: typeof data.token_type === 'string' ? data.token_type : null,
        scope: typeof data.scope === 'string' ? data.scope : undefined,
      });
      return { state: 'connected' };
    }
    case 'pending':
    case 'transient':
      return { state: 'pending' };
    case 'slowDown':
      return { state: 'pending', slowDown: true };
    case 'expired':
      pendingDeviceFlow = null;
      return { state: 'expired' };
    case 'denied':
      pendingDeviceFlow = null;
      if (answer.declined) return { state: 'declined' };
      log.error('Device flow failed:', answer.detail);
      return { state: 'failed', message: answer.detail || 'Sign-in did not work' };
  }
}

// ── Graph calls ───────────────────────────────────────────────────────

async function onedriveFetch(path: string, init?: FetchRetryOptions): Promise<Response> {
  requireSource('onedrive');
  const token = await tokenStore.getAccessToken();
  if (!token) throw new OneDriveError('Not connected to OneDrive', 401);
  // Absolute URLs come from @odata.nextLink pagination; paths join onto GRAPH.
  // Response-supplied URLs must stay on Graph, like the picker's content URLs.
  let url: string;
  if (path.startsWith('http')) {
    if (!path.startsWith(GRAPH)) throw new OneDriveError('Unexpected Graph URL', 502);
    url = path;
  } else {
    url = `${GRAPH}${path}`;
  }
  return fetchWithTimeout(url, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, ...init?.headers },
  });
}

// ── Folder browser ────────────────────────────────────────────────────

export interface OneDriveFolder {
  id: string;
  name: string;
  /** Human-readable trail like "OneDrive / Pictures / Family", display only. */
  path: string;
  childCount: number | null;
}

export interface OneDriveSubfolder {
  id: string;
  name: string;
}

interface DriveItem {
  id: string;
  name?: string | null;
  folder?: { childCount?: number | null } | null;
  image?: unknown;
  deleted?: unknown;
  parentReference?: { path?: string | null } | null;
}

/** "OneDrive" for the root, otherwise the parent trail plus the item name. */
function folderDisplayPath(item: DriveItem): string {
  const raw = item.parentReference?.path ?? '';
  const match = /\/drive\/root:\/?(.*)$/.exec(raw);
  const ancestors = match && match[1] ? match[1].split('/').filter(Boolean) : [];
  const isRoot = ancestors.length === 0 && (item.name == null || item.name === 'root');
  if (isRoot) return 'OneDrive';
  // Graph percent-encodes path segments ("My Photos" → "My%20Photos");
  // decode each, tolerating a stray % that would throw URIError.
  const decode = (segment: string) => {
    try { return decodeURIComponent(segment); } catch { return segment; }
  };
  return ['OneDrive', ...ancestors.map(decode), item.name ?? ''].filter(Boolean).join(' / ');
}

/**
 * The folder itself (root when itemId is omitted) plus its immediate
 * subfolders. Children cannot be filtered server-side, so the page is
 * filtered hub-side; the first 200 subfolders are plenty for browsing.
 */
export async function listFolders(itemId?: string): Promise<{ folder: OneDriveFolder; subfolders: OneDriveSubfolder[] }> {
  const select = '$select=id,name,folder,parentReference';
  const itemPath = itemId ? `/me/drive/items/${encodeURIComponent(itemId)}?${select}` : `/me/drive/root?${select}`;
  const itemRes = await onedriveFetch(itemPath, { timeout: 15_000 });
  if (!itemRes.ok) {
    throw new OneDriveError(
      itemRes.status === 404 ? 'Folder not found' : 'Could not read the OneDrive folder',
      itemRes.status === 401 ? 401 : itemRes.status === 404 ? 404 : 502,
    );
  }
  const item: DriveItem = await itemRes.json();

  const childrenRes = await onedriveFetch(
    `/me/drive/items/${encodeURIComponent(item.id)}/children?$select=id,name,folder&$top=${PAGE_SIZE}`,
    { timeout: 15_000 },
  );
  if (!childrenRes.ok) throw new OneDriveError('Could not read the folder', childrenRes.status === 401 ? 401 : 502);
  const children = await childrenRes.json();

  const displayPath = folderDisplayPath(item);
  return {
    folder: {
      id: item.id,
      name: displayPath === 'OneDrive' ? 'OneDrive' : (item.name ?? ''),
      path: displayPath,
      childCount: item.folder?.childCount ?? null,
    },
    subfolders: ((children.value ?? []) as DriveItem[])
      .filter((child) => child.folder != null)
      .map((child) => ({ id: child.id, name: child.name ?? '' })),
  };
}

// ── Photo listing ─────────────────────────────────────────────────────

export interface OneDrivePhoto {
  id: string;
  name: string;
}

/**
 * Images from one folder AND everything inside it, shuffled. Graph's delta
 * enumeration walks the whole subtree in one paged chain, which has no
 * random search (Immich does), so the hub keeps only live items with an
 * image facet, up to ONEDRIVE_MAX_SAMPLE, then shuffles and slices. Items
 * come back in Graph's name order, so folders larger than the cap are
 * name-biased; the editor panel flags any folder with subfolders or
 * many direct children, since childCount alone can't see the tree size.
 */
export async function listPhotos(folderId: string, count: number): Promise<OneDrivePhoto[]> {
  const images: OneDrivePhoto[] = [];
  let pages = 0;
  let url: string | null =
    `/me/drive/items/${encodeURIComponent(folderId)}/delta?$select=id,name,image,folder,deleted&$top=${PAGE_SIZE}`;

  while (url && images.length < ONEDRIVE_MAX_SAMPLE && pages < MAX_LIST_PAGES) {
    pages += 1;
    const res = await onedriveFetch(url, { timeout: 15_000 });
    if (!res.ok) {
      throw new OneDriveError(
        res.status === 404 ? 'Folder not found' : 'Could not read the OneDrive folder',
        res.status === 401 ? 401 : res.status === 404 ? 404 : 502,
      );
    }
    const data = await res.json();
    for (const item of (data.value ?? []) as DriveItem[]) {
      // delta returns folders and tombstones for deleted items alongside
      // the files; keep only live images.
      if (item.image && !item.folder && !item.deleted) {
        images.push({ id: item.id, name: item.name ?? item.id });
      }
    }
    url = (data['@odata.nextLink'] as string | undefined) ?? null;
  }

  // Added to, never replaced: a wall may still be showing the list before this one.
  const known = picturesByFolder.get(folderId) ?? new Set<string>();
  for (const image of images) known.add(image.id);
  picturesByFolder.set(folderId, known);

  return shuffleArray(images).slice(0, Math.min(count, ONEDRIVE_MAX_SAMPLE));
}

// ── Thumbnails + account ──────────────────────────────────────────────

/** Largest original we are willing to buffer when no thumbnail exists. */
const MAX_ORIGINAL_BYTES = 20 * 1024 * 1024;

/**
 * A single photo's bytes. Never hand the display a Graph download URL:
 * they expire after about an hour; the hub proxies and caches instead.
 * Slides use the ~1920px `large` thumbnail, the editor strip `medium`;
 * original camera files are needlessly heavy for a Pi.
 *
 * Graph 404s the thumbnail path for items it has not generated one for
 * (freshly uploaded, or a format it cannot render). Those items still carry
 * an image facet, so they reach the slideshow and would otherwise sit blank
 * for a whole slide interval; fall back to the original bytes, bounded so a
 * 60MB raw file can't be pulled onto a Pi.
 */
export async function fetchThumbnail(
  itemId: string,
  size: 'preview' | 'thumbnail',
): Promise<{ data: ArrayBuffer; contentType: string }> {
  const graphSize = size === 'preview' ? 'large' : 'medium';
  const res = await onedriveFetch(
    `/me/drive/items/${encodeURIComponent(itemId)}/thumbnails/0/${graphSize}/content`,
    { timeout: 20_000 },
  );
  if (res.ok) {
    return { data: await res.arrayBuffer(), contentType: res.headers.get('Content-Type') || 'image/jpeg' };
  }
  if (res.status === 401) throw new OneDriveError('Could not load the photo', 401);
  if (res.status !== 404) throw new OneDriveError('Could not load the photo', 502);
  return fetchOriginal(itemId);
}

async function fetchOriginal(itemId: string): Promise<{ data: ArrayBuffer; contentType: string }> {
  const res = await onedriveFetch(`/me/drive/items/${encodeURIComponent(itemId)}/content`, { timeout: 30_000 });
  if (!res.ok) throw new OneDriveError('Could not load the photo', res.status === 401 ? 401 : 502);
  const declared = Number(res.headers.get('Content-Length'));
  if (declared > MAX_ORIGINAL_BYTES) {
    log.error('Photo has no thumbnail and its original is too large to proxy:', itemId);
    throw new OneDriveError('Could not load the photo', 502);
  }
  const data = await res.arrayBuffer();
  // Content-Length is advisory; re-check what actually arrived before caching it.
  if (data.byteLength > MAX_ORIGINAL_BYTES) {
    log.error('Photo has no thumbnail and its original is too large to proxy:', itemId);
    throw new OneDriveError('Could not load the photo', 502);
  }
  // No thumbnail also describes a document. Only a picture may leave here:
  // one by its bytes, or one Microsoft calls a picture (HEIC, TIFF), though
  // never an SVG, which a browser opened on it would run as a page.
  const contentType = res.headers.get('Content-Type');
  const called = contentType?.toLowerCase() ?? '';
  const isPicture = sniffImageContentType(new Uint8Array(data).subarray(0, PICTURE_HEAD_BYTES)) !== null
    || (called.startsWith('image/') && !called.startsWith('image/svg'));
  if (!isPicture) {
    log.warn('Refused to serve a file that is not a picture:', itemId);
    throw new OneDriveError('Could not load the photo', 404);
  }
  return { data, contentType: contentType || 'image/jpeg' };
}

/** Whose account is connected, for the status line. Best-effort. */
export async function getAccount(): Promise<string | null> {
  try {
    const res = await onedriveFetch('/me?$select=displayName,mail,userPrincipalName', { timeout: 10_000 });
    if (!res.ok) return null;
    const data = await res.json();
    return data.mail || data.userPrincipalName || data.displayName || null;
  } catch {
    return null;
  }
}
