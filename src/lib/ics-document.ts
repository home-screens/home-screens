/**
 * Reading and writing iCalendar text (RFC 5545): escaping, line folding,
 * content lines, and a document as a tree of components whose properties
 * stay as the lines they were, so a change keeps everything it does not
 * touch. Nothing here knows about any one calendar service.
 */

// ── ICS text (RFC 5545) ───────────────────────────────────────────────

const CRLF = '\r\n';
const encoder = new TextEncoder();

/** RFC 5545 TEXT escaping (3.3.11): backslash, semicolon, comma and line breaks. */
export function escapeIcsText(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r\n|\r|\n/g, '\\n');
}

/** The other way: an escaped TEXT value as the person typed it. */
export function unescapeIcsText(value: string): string {
  return value.replace(/\\([\\;,nN])/g, (_, c: string) => (c === 'n' || c === 'N' ? '\n' : c));
}

/** Undo line folding (RFC 5545 3.1) and split into content lines. */
export function unfoldIcsLines(text: string): string[] {
  return text.replace(/\r?\n[ \t]/g, '').split(/\r?\n/).filter((line) => line.length > 0);
}

/**
 * Fold one content line at 75 octets (RFC 5545 3.1). A continuation starts
 * with a space, which counts toward its 75, and a character is never split
 * across two lines, so an emoji or an accented letter stays whole.
 */
export function foldIcsLine(line: string): string {
  if (encoder.encode(line).length <= 75) return line;
  const parts: string[] = [];
  let current = '';
  let bytes = 0;
  let limit = 75;
  for (const char of line) {
    const size = encoder.encode(char).length;
    if (bytes + size > limit) {
      parts.push(current);
      current = '';
      bytes = 0;
      limit = 74;
    }
    current += char;
    bytes += size;
  }
  parts.push(current);
  return parts.join(`${CRLF} `);
}

export interface IcsContentLine {
  /** Upper-cased. */
  name: string;
  /** Each `KEY=VALUE` as written. */
  params: string[];
  value: string;
}

/** Split a content line at its first colon outside a quoted parameter value. */
export function parseContentLine(line: string): IcsContentLine {
  let inQuotes = false;
  let colon = -1;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') inQuotes = !inQuotes;
    else if (c === ':' && !inQuotes) {
      colon = i;
      break;
    }
  }
  const head = colon < 0 ? line : line.slice(0, colon);
  const value = colon < 0 ? '' : line.slice(colon + 1);
  const pieces: string[] = [];
  let piece = '';
  inQuotes = false;
  for (const c of head) {
    if (c === '"') inQuotes = !inQuotes;
    if (c === ';' && !inQuotes) {
      pieces.push(piece);
      piece = '';
    } else {
      piece += c;
    }
  }
  pieces.push(piece);
  return { name: pieces[0].toUpperCase(), params: pieces.slice(1), value };
}

export function paramOf(line: IcsContentLine, key: string): string | undefined {
  const found = line.params.find((p) => p.slice(0, key.length + 1).toUpperCase() === `${key}=`);
  return found === undefined ? undefined : found.slice(key.length + 1).replace(/^"(.*)"$/, '$1');
}

/** One component of an ICS document: its properties as unfolded lines, in order, then its children. */
export interface IcsComponent {
  name: string;
  props: string[];
  children: IcsComponent[];
}

/** Read an ICS document into its VCALENDAR. Throws when it is not one. */
export function parseIcsDocument(text: string): IcsComponent {
  const stack: IcsComponent[] = [];
  let root: IcsComponent | null = null;
  for (const line of unfoldIcsLines(text)) {
    const begin = /^BEGIN:(.+)$/i.exec(line);
    if (begin) {
      const component: IcsComponent = { name: begin[1].trim().toUpperCase(), props: [], children: [] };
      if (stack.length) stack[stack.length - 1].children.push(component);
      else if (!root) root = component;
      else break;
      stack.push(component);
      continue;
    }
    if (/^END:/i.test(line)) {
      stack.pop();
      if (!stack.length && root) break;
      continue;
    }
    if (stack.length) stack[stack.length - 1].props.push(line);
  }
  if (!root || root.name !== 'VCALENDAR') throw new Error('Not an iCalendar document');
  return root;
}

function writeComponent(component: IcsComponent, out: string[]): void {
  out.push(`BEGIN:${component.name}`);
  for (const prop of component.props) out.push(foldIcsLine(prop));
  for (const child of component.children) writeComponent(child, out);
  out.push(`END:${component.name}`);
}

/** Write a component back as ICS text: folded lines, CRLF line ends. */
export function serializeIcsDocument(component: IcsComponent): string {
  const out: string[] = [];
  writeComponent(component, out);
  return `${out.join(CRLF)}${CRLF}`;
}

export function propName(line: string): string {
  return (/^[^;:]+/.exec(line)?.[0] ?? '').toUpperCase();
}

export function getProp(component: IcsComponent, name: string): string | undefined {
  return component.props.find((p) => propName(p) === name);
}

/** Replace every `name` line with `line` where the first one stood (or at the end), or drop them all for null. */
export function setProp(component: IcsComponent, name: string, line: string | null): void {
  const at = component.props.findIndex((p) => propName(p) === name);
  const kept = component.props.filter((p) => propName(p) !== name);
  if (line !== null) kept.splice(at < 0 ? kept.length : at, 0, line);
  component.props = kept;
}

export function textOf(component: IcsComponent, name: string): string | undefined {
  const line = getProp(component, name);
  return line === undefined ? undefined : unescapeIcsText(parseContentLine(line).value);
}

export function uidOf(component: IcsComponent): string {
  const line = getProp(component, 'UID');
  return line === undefined ? '' : parseContentLine(line).value.trim();
}

// ── Date and time values ──────────────────────────────────────────────

export function icsDate(iso: string): string {
  return iso.replace(/-/g, '');
}

/** `YYYY-MM-DDTHH:MM:SS` as `YYYYMMDDTHHMMSS`. */
export function icsLocal(local: string): string {
  return local.slice(0, 19).replace(/[-:]/g, '');
}

export function icsUtc(ms: number): string {
  return `${new Date(ms).toISOString().slice(0, 19).replace(/[-:]/g, '')}Z`;
}

export function isoFromIcsDate(value: string): string {
  return `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`;
}

export function localFromIcs(value: string): string {
  return `${isoFromIcsDate(value)}T${value.slice(9, 11)}:${value.slice(11, 13)}:${value.slice(13, 15)}`;
}
