import { describe, it, expect } from 'vitest';
import { createGuessLine } from '../guess-line';
import { createRateLimiter } from '../api-utils';

const tick = () => new Promise((resolve) => setTimeout(resolve, 1));

describe('createGuessLine', () => {
  it('lets a burst of wrong guesses have only as many checks as the limit allows', async () => {
    const limiter = createRateLimiter(3, 60_000);
    const { inTurn } = createGuessLine(20);
    let hashed = 0;

    const guess = () => inTurn(async () => {
      if (limiter.isLimited('ip')) return 'limited';
      hashed++;
      // The hash takes a while, and the failure counts only after it.
      await tick();
      limiter.recordFailure('ip');
      return 'wrong';
    });

    // All ten arrive before any hash has come back, so none is limited yet.
    const answers = await Promise.all(Array.from({ length: 10 }, guess));

    expect(hashed).toBe(3);
    expect(answers.filter((a) => a === 'wrong')).toHaveLength(3);
    expect(answers.filter((a) => a === 'limited')).toHaveLength(7);
  });

  it('runs one piece of work at a time, in the order asked', async () => {
    const { inTurn } = createGuessLine(20);
    let running = 0;
    let most = 0;
    const order: number[] = [];

    await Promise.all([0, 1, 2, 3].map((n) => inTurn(async () => {
      running++;
      most = Math.max(most, running);
      await tick();
      order.push(n);
      running--;
    })));

    expect(most).toBe(1);
    expect(order).toEqual([0, 1, 2, 3]);
  });

  it('turns a try away unchecked once the line is full, and takes tries again when it drains', async () => {
    const { inTurn } = createGuessLine(2);
    let ran = 0;
    const work = async () => { await tick(); ran++; };

    const first = inTurn(work);
    const second = inTurn(work);
    expect(inTurn(work)).toBeNull();

    await Promise.all([first, second]);
    expect(ran).toBe(2);

    await inTurn(work);
    expect(ran).toBe(3);
  });

  it('keeps going after a try that throws', async () => {
    const { inTurn } = createGuessLine(5);
    const broken = inTurn(async () => { throw new Error('boom'); });
    const after = inTurn(async () => 'fine');

    await expect(broken).rejects.toThrow('boom');
    await expect(after).resolves.toBe('fine');
    // The thrown try gave its place back.
    await expect(inTurn(async () => 'next')).resolves.toBe('next');
  });

  it('gives each line its own count', async () => {
    const a = createGuessLine(1);
    const b = createGuessLine(1);
    const held = a.inTurn(tick);
    expect(a.inTurn(tick)).toBeNull();
    expect(b.inTurn(tick)).not.toBeNull();
    await held;
  });
});
