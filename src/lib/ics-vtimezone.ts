import { DAY_MS } from '@/lib/iso-date';
import { getProp, parseContentLine, type IcsComponent } from '@/lib/ics-document';

/**
 * Wall-clock readings in a time zone, and a VTIMEZONE for one, both worked
 * out from the runtime's own time zone data.
 */

// ── Wall clocks ───────────────────────────────────────────────────────

const wallFormatters = new Map<string, Intl.DateTimeFormat>();

/** An instant's wall-clock reading in `zone`, to the second, as plain numbers (no Date in the machine's zone, so no gap to fall into). */
function wallFields(ms: number, zone: string): [number, number, number, number, number, number] {
  let formatter = wallFormatters.get(zone);
  if (!formatter) {
    // 'en-US' for ASCII digits: these parts are parsed, never shown.
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    wallFormatters.set(zone, formatter);
  }
  const parts = formatter.formatToParts(new Date(ms));
  const get = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return [get('year'), get('month'), get('day'), get('hour') % 24, get('minute'), get('second')];
}

export function wallTime(ms: number, zone: string): string {
  const [y, mo, d, h, mi, s] = wallFields(ms, zone);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${y}-${p(mo)}-${p(d)}T${p(h)}:${p(mi)}:${p(s)}`;
}

/** Minutes east of UTC that `zone` is at the instant `ms`. */
function offsetMinutes(zone: string, ms: number): number {
  const whole = Math.floor(ms / 1000) * 1000;
  const [y, mo, d, h, mi, s] = wallFields(whole, zone);
  return Math.round((Date.UTC(y, mo - 1, d, h, mi, s) - whole) / 60_000);
}

// ── VTIMEZONE from the runtime's own time zone data ───────────────────

const WEEKDAY_CODES = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

interface Transition {
  /** The instant the clocks change. */
  at: number;
  from: number;
  to: number;
}

interface Onset {
  /** The local time just before the change, `YYYYMMDDTHHMMSS`, the way a VTIMEZONE DTSTART is written. */
  local: string;
  year: number;
  month: number;
  day: number;
  weekday: number;
  time: string;
}

/** Every change of `zone`'s UTC offset during `year`, found by probing each day and narrowing to the minute. */
function transitionsIn(zone: string, year: number): Transition[] {
  const found: Transition[] = [];
  const end = Date.UTC(year + 1, 0, 1);
  let t = Date.UTC(year, 0, 1);
  let offset = offsetMinutes(zone, t);
  while (t < end) {
    const next = Math.min(t + DAY_MS, end);
    const nextOffset = offsetMinutes(zone, next);
    if (nextOffset !== offset) {
      let lo = t;
      let hi = next;
      while (hi - lo > 60_000) {
        const mid = lo + Math.floor((hi - lo) / 120_000) * 60_000;
        if (offsetMinutes(zone, mid) === offset) lo = mid;
        else hi = mid;
      }
      found.push({ at: hi, from: offset, to: nextOffset });
    }
    t = next;
    offset = nextOffset;
  }
  return found;
}

function onsetOf(transition: Transition): Onset {
  const local = new Date(transition.at + transition.from * 60_000);
  const p = (n: number) => String(n).padStart(2, '0');
  const time = `${p(local.getUTCHours())}${p(local.getUTCMinutes())}${p(local.getUTCSeconds())}`;
  return {
    local: `${local.getUTCFullYear()}${p(local.getUTCMonth() + 1)}${p(local.getUTCDate())}T${time}`,
    year: local.getUTCFullYear(),
    month: local.getUTCMonth() + 1,
    day: local.getUTCDate(),
    weekday: local.getUTCDay(),
    time,
  };
}

function utcOffsetText(minutes: number): string {
  const abs = Math.abs(minutes);
  return `${minutes < 0 ? '-' : '+'}${String(Math.floor(abs / 60)).padStart(2, '0')}${String(abs % 60).padStart(2, '0')}`;
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** The yearly BYDAY a set of changes, one a year, all follow ("2SU", "-1SU"), or null when they follow none. */
function yearlyByDay(onsets: Onset[]): string | null {
  const first = onsets[0];
  if (onsets.some((o) => o.month !== first.month || o.weekday !== first.weekday || o.time !== first.time)) return null;
  const code = WEEKDAY_CODES[first.weekday];
  // "Last" first: a last-Sunday rule can land on the 4th Sunday several years running.
  if (onsets.every((o) => o.day + 7 > daysInMonth(o.year, o.month))) return `-1${code}`;
  const nth = Math.ceil(first.day / 7);
  return onsets.every((o) => Math.ceil(o.day / 7) === nth) ? `${nth}${code}` : null;
}

function observance(kind: 'STANDARD' | 'DAYLIGHT', from: number, to: number, start: string, rrule?: string): IcsComponent {
  return {
    name: kind,
    props: [`DTSTART:${start}`, `TZOFFSETFROM:${utcOffsetText(from)}`, `TZOFFSETTO:${utcOffsetText(to)}`, ...(rrule ? [rrule] : [])],
    children: [],
  };
}

/**
 * The years a zone's changes are read for: from the year before the event
 * (where a yearly rule's DTSTART sits, so the event's whole year is covered)
 * to past the longest repeat. A yearly rule has to hold for every one of
 * them: "the Friday before the last Sunday" reads as the 4th Friday for
 * years at a time, until a year whose last Sunday is the 31st.
 */
const YEARS_BEFORE = 1;
const YEARS_AFTER = 11;

function buildVTimezone(zone: string, year: number): IcsComponent {
  const years: number[] = [];
  for (let y = year - YEARS_BEFORE; y <= year + YEARS_AFTER; y++) years.push(y);
  const perYear = years.map((y) => transitionsIn(zone, y));
  const children: IcsComponent[] = [];

  if (perYear.every((list) => list.length === 0)) {
    const offset = offsetMinutes(zone, Date.UTC(year, 0, 1));
    children.push(observance('STANDARD', offset, offset, '19700101T000000'));
  } else {
    const yearly = perYear.every((list) => list.length === 2 && list.filter((t) => t.to > t.from).length === 1)
      ? (['DAYLIGHT', 'STANDARD'] as const).map((kind) => {
          const changes = perYear.map((list) => list.find((t) => (kind === 'DAYLIGHT' ? t.to > t.from : t.to < t.from))!);
          const same = changes.every((t) => t.from === changes[0].from && t.to === changes[0].to);
          const onsets = changes.map(onsetOf);
          const byDay = same ? yearlyByDay(onsets) : null;
          return byDay
            ? observance(kind, changes[0].from, changes[0].to, onsets[0].local, `RRULE:FREQ=YEARLY;BYMONTH=${onsets[0].month};BYDAY=${byDay}`)
            : null;
        })
      : [null];
    if (yearly.every((o): o is IcsComponent => o !== null)) {
      children.push(...yearly);
    } else {
      // No rule a calendar app can repeat (several changes a year, or the
      // rules change): every change is listed on its own.
      for (const list of perYear) {
        for (const t of list) {
          children.push(observance(t.to > t.from ? 'DAYLIGHT' : 'STANDARD', t.from, t.to, onsetOf(t).local));
        }
      }
    }
  }
  return { name: 'VTIMEZONE', props: [`TZID:${zone}`], children };
}

const vtimezoneCache = new Map<string, IcsComponent>();

/**
 * A VTIMEZONE for `zone` around `year`, built from the runtime's own time
 * zone data (no extra dependency). The zone's UTC offset is probed to find
 * its yearly changes, which become STANDARD and DAYLIGHT parts with yearly
 * rules (the nth or last weekday of a month); a zone without daylight saving
 * gets one STANDARD. Repeats then keep their wall time across a change in
 * every calendar app, not only those that know the IANA name.
 */
export function vtimezoneFor(zone: string, year: number): IcsComponent {
  const key = `${zone}|${year}`;
  let built = vtimezoneCache.get(key);
  if (!built) {
    built = buildVTimezone(zone, year);
    vtimezoneCache.set(key, built);
  }
  return structuredClone(built);
}

/** Add a VTIMEZONE for `zone` unless the document already has one with that TZID. */
export function ensureVTimezone(calendar: IcsComponent, zone: string, year: number): void {
  const has = calendar.children.some((c) => {
    const tzid = getProp(c, 'TZID');
    return c.name === 'VTIMEZONE' && tzid !== undefined && parseContentLine(tzid).value.trim() === zone;
  });
  if (has) return;
  const firstEvent = calendar.children.findIndex((c) => c.name !== 'VTIMEZONE');
  calendar.children.splice(firstEvent < 0 ? calendar.children.length : firstEvent, 0, vtimezoneFor(zone, year));
}
