/**
 * `GET /api/todo/lists`: the lists for every reader, and, when the phone asks
 * with `?onWall=1`, which of them some wall shows, read from the layout as it
 * is saved now, so "On the wall" follows a layout saved after the page opened.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/api-utils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-utils')>()),
  withDisplayAuth: (handler: unknown) => handler,
}));

let modules: Array<{ type: string; enabled?: boolean; config: Record<string, unknown> }> = [];
vi.mock('@/lib/config-cache', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/config-cache')>()),
  readConfigCached: vi.fn(async () => ({ screens: [{ id: 's1', modules }], settings: {} })),
}));
vi.mock('@/lib/meal-data', () => ({ readMealData: vi.fn(async () => ({ settings: {} })) }));
vi.mock('@/lib/todo-data', () => ({
  readTodoData: vi.fn(async () => ({ lists: [{ id: 'jobs', name: 'Jobs', items: [] }, { id: 'camping', name: 'Camping', items: [] }] })),
}));

import { NextRequest } from 'next/server';
import { GET } from '../route';
import { readConfigCached } from '@/lib/config-cache';

const get = (query = '') =>
  (GET as unknown as (request: NextRequest) => Promise<Response>)(new NextRequest(`http://localhost/api/todo/lists${query}`));

beforeEach(() => {
  modules = [];
  vi.mocked(readConfigCached).mockClear();
});

describe('GET /api/todo/lists', () => {
  it('answers the lists alone, without reading the layout, for a wall or the editor', async () => {
    const body = await (await get()).json();
    expect(body).toEqual({ lists: expect.any(Array) });
    expect(readConfigCached).not.toHaveBeenCalled();
  });

  it('says which lists a wall shows when the phone asks, from the layout saved now', async () => {
    expect((await (await get('?onWall=1')).json()).onWall).toEqual({ all: false, ids: [] });

    modules = [{ type: 'todo', config: { view: 'list', listId: 'jobs' } }];
    const body = await (await get('?onWall=1')).json();
    expect(body.lists.map((l: { id: string }) => l.id)).toEqual(['jobs', 'camping']);
    expect(body.onWall).toEqual({ all: false, ids: ['jobs'] });
  });
});
