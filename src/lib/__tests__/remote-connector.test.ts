import { describe, expect, it } from 'vitest';
import { readConnector, samePasses, type RelayConnector } from '../remote-connector';
import { RELAY_AUTHORITY } from './helpers/remote-access-rig';

const PASS_OF_ONE = `v1.${'c'.repeat(20)}.${'d'.repeat(20)}`;
const RELAY = { kind: 'frp', join: 'join.us-1.relay.example', host: 'smith.example', hub: 'hub-12345', passes: { '203.0.113.1': PASS_OF_ONE }, relayAuthority: RELAY_AUTHORITY, passUntil: 5 };
const TUNNEL = { kind: 'cloudflared', token: 'a'.repeat(40) };

describe('what the service hands a hub to connect with', () => {
  it('is read, and anything more in it is left out', () => {
    expect(readConnector({ ...RELAY, extra: 1 })).toEqual(RELAY);
    expect(readConnector({ ...TUNNEL, extra: 1 })).toEqual(TUNNEL);
    expect(readConnector({ kind: 'carrierPigeon' })).toBe('newer');
  });

  it('holds no pass for any relay when it was handed over before there was one for each', () => {
    const { passes: _none, ...before } = RELAY;
    expect(readConnector(before)).toEqual({ ...RELAY, passes: {} });
  });

  it('is read without the one pass every relay took, and that one is not kept', () => {
    expect(readConnector({ ...RELAY, pass: PASS_OF_ONE })).toEqual(RELAY);
  });

  it('may name up to four authorities the relays are known by, one after the other', () => {
    for (const many of [2, 4]) expect(readConnector({ ...RELAY, relayAuthority: RELAY_AUTHORITY.repeat(many) })).toMatchObject({ relayAuthority: RELAY_AUTHORITY.repeat(many) });
  });

  it('holds the same passes as another only when every one of them is the same, and lasts as long', () => {
    const one = readConnector(RELAY) as RelayConnector;
    expect(samePasses(one, readConnector(JSON.parse(JSON.stringify(RELAY))) as RelayConnector)).toBe(true);
    expect(samePasses(one, { ...one, passUntil: 6 })).toBe(false);
    expect(samePasses(one, { ...one, passes: { '203.0.113.1': 'v1.another.signed' } })).toBe(false);
    expect(samePasses(one, { ...one, passes: {} })).toBe(false);
  });

  it.each<[string, unknown]>([
    ['nothing', null],
    ['words', 'frp'],
    ['no kind', {}],
    ['a number address for the relays', { ...RELAY, join: '203.0.113.1' }],
    ['a list of relays that is no name', { ...RELAY, join: 'relays' }],
    ['an address with more in it', { ...RELAY, host: 'smith.example"\nserverAddr' }],
    ['an id with more in it', { ...RELAY, hub: '../hub-12345' }],
    ['a pass for one relay of another shape', { ...RELAY, passes: { '203.0.113.1': 'v2.a.b' } }],
    ['a pass for something that is no relay address', { ...RELAY, passes: { 'relay"\nserverAddr': PASS_OF_ONE } }],
    ['passes that are a list', { ...RELAY, passes: [PASS_OF_ONE] }],
    ['more passes than there are relays', { ...RELAY, passes: Object.fromEntries(Array.from({ length: 65 }, (_, n) => [`203.0.113.${n}`, PASS_OF_ONE])) }],
    ['nothing to know the relays by', { ...RELAY, relayAuthority: undefined }],
    ['something else to know them by', { ...RELAY, relayAuthority: '/etc/passwd' }],
    ['five authorities', { ...RELAY, relayAuthority: RELAY_AUTHORITY.repeat(5) }],
    ['something between two authorities', { ...RELAY, relayAuthority: `${RELAY_AUTHORITY}\n${RELAY_AUTHORITY}` }],
    ['half an authority after a whole one', { ...RELAY, relayAuthority: RELAY_AUTHORITY + RELAY_AUTHORITY.slice(0, 60) }],
    ['no end to the pass', { ...RELAY, passUntil: 'never' }],
    ['a secret that is not one', { ...TUNNEL, token: 'two words here, and more' }],
  ])('is not believed with %s', (_what, value) => {
    expect(readConnector(value)).toBeNull();
  });
});
