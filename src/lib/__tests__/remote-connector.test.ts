import { describe, expect, it } from 'vitest';
import { readConnector } from '../remote-connector';
import { RELAY_AUTHORITY } from './helpers/remote-access-rig';

const RELAY = { kind: 'frp', join: 'join.us-1.relay.example', host: 'smith.example', hub: 'hub-12345', pass: `v1.${'a'.repeat(20)}.${'b'.repeat(20)}`, relayAuthority: RELAY_AUTHORITY, passUntil: 5 };
const TUNNEL = { kind: 'cloudflared', token: 'a'.repeat(40) };

describe('what the service hands a hub to connect with', () => {
  it('is read, and anything more in it is left out', () => {
    expect(readConnector({ ...RELAY, extra: 1 })).toEqual(RELAY);
    expect(readConnector({ ...TUNNEL, extra: 1 })).toEqual(TUNNEL);
    expect(readConnector({ kind: 'carrierPigeon' })).toBe('newer');
  });

  it.each<[string, unknown]>([
    ['nothing', null],
    ['words', 'frp'],
    ['no kind', {}],
    ['a number address for the relays', { ...RELAY, join: '203.0.113.1' }],
    ['a list of relays that is no name', { ...RELAY, join: 'relays' }],
    ['an address with more in it', { ...RELAY, host: 'smith.example"\nserverAddr' }],
    ['an id with more in it', { ...RELAY, hub: '../hub-12345' }],
    ['a pass of another shape', { ...RELAY, pass: 'v2.a.b' }],
    ['nothing to know the relays by', { ...RELAY, relayAuthority: undefined }],
    ['something else to know them by', { ...RELAY, relayAuthority: '/etc/passwd' }],
    ['no end to the pass', { ...RELAY, passUntil: 'never' }],
    ['a secret that is not one', { ...TUNNEL, token: 'two words here, and more' }],
  ])('is not believed with %s', (_what, value) => {
    expect(readConnector(value)).toBeNull();
  });
});
