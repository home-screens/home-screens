import { describe, expect, it } from 'vitest';
import type { BonusItem } from '../chore-bonus';
import type { ChoreCompletion } from '@/types/config';
import { bonusTicketsPaid, completionTickets, lineTickets, stampChoreHistory, ticketsEarned, ticketsPaidOn } from '../chore-tickets';

const DAY = '2026-09-19';
const done = (choreId: string, over: Partial<ChoreCompletion> = {}): ChoreCompletion => ({ choreId, memberId: 'ada', date: DAY, ...over });
const chores = [{ id: 'dishes', points: 5 }, { id: 'car', points: 3 }];

describe('what finished chores paid', () => {
  it('reads the amount on the entry first, then the chore, and nothing for a "not today"', () => {
    expect(completionTickets(done('dishes', { paid: 2 }), chores[0])).toBe(2);
    expect(completionTickets(done('dishes', { paid: 0 }), chores[0])).toBe(0);
    expect(completionTickets(done('dishes'), chores[0])).toBe(5);
    expect(completionTickets(done('dishes', { status: 'skipped' }), chores[0])).toBe(0);
    expect(completionTickets(done('gone'), undefined)).toBeNull();
    expect(completionTickets(done('gone', { paid: 2 }), undefined)).toBe(2);
  });

  it('says what the newest entry of the day paid, and the value of the chore before there is one', () => {
    expect(ticketsPaidOn(chores[1], 'ada', DAY, [done('car', { paid: 1 }), done('car', { paid: 2 })])).toBe(2);
    expect(ticketsPaidOn(chores[1], 'ada', DAY, [done('car', { memberId: 'bram', paid: 1 })])).toBe(3);
  });

  it('adds up one person\'s days, put-back chores done twice and removed chores included', () => {
    const all = [
      done('dishes', { paid: 2 }), done('car', { paid: 1 }), done('car', { paid: 3 }), done('gone', { paid: 4 }),
      done('gone'), done('dishes', { date: '2026-09-18', paid: 50 }), done('dishes', { memberId: 'bram', paid: 50 }),
      done('dishes', { status: 'skipped' }),
    ];
    expect(ticketsEarned(chores, 'ada', [DAY], all)).toBe(10);
  });

  it('hands back the same history when no value changed, and fills in only the chore that did', () => {
    const history = { completions: [done('dishes'), done('gone')], grabs: [] };
    expect(stampChoreHistory(history, { chores }, { chores: [...chores, { id: 'new', points: 9 }] })).toBe(history);
    expect(stampChoreHistory(history, { chores }, { chores: [{ id: 'dishes', points: 6 }, chores[1]] }))
      .toEqual({ completions: [done('dishes', { paid: 5 }), done('gone')], grabs: [] });
  });
});

describe('the value a chore line prints', () => {
  it('is what it paid once everyone is done, and what it is worth now until then', () => {
    expect(lineTickets(10, [3])).toBe(3);
    expect(lineTickets(10, [3, 3])).toBe(3);
    expect(lineTickets(10, [3, undefined])).toBe(10);
    expect(lineTickets(10, [undefined, 3])).toBe(10);
    // Paid differently: no one of them is the line's.
    expect(lineTickets(10, [3, 10])).toBe(10);
    expect(lineTickets(10, [])).toBe(10);
    expect(lineTickets(10, [0])).toBe(0);
  });

  it('finds what a bonus chore paid on the day it was done, and nothing while it is open to someone', () => {
    const chore = { id: 'car', points: 10 } as BonusItem['chore'];
    const all = [done('car', { paid: 3 }), done('car', { memberId: 'bram', date: '2026-09-17', paid: 3 })];
    const first = (grab: BonusItem['grab']) => ({ chore, eligibleIds: ['ada', 'bram'], doneOn: {}, grab });
    expect(bonusTicketsPaid(first({ status: 'done', memberId: 'bram', date: '2026-09-17' } as BonusItem['grab']), all)).toBe(3);
    expect(bonusTicketsPaid(first({ status: 'open' } as BonusItem['grab']), all)).toBeUndefined();
    expect(bonusTicketsPaid({ chore, eligibleIds: ['ada', 'bram'], doneOn: { ada: DAY } }, all)).toBeUndefined();
    expect(bonusTicketsPaid({ chore, eligibleIds: ['ada', 'bram'], doneOn: { ada: DAY, bram: '2026-09-17' } }, all)).toBe(3);
  });
});
