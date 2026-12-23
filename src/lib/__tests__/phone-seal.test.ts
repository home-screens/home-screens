import { describe, expect, it } from 'vitest';
// A copy of docs/seal-vectors.json in home-screens-app, which the app is held to as well.
import shared from './fixtures/seal-vectors.json';
import { openSealed } from './helpers/open-sealed';
import { messageText, sealForPhone, type PhoneMessage } from '../phone-seal';

const message = (change: Partial<PhoneMessage>): PhoneMessage => ({ v: 1, id: 'n1', kind: 'note', title: 'New note', body: '', tab: 'notes', sentAt: 1_800_000_000_000, ...change });

describe('locking a message', () => {
  for (const vector of shared.vectors) {
    if (vector.opens) {
      it(`makes the shared message: ${vector.name}`, () => {
        const phone = { id: vector.phoneId, sealKey: vector.sealKey };
        expect(sealForPhone(phone, vector.plain!, Buffer.from(vector.nonce!, 'base64'))).toBe(vector.sealed);
        expect(openSealed(vector.sealKey, vector.phoneId, vector.sealed)).toBe(vector.plain);
      });
    } else {
      it(`does not open: ${vector.name}`, () => {
        expect(() => openSealed(vector.sealKey, vector.phoneId, vector.sealed)).toThrow();
      });
    }
  }

  it('never uses a nonce twice', () => {
    const phone = { id: 'p1', sealKey: shared.vectors[0].sealKey };
    expect(new Set(Array.from({ length: 50 }, () => sealForPhone(phone, 'same').slice(0, 16))).size).toBe(50);
  });
});

describe('the size of a message', () => {
  const bytes = (text: string) => Buffer.byteLength(text);

  it('leaves one that fits as it is', () => {
    expect(JSON.parse(messageText(message({ body: 'Milk "and"\neggs' })))).toEqual(message({ body: 'Milk "and"\neggs' }));
  });

  it.each([['plain', 'word '.repeat(600)], ['two bytes each', 'ą'.repeat(1500)], ['written out longer in JSON', '"\n'.repeat(900)], ['one emoji of many parts', '👨‍👩‍👧‍👦'.repeat(200)]])('shortens a body that is too long: %s', (_, body) => {
    const text = messageText(message({ body }));
    expect(bytes(text)).toBeLessThanOrEqual(2000);
    expect(bytes(text)).toBeGreaterThan(1960);
    const cut = JSON.parse(text).body as string;
    expect(cut.endsWith('…')).toBe(true);
    // Whole letters only: no half an emoji at the end.
    expect(`${body} `.startsWith(cut.slice(0, -1))).toBe(true);
    expect(cut.at(-2)).not.toBe('\u200d');
    // The size the service takes.
    expect(sealForPhone({ id: 'p1', sealKey: shared.vectors[0].sealKey }, text).length).toBeLessThanOrEqual(2704);
  });

  it('shortens the title only when it leaves no room at all', () => {
    const text = messageText(message({ title: 'x'.repeat(3000), body: 'Hello' }));
    expect(bytes(text)).toBeLessThanOrEqual(2000);
    expect(JSON.parse(text).title).toMatch(/^x+…$/);
  });
});
