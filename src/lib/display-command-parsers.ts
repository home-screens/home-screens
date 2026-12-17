/**
 * What the wall makes of a command it drained from the hub.
 *
 * The hub types what it queues (`DisplayCommandPayloads`), but a wall can be
 * running another build than its hub: a page left open across an update, or a
 * TV that has not reloaded yet. So every command is read again here as if it
 * came from a stranger, and one that does not hold up is dropped rather than
 * handed to the screen. Pure, so each rule can be tested without mounting the
 * wall.
 */

import type { DisplayCommandType } from './display-commands';
import type { DisplayAlert } from '@/stores/alert-store';
import type { ShownPhoto } from '@/stores/photo-show-store';
import type { AlertType, SavedMeal } from '@/types/config';
import { ALERT_SEEN_KINDS, type AlertSeenKind } from './alert-request';

/** A command that is only its name. */
type Nothing = Record<string, never>;

/** What each command hands its handler once it has been checked. */
export interface ParsedCommandPayloads {
  wake: Nothing;
  sleep: Nothing;
  'next-screen': Nothing;
  'prev-screen': Nothing;
  'goto-screen': { screen: string };
  'sleep-override': { minutes: number };
  brightness: { value: number };
  reload: Nothing;
  alert: Omit<DisplayAlert, 'id'>;
  'clear-alerts': Nothing;
  'dump-console-log': Nothing;
  'module-command': { module: string; action: string; value: string | number | undefined };
  'show-photo': ShownPhoto;
  'show-recipe': { meal: SavedMeal };
  /** No id closes whatever recipe a phone put up. */
  'hide-recipe': { mealId: string | undefined };
}

export type ParsedCommand = {
  [T in DisplayCommandType]: { type: T; payload: ParsedCommandPayloads[T] };
}[DisplayCommandType];

type CommandParser<T extends DisplayCommandType> = (payload: unknown, now: number) => ParsedCommandPayloads[T] | null;

/**
 * How far the wall's clock may run ahead of the hub's before a command that
 * is still on time by the hub's clock is taken for a late one.
 */
const CLOCK_SLACK_MS = 60_000;

function fields(payload: unknown): Record<string, unknown> | null {
  return payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : null;
}

/**
 * Whether a command's moment is still here. A photo or a recipe sent while
 * the wall was off waits in the queue, and is not shown once its `expiresAt`
 * has passed. One with no expiry is always current.
 */
export function isStillCurrent(payload: unknown, now: number): boolean {
  const expiresAt = fields(payload)?.expiresAt;
  return typeof expiresAt !== 'number' || expiresAt + CLOCK_SLACK_MS > now;
}

const ALERT_TYPES: readonly AlertType[] = ['info', 'warning', 'urgent'];

function alertType(raw: unknown): AlertType {
  return ALERT_TYPES.indexOf(raw as AlertType) === -1 ? 'info' : (raw as AlertType);
}

/** The kinds a camera alert names that this wall has a word for. */
function seenKinds(raw: unknown): AlertSeenKind[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const kinds = ALERT_SEEN_KINDS.filter((kind) => raw.indexOf(kind) !== -1);
  return kinds.length > 0 ? kinds : undefined;
}

/**
 * The meal of a `show-recipe` command, or null for one that is not a meal.
 * The hub built it from the family's own meals, so this only checks the shape
 * the card draws from: an id, a name, and lists that are lists.
 */
function shownRecipeMeal(raw: unknown): SavedMeal | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const meal = raw as Record<string, unknown>;
  if (typeof meal.id !== 'string' || !meal.id || typeof meal.name !== 'string' || !meal.name.trim()) return null;
  for (const list of ['ingredients', 'tags'] as const) {
    if (meal[list] !== undefined && !Array.isArray(meal[list])) return null;
  }
  return meal as unknown as SavedMeal;
}

const nothing = (): Nothing => ({});

