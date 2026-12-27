import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('@/lib/auth', () => ({ requireSession: vi.fn(), requireDisplayAuth: vi.fn() }));

import { requireSession } from '@/lib/auth';
import { readMealData, updateMealData } from '@/lib/meal-data';
const { POST } = await import('../route');

const send = (body: unknown) => POST(new NextRequest('http://localhost/api/meals/typed', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
}));

beforeEach(async () => {
  vi.clearAllMocks();
  await updateMealData((data) => ({ ...data, plan: [{ date: '2026-11-18', slot: 'dinner', customText: 'Soup' }], typedMeals: { recent: ['Pizza night', 'Soup'] } }));
});

describe('POST /api/meals/typed', () => {
  it('takes a meal off the list, leaves the plan alone, and puts it back where it was', async () => {
    expect(await (await send({ text: 'Soup', keep: false })).json()).toEqual({ typedMeals: { recent: ['Pizza night'], forgotten: ['Soup'] } });
    expect((await readMealData()).plan).toHaveLength(1);
    await send({ text: 'Soup', keep: true, at: 1 });
    expect((await readMealData()).typedMeals).toEqual({ recent: ['Pizza night', 'Soup'] });
    expect(requireSession).toHaveBeenCalled();
  });

  it.each([{ text: '', keep: false }, { text: 'Soup' }, { text: 4, keep: true }, { text: 'Soup', keep: true, at: -1 }])('refuses %j', async (body) => {
    expect((await send(body)).status).toBe(400);
  });
});
