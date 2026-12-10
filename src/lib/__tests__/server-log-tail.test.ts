import { describe, it, expect, beforeEach } from 'vitest';
import { serverLogTail, __keepForTests, __resetServerLogTailForTests } from '../server-log-tail';

describe('server log tail', () => {
  beforeEach(() => { __resetServerLogTailForTests(); });

  it('keeps nothing until it is started', () => {
    expect(serverLogTail()).toBeNull();
  });

  it('joins a line printed in pieces and stamps each line', () => {
    __keepForTests('Saved the ');
    __keepForTests(Buffer.from('config\nnext'));
    __keepForTests(' line\n');
    const kept = serverLogTail()!.split('\n');
    expect(kept).toHaveLength(2);
    expect(kept[0]).toMatch(/^\d{4}-\d\d-\d\dT[\d:.]+Z Saved the config$/);
    expect(kept[1]).toMatch(/ next line$/);
  });

  it('keeps only the newest 500 lines', () => {
    for (let i = 0; i < 620; i++) __keepForTests(`line ${i}\n`);
    const kept = serverLogTail()!.split('\n');
    expect(kept).toHaveLength(500);
    expect(kept[0]).toMatch(/ line 120$/);
    expect(kept[499]).toMatch(/ line 619$/);
  });

  it('cuts a runaway line short', () => {
    __keepForTests(`${'x'.repeat(10_000)}\n`);
    expect(serverLogTail()!.length).toBeLessThan(2100);
  });
});
