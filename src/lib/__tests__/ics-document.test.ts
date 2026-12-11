import { describe, expect, it } from 'vitest';
import { escapeIcsText, foldIcsLine, parseContentLine, parseIcsDocument, serializeIcsDocument, unescapeIcsText, unfoldIcsLines } from '../ics-document';
import { appleSeries } from './helpers/icloud-events';

describe('ICS text', () => {
  it('escapes and unescapes TEXT values', () => {
    const typed = 'Lee\\Park; Field 3, North\nGate B';
    expect(escapeIcsText(typed)).toBe('Lee\\\\Park\\; Field 3\\, North\\nGate B');
    expect(unescapeIcsText(escapeIcsText(typed))).toBe(typed);
  });

  it('folds at 75 octets without splitting a character, and unfolds back', () => {
    const line = `SUMMARY:${'Grandma 👵🏽 visiting für Weihnachten, ünd so weiter '.repeat(4)}`;
    const folded = foldIcsLine(line);
    const physical = folded.split('\r\n');
    expect(physical.length).toBeGreaterThan(2);
    for (const [i, part] of physical.entries()) {
      expect(new TextEncoder().encode(part).length).toBeLessThanOrEqual(75);
      if (i > 0) expect(part.startsWith(' ')).toBe(true);
      // A lone surrogate would mean a character was cut in two.
      expect(/[\uD800-\uDBFF]$/.test(part)).toBe(false);
    }
    expect(unfoldIcsLines(folded)).toEqual([line]);
  });

  it('leaves a short line alone', () => {
    expect(foldIcsLine('SUMMARY:Soccer')).toBe('SUMMARY:Soccer');
  });

  it('splits a content line at the first colon outside a quoted parameter', () => {
    expect(parseContentLine('ATTENDEE;CN="Lee: Sam";ROLE=REQ-PARTICIPANT:mailto:sam@example.com')).toEqual({
      name: 'ATTENDEE',
      params: ['CN="Lee: Sam"', 'ROLE=REQ-PARTICIPANT'],
      value: 'mailto:sam@example.com',
    });
  });

  it('parses and writes a document back without losing a line', () => {
    const text = appleSeries();
    const again = serializeIcsDocument(parseIcsDocument(text));
    expect(unfoldIcsLines(again)).toEqual(unfoldIcsLines(text));
  });
});
