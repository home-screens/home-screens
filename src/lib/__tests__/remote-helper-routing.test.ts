import { describe, it, expect } from 'vitest';
import { routingIsSafe } from '../remote-helper-routing';

const DOOR = 3001;
const origin = { connectTimeout: 30, tlsTimeout: 10, noTLSVerify: false };
const rule = (service: string, hostname = '') => ({ hostname, path: null, service, originRequest: origin });
/** What the real helper answers on `/config`, with these rules. */
const answer = (ingress: unknown, more: Record<string, unknown> = { 'warp-routing': {} }) => ({ version: 1, config: { ingress, originRequest: origin, ...more } });
const catchAll = rule('http_status:404');

describe('routingIsSafe', () => {
  it('is safe when every visitor goes to the door on the hub itself or is turned away', () => {
    expect(routingIsSafe(answer([rule('http://127.0.0.1:3001', 'smith.example'), catchAll]), DOOR)).toBe(true);
    expect(routingIsSafe(answer([rule('http://localhost:3001', 'smith.example'), catchAll]), DOOR)).toBe(true);
    expect(routingIsSafe(answer([rule('http_status:503')]), DOOR)).toBe(true);
  });

  it('is safe before the helper has been given any rules, when it sends visitors nowhere', () => {
    expect(routingIsSafe(answer([]), DOOR)).toBe(true);
    expect(routingIsSafe(answer(null), DOOR)).toBe(true);
    expect(routingIsSafe({ version: 0, config: {} }, DOOR)).toBe(true);
  });

  it.each([
    ['the wrong port', 'http://127.0.0.1:3002'],
    ['the hub\'s own port, where everyone is taken for someone at home', 'http://127.0.0.1:3000'],
    ['the router', 'http://192.168.1.1'],
    ['another computer in the house on the door\'s port', 'http://192.168.1.20:3001'],
    ['somewhere else over https', 'https://elsewhere.example'],
    ['the door over https, which it does not speak', 'https://127.0.0.1:3001'],
    ['the door with a path added', 'http://127.0.0.1:3001/editor'],
    ['the door with a sign-in in front', 'http://someone@127.0.0.1:3001'],
    ['a name that only looks like the hub itself', 'http://127.0.0.1.example:3001'],
    ['a file on the hub', 'unix:/run/docker.sock'],
    ['the helper\'s own built-in answers', 'hello_world'],
    ['a remote desktop', 'rdp://127.0.0.1:3389'],
    ['a status with something after it', 'http_status:404 http://127.0.0.1:3000'],
  ])('is not safe when a rule leads to %s', (_where, service) => {
    expect(routingIsSafe(answer([rule(service, 'smith.example'), catchAll]), DOOR)).toBe(false);
  });

  it('is not safe when one extra rule leads elsewhere, wherever it sits', () => {
    const door = rule('http://127.0.0.1:3001', 'smith.example');
    const extra = rule('http://127.0.0.1:3000', 'other.example');
    expect(routingIsSafe(answer([door, extra, catchAll]), DOOR)).toBe(false);
    expect(routingIsSafe(answer([extra, door, catchAll]), DOOR)).toBe(false);
  });

  it('is not safe when the home network as a whole is opened', () => {
    const rules = [rule('http://127.0.0.1:3001', 'smith.example'), catchAll];
    expect(routingIsSafe(answer(rules, { 'warp-routing': { enabled: true } }), DOOR)).toBe(false);
    expect(routingIsSafe(answer(rules, { 'warp-routing': 'yes' }), DOOR)).toBe(false);
    expect(routingIsSafe(answer(rules, { 'warp-routing': { enabled: 'false' } }), DOOR)).toBe(false);
    expect(routingIsSafe(answer(rules, { 'warp-routing': { enabled: false } }), DOOR)).toBe(true);
    expect(routingIsSafe(answer(rules, {}), DOOR)).toBe(true);
  });

  it.each([
    ['nothing', null],
    ['words', 'ok'],
    ['a list', []],
    ['no config in it', { version: 1 }],
    ['a config that is not one', { version: 1, config: 'none' }],
    ['rules that are not a list', answer({ service: 'http://127.0.0.1:3001' })],
    ['a rule that is not one', answer(['http://127.0.0.1:3001'])],
    ['a rule with no service', answer([{ hostname: 'smith.example' }])],
    ['a rule whose service is not words', answer([{ service: 3001 }])],
  ])('is not safe when the answer is %s', (_what, malformed) => {
    expect(routingIsSafe(malformed, DOOR)).toBe(false);
  });

  it('has nowhere safe to send anybody when no door is open', () => {
    expect(routingIsSafe(answer([rule('http://127.0.0.1:3001'), catchAll]), null)).toBe(false);
    expect(routingIsSafe(answer([catchAll]), null)).toBe(true);
  });
});