export const COMMAND_PARSERS: { [T in DisplayCommandType]: CommandParser<T> } = {
  wake: nothing,
  sleep: nothing,
  'next-screen': nothing,
  'prev-screen': nothing,
  reload: nothing,
  'clear-alerts': nothing,
  'dump-console-log': nothing,

  'goto-screen': (payload) => {
    const screen = fields(payload)?.screen;
    return typeof screen === 'string' ? { screen } : null;
  },

  'sleep-override': (payload) => {
    const minutes = fields(payload)?.minutes;
    return typeof minutes === 'number' && minutes > 0 ? { minutes } : null;
  },

  brightness: (payload) => {
    const value = fields(payload)?.value;
    return typeof value === 'number' ? { value } : null;
  },

  alert: (payload) => {
    const p = fields(payload);
    // Only text is drawn: whatever else a hub queued is left out rather than
    // handed to the overlay.
    const title = typeof p?.title === 'string' ? p.title : '';
    const message = typeof p?.message === 'string' ? p.message : '';
    if (!p || (!title && !message)) return null;
    return {
      // The overlay picks its colour and its time on screen by type, so a
      // type it does not know is shown as a plain one.
      type: alertType(p.type),
      title,
      message,
      duration: typeof p.duration === 'number' ? p.duration : undefined,
      icon: typeof p.icon === 'string' ? p.icon : undefined,
      dismissible: typeof p.dismissible === 'boolean' ? p.dismissible : undefined,
      wake: typeof p.wake === 'boolean' ? p.wake : undefined,
      // The hub has already checked the picture is a picture; the wall only
      // makes sure it is one carried in the alert and not an address to fetch.
      image: typeof p.image === 'string' && p.image.startsWith('data:image/') ? p.image : undefined,
      seen: seenKinds(p.seen),
    };
  },

  'module-command': (payload) => {
    const p = fields(payload);
    if (!p || typeof p.module !== 'string' || typeof p.action !== 'string') return null;
    const value = typeof p.value === 'string' || typeof p.value === 'number' ? p.value : undefined;
    return { module: p.module, action: p.action, value };
  },

  'show-photo': (payload, now) => {
    const p = fields(payload);
    if (!p || !isStillCurrent(p, now)) return null;
    // Only the library's own serve route: the wall draws this address as it is.
    if (typeof p.url !== 'string' || !p.url.startsWith('/api/backgrounds/serve?')) return null;
    if (p.kind !== 'image' && p.kind !== 'video') return null;
    if (typeof p.durationMs !== 'number' || !(p.durationMs > 0)) return null;
    const photo: ShownPhoto = { url: p.url, kind: p.kind, durationMs: p.durationMs };
    if (typeof p.width === 'number' && p.width > 0 && typeof p.height === 'number' && p.height > 0) {
      photo.width = p.width;
      photo.height = p.height;
    }
    return photo;
  },

  'show-recipe': (payload, now) => {
    const meal = isStillCurrent(payload, now) ? shownRecipeMeal(fields(payload)?.meal) : null;
    return meal ? { meal } : null;
  },

  'hide-recipe': (payload) => {
    const mealId = fields(payload)?.mealId;
    return { mealId: typeof mealId === 'string' && mealId ? mealId : undefined };
  },
};

/**
 * One drained command, checked, or null for one this wall cannot act on: a
 * payload that does not hold up, a moment that has passed, or a command a
 * newer hub knows and this build does not.
 */
export function parseCommand(raw: unknown, now: number): ParsedCommand | null {
  const type = fields(raw)?.type;
  if (typeof type !== 'string' || !Object.prototype.hasOwnProperty.call(COMMAND_PARSERS, type)) return null;
  const parse: (payload: unknown, now: number) => ParsedCommand['payload'] | null = COMMAND_PARSERS[type as DisplayCommandType];
  const payload = parse((raw as { payload?: unknown }).payload, now);
  // The table pairs each type with its own payload; the compiler cannot
  // follow that through a lookup by name, hence the cast.
  return payload === null ? null : ({ type, payload } as ParsedCommand);
}
