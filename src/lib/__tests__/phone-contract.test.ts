/**
 * `docs/phone-contract.json` is what the phone app and the remote access
 * service copy and test against. It is written from the code, here, and this
 * fails when the file is stale.
 *
 * After a change that moves it:
 *   UPDATE_PHONE_CONTRACT=1 npx vitest run src/lib/__tests__/phone-contract.test.ts
 */
import { describe, expect, it } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { phoneContract } from '../phone-contract';
import { NEWS_TAB, NEWS_TABS } from '../phone-news';
import { PHONE_REFUSALS } from '../phone-refusals';
import { sealForPhone } from '../phone-seal';
import { REMOTE_PHONE_ROUTES } from '../remote-door-policy';
import { sessionCookieName } from '../session-cookie';
import sealVectors from './fixtures/seal-vectors.json';

const FILE = path.join(__dirname, '..', '..', '..', 'docs', 'phone-contract.json');
const written = () => `${JSON.stringify(phoneContract(sealVectors), null, 2)}\n`;

describe('docs/phone-contract.json', () => {
  it('is what the code says today', () => {
    if (process.env.UPDATE_PHONE_CONTRACT === '1') writeFileSync(FILE, written());
    let onDisk = '';
    try { onDisk = readFileSync(FILE, 'utf8'); } catch { /* not written yet: fails below with how to write it */ }
    expect(onDisk === written(), 'docs/phone-contract.json is stale. Run: UPDATE_PHONE_CONTRACT=1 npx vitest run src/lib/__tests__/phone-contract.test.ts, then copy the file to the app and the service.').toBe(true);
  });

  it('names every code with its status, and every route the phone\'s key opens', () => {
    const contract = phoneContract(sealVectors);
    expect(Object.keys(contract.refusals).sort()).toEqual(Object.keys(PHONE_REFUSALS).sort());
    expect(contract.refusals['phone.unknown']).toBe(401);
    expect(contract.refusals['app.tooOld']).toBe(426);
    expect(contract.routes.withKey).toHaveLength(REMOTE_PHONE_ROUTES.length);
    expect(contract.routes.open).toEqual([
      { method: 'GET', path: '/api/phone/hello' },
      { method: 'POST', path: '/api/phone/hello' },
      { method: 'POST', path: '/api/phone/sign-in' },
    ]);
  });

  it('names the sign-in cookie for each door', () => {
    const { sessionCookie } = phoneContract(sealVectors);
    expect([sessionCookie.home, sessionCookie.remote]).toEqual([sessionCookieName('home'), sessionCookieName('remote')]);
    expect(sessionCookie.remote).toMatch(/^__Host-/);
    expect(sessionCookie.home).not.toMatch(/^__/);
  });

  it('carries the proof examples the apps are held to', () => {
    expect(phoneContract(sealVectors).proof.examples.map(({ proof }) => proof)).toEqual(['w8hgA3iLrllgjhUfXpMn/6Il5DzL8jPlJj+pupXgMpg=', '1u/382qUU5QUZHomypIhUlc0weDY1leFCpy6Qza2gAM=']);
  });

  it('carries seal examples this hub\'s own sealing makes byte for byte', () => {
    const made = (sealVectors.vectors as { phoneId: string; sealKey: string; nonce: string; plain: string; sealed: string; opens: boolean }[])
      .filter(({ opens }) => opens)
      .map(({ phoneId, sealKey, nonce, plain, sealed }) => sealForPhone({ id: phoneId, sealKey }, plain, Buffer.from(nonce, 'base64')) === sealed);
    expect(made.length).toBeGreaterThan(0);
    expect(made.every(Boolean)).toBe(true);
  });
});

describe('the tab a notification opens', () => {
  it('is a short lower-case word for every kind of news, or both apps drop it', () => {
    expect(NEWS_TAB.source).toBe('^[a-z]{1,20}$');
    for (const [kind, tab] of Object.entries(NEWS_TABS)) expect(tab, kind).toMatch(NEWS_TAB);
  });
});
