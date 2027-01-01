import { describe, expect, it } from 'vitest';
import type { WifiNetwork } from '../network-types';
import {
  LOST_NETWORK_OFFER_AFTER_MS,
  WALL_WIFI_MAX_NETWORKS,
  WIFI_PASSWORD_MAX,
  WIFI_PASSWORD_MIN,
  offersLostWifi,
  passwordReady,
  signalBars,
  wallNetworks,
} from '../wall-wifi';
import { validateWPAPassword } from '../network-validation';

function network(ssid: string, signal: number, security = 'WPA2'): WifiNetwork {
  return { ssid, bssid: 'AA:BB:CC:DD:EE:FF', signal, frequency: 2412, security, inUse: false, saved: false };
}

describe('signalBars', () => {
  it.each([
    [100, 4], [75, 4],
    [74, 3], [50, 3],
    [49, 2], [25, 2],
    [24, 1], [0, 1],
  ])('shows a signal of %i as %i bars', (signal, bars) => {
    expect(signalBars(signal)).toBe(bars);
  });

  it('never shows no bars, whatever the scan reports', () => {
    expect(signalBars(-5)).toBe(1);
    expect(signalBars(Number.NaN)).toBe(1);
  });
});

describe('wallNetworks', () => {
  it('lists the strongest first, with same-strength names in order', () => {
    const list = wallNetworks([network('Weak', 20), network('Zebra', 60), network('Strong', 90), network('Apple', 60)]);
    expect(list.map((n) => n.ssid)).toEqual(['Strong', 'Apple', 'Zebra', 'Weak']);
    expect(list.map((n) => n.bars)).toEqual([4, 3, 3, 1]);
  });

  it('leaves out a network with no name or only spaces for one', () => {
    const list = wallNetworks([network('', 99), network('   ', 98), network('HomeNet', 40)]);
    expect(list.map((n) => n.ssid)).toEqual(['HomeNet']);
  });

  it('keeps a name exactly as it is, spaces at the ends included, since it is sent back to join', () => {
    expect(wallNetworks([network(' Cafe ', 40)])[0].ssid).toBe(' Cafe ');
  });

  it('lists no more than fit, and the ones kept are the strongest', () => {
    const scan = Array.from({ length: WALL_WIFI_MAX_NETWORKS + 5 }, (_, i) => network(`Net ${i}`, 10 + i));
    const list = wallNetworks(scan);
    expect(list).toHaveLength(WALL_WIFI_MAX_NETWORKS);
    expect(list[0].ssid).toBe(`Net ${WALL_WIFI_MAX_NETWORKS + 4}`);
    expect(list.map((n) => n.ssid)).not.toContain('Net 0');
  });

  it('does not let unnamed networks use up the places', () => {
    const unnamed = Array.from({ length: WALL_WIFI_MAX_NETWORKS }, () => network('', 99));
    expect(wallNetworks([...unnamed, network('HomeNet', 5)]).map((n) => n.ssid)).toEqual(['HomeNet']);
  });

  it('asks for a password by what the scan said of its security, and hands that back for the join', () => {
    const list = wallNetworks([network('Home', 90, 'WPA2 WPA3'), network('Cafe', 80, 'Open'), network('Bare', 70, ''), network('Lower', 60, 'open')]);
    expect(list.map((n) => [n.ssid, n.secured, n.security])).toEqual([
      ['Home', true, 'WPA2 WPA3'],
      ['Cafe', false, 'Open'],
      ['Bare', false, ''],
      ['Lower', false, 'open'],
    ]);
  });

  it('gives the wall only what it shows, never an adapter address or whether the hub knows the network', () => {
    const [shown] = wallNetworks([{ ...network('Home', 90), saved: true, inUse: true }]);
    expect(Object.keys(shown).sort()).toEqual(['bars', 'secured', 'security', 'ssid']);
  });

  it('leaves the scan it was given in the order it came', () => {
    const scan = [network('Weak', 20), network('Strong', 90)];
    wallNetworks(scan);
    expect(scan.map((n) => n.ssid)).toEqual(['Weak', 'Strong']);
  });
});

describe('passwordReady', () => {
  it('needs nothing typed for an open network', () => {
    expect(passwordReady(false, '')).toBe(true);
  });

  it('needs a whole password for any other', () => {
    expect(passwordReady(true, '')).toBe(false);
    expect(passwordReady(true, 'x'.repeat(WIFI_PASSWORD_MIN - 1))).toBe(false);
    expect(passwordReady(true, 'x'.repeat(WIFI_PASSWORD_MIN))).toBe(true);
    expect(passwordReady(true, 'x'.repeat(WIFI_PASSWORD_MAX))).toBe(true);
    expect(passwordReady(true, 'x'.repeat(WIFI_PASSWORD_MAX + 1))).toBe(false);
  });

  it('agrees with what the hub accepts at both ends, so Join is never lit for a password the route refuses', () => {
    for (const length of [WIFI_PASSWORD_MIN - 1, WIFI_PASSWORD_MIN, WIFI_PASSWORD_MAX, WIFI_PASSWORD_MAX + 1]) {
      const password = 'x'.repeat(length);
      expect(passwordReady(true, password), String(length)).toBe(validateWPAPassword(password).valid);
    }
  });

  it('counts spaces as part of the password', () => {
    expect(passwordReady(true, ' pass 12')).toBe(true);
  });
});

describe('offersLostWifi', () => {
  const since = 1_000_000;

  it('is not offered while the hub has a network', () => {
    expect(offersLostWifi(null, since + LOST_NETWORK_OFFER_AFTER_MS * 10)).toBe(false);
  });

  it('waits two minutes, and is offered from exactly then', () => {
    expect(LOST_NETWORK_OFFER_AFTER_MS).toBe(120_000);
    expect(offersLostWifi(since, since)).toBe(false);
    expect(offersLostWifi(since, since + LOST_NETWORK_OFFER_AFTER_MS - 1)).toBe(false);
    expect(offersLostWifi(since, since + LOST_NETWORK_OFFER_AFTER_MS)).toBe(true);
    expect(offersLostWifi(since, since + LOST_NETWORK_OFFER_AFTER_MS + 1)).toBe(true);
  });

  it('is not offered when the clock went backwards', () => {
    expect(offersLostWifi(since, since - 60_000)).toBe(false);
  });
});
