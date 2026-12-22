/**
 * What an alert request asks for, wherever its words were put.
 *
 * An alert can be described in a JSON body, in the address
 * (`?title=...&type=warning`), or by both. The address form is for senders
 * that can call a URL but cannot write the body: a camera system's webhook,
 * a doorbell, a bookmark on a phone. A value in the body wins over the same
 * one in the address.
 *
 * UniFi Protect's webhook posts its own fixed body, `{ "alarm": { "name":
 * ... }, "timestamp": ... }`. When nothing else gives a title, the name the
 * household gave that alarm is the title, so pasting the plain address into
 * Protect is the whole setup. What set the alarm off (`triggers`) becomes
 * the line under the title, and the picture Protect attaches when its Use
 * Thumbnails switch is on (`alarm.thumbnail`) is shown with the alert.
 */

import type { AlertType } from '@/types/config';

const ALERT_TYPES: readonly AlertType[] = ['info', 'warning', 'urgent'];

/**
 * The kinds of thing a camera says it saw that the wall has a word for.
 * The wall turns each into the household's language (`alerts.seen.*`).
 */
export const ALERT_SEEN_KINDS = ['motion', 'person', 'vehicle', 'animal', 'package', 'ring'] as const;
export type AlertSeenKind = (typeof ALERT_SEEN_KINDS)[number];

/**
 * A picture travels inside the alert, never as an address: the wall would
 * otherwise fetch whatever address a sender names. A camera frame is well
 * under this; the request body is capped lower still.
 */
const PICTURE_PATTERN = /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/;
const MAX_PICTURE_CHARS = 1024 * 1024;

/** A name or number plate a camera recognised. Longer than this is not one. */
const MAX_RECOGNISED_CHARS = 60;

/** More words than a wall can show. The rest is dropped, so a chatty automation still gets its alert up. */
const MAX_ALERT_TITLE_CHARS = 300;
const MAX_ALERT_MESSAGE_CHARS = 4_000;
const MAX_ALERT_ICON_CHARS = 200;

export interface AlertRequest {
  type: AlertType;
  title: string;
  message: string;
  duration?: number;
  icon?: string;
  dismissible?: boolean;
  wake?: boolean;
  /** A picture to show with the alert, as a `data:image/...;base64,` address. */
  image?: string;
  /** What a camera saw, when no message says it in words. */
  seen?: AlertSeenKind[];
}

export type AlertRequestResult =
  | { ok: true; alert: AlertRequest }
  | { ok: false; error: string };

/** Whether the address alone says what the alert reads. */
export function addressDescribesAlert(query: URLSearchParams): boolean {
  return Boolean(query.get('title') || query.get('message'));
}

function switchFromAddress(value: string | null): boolean | undefined {
  if (value === 'true' || value === '1') return true;
  if (value === 'false' || value === '0') return false;
  return undefined;
}

function durationFromAddress(value: string | null): number | undefined {
  if (value === null || value.trim() === '') return undefined;
  const duration = Number(value);
  return Number.isFinite(duration) ? duration : undefined;
}

function picture(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > MAX_PICTURE_CHARS) return undefined;
  return PICTURE_PATTERN.test(value) ? value : undefined;
}

/** What a UniFi Protect webhook body says, if this is one. */
interface ProtectAlarm {
  name?: string;
  /** Names and number plates it recognised, in the order it sent them. */
  recognised: string[];
  seen: AlertSeenKind[];
  thumbnail?: string;
}

function protectAlarm(body: Record<string, unknown> | null): ProtectAlarm | undefined {
  const alarm = body?.alarm;
  if (typeof alarm !== 'object' || alarm === null || Array.isArray(alarm)) return undefined;
  const fields = alarm as Record<string, unknown>;
  const recognised: string[] = [];
  const seen: AlertSeenKind[] = [];
  for (const trigger of Array.isArray(fields.triggers) ? fields.triggers : []) {
    if (typeof trigger !== 'object' || trigger === null) continue;
    const { key, value } = trigger as Record<string, unknown>;
    if (typeof value === 'string') {
      const words = value.trim();
      if (words && words.length <= MAX_RECOGNISED_CHARS && !recognised.includes(words)) recognised.push(words);
    }
    const kind = ALERT_SEEN_KINDS.find((known) => known === key);
    if (kind && !seen.includes(kind)) seen.push(kind);
  }
  return {
    name: typeof fields.name === 'string' && fields.name.trim() !== '' ? fields.name : undefined,
    recognised,
    seen,
    thumbnail: picture(fields.thumbnail),
  };
}

export function readAlertRequest(
  query: URLSearchParams,
  body: Record<string, unknown> | null,
): AlertRequestResult {
  // The wall draws both as text. Anything else (an object, a list) used to be
  // queued as it came and crash the wall that tried to draw it.
  for (const field of ['title', 'message'] as const) {
    const value = body?.[field];
    if (value !== undefined && value !== null && typeof value !== 'string') {
      return { ok: false, error: `${field} must be text` };
    }
  }
  const words = (field: 'title' | 'message' | 'type' | 'icon'): string | undefined => {
    const fromBody = body?.[field];
    if (typeof fromBody === 'string' && fromBody !== '') return fromBody;
    return query.get(field) || undefined;
  };

  const alarm = protectAlarm(body);
  const given = words('message') ?? '';
  const title = words('title') ?? (given ? '' : alarm?.name ?? '');
  if (!title && !given) return { ok: false, error: 'title or message required' };
  // A name or a number plate says more than "Person", so it is the line
  // under the title; otherwise the wall names what was seen.
  const message = given || (alarm?.recognised.join(', ') ?? '');
  const seen = !message && alarm && alarm.seen.length > 0 ? alarm.seen : undefined;

  const type = words('type');
  return {
    ok: true,
    alert: {
      type: ALERT_TYPES.find((known) => known === type) ?? 'info',
      title: title.slice(0, MAX_ALERT_TITLE_CHARS),
      message: message.slice(0, MAX_ALERT_MESSAGE_CHARS),
      // The wall takes each of these only in its own kind, and drops any other.
      duration: typeof body?.duration === 'number' ? body.duration : durationFromAddress(query.get('duration')),
      icon: words('icon')?.slice(0, MAX_ALERT_ICON_CHARS),
      dismissible:
        typeof body?.dismissible === 'boolean' ? body.dismissible : switchFromAddress(query.get('dismissible')),
      // Wake a sleeping display for a non-urgent alert (urgent always wakes).
      wake: typeof body?.wake === 'boolean' ? body.wake : switchFromAddress(query.get('wake')),
      image: picture(body?.image) ?? alarm?.thumbnail,
      seen,
    },
  };
}
