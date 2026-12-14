import { describe, it, expect, vi, beforeEach } from 'vitest';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { NextRequest } from 'next/server';

// Only auth is stubbed; the lists, the family, the config and the backups on
// the hub run for real against the sandbox data/.
vi.mock('@/lib/auth', async (importActual) => ({
  ...(await importActual<typeof import('@/lib/auth')>()),
  requireSession: vi.fn(),
  requireDisplayAuth: vi.fn(),
  isAuthEnabled: vi.fn().mockResolvedValue(false),
}));

import { POST as createListRoute } from '@/app/api/todo/lists/route';
import { POST as addItemRoute } from '@/app/api/todo/lists/[listId]/items/route';
import { DELETE } from '@/app/api/todo/lists/[listId]/route';
import { autoBackupRoot, listAutoBackups } from '@/lib/auto-backup-files';
import { updateTodoData } from '@/lib/todo-data';
import type { TodoList } from '@/types/todos';

function post(url: string, body: unknown): NextRequest {
  return new NextRequest(`http://localhost${url}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

async function newList(name: string, items: string[]): Promise<string> {
  const { created } = await (await createListRoute(post('/api/todo/lists', { name }))).json() as { created: TodoList };
  for (const text of items) {
    await addItemRoute(post(`/api/todo/lists/${created.id}/items`, { text }), { params: Promise.resolve({ listId: created.id }) });
  }
  return created.id;
}

async function deleteList(id: string): Promise<number> {
  const res = await DELETE(new NextRequest(`http://localhost/api/todo/lists/${id}`, { method: 'DELETE' }), { params: Promise.resolve({ listId: id }) });
  return res.status;
}

/** Every list in every backup on the hub, newest first, with their items. */
async function backedUpLists(): Promise<Array<Array<{ name: string; items: string[] }>>> {
  const copies = await listAutoBackups();
  return Promise.all(copies.map(async (copy) => {
    const bundle = JSON.parse(await fs.readFile(path.join(autoBackupRoot(), copy.name), 'utf8')) as { todos?: { lists: TodoList[] } };
    return (bundle.todos?.lists ?? []).map((list) => ({ name: list.name, items: list.items.map((item) => item.text) }));
  }));
}

beforeEach(async () => {
  await fs.rm(autoBackupRoot(), { recursive: true, force: true });
  await updateTodoData(() => ({ lists: [], migratedFromConfig: true }));
});

describe('DELETE /api/todo/lists/[listId]', () => {
  it('keeps a backup that holds a list made just after an earlier removal\'s backup', async () => {
    const old = await newList('Weekend jobs', ['Mow']);
    expect(await deleteList(old)).toBe(200);
    expect(await listAutoBackups()).toHaveLength(1);

    const camping = await newList('Camping trip', ['Tent', 'Sleeping bags', 'Flashlight']);
    expect(await deleteList(camping)).toBe(200);

    const [newest] = await backedUpLists();
    expect(newest).toEqual([{ name: 'Camping trip', items: ['Tent', 'Sleeping bags', 'Flashlight'] }]);
  });

  it('lets lists removed one after another share one backup', async () => {
    const a = await newList('Party supplies', ['Cups']);
    const b = await newList('Groceries', ['Milk']);
    await deleteList(a);
    await deleteList(b);
    const copies = await backedUpLists();
    expect(copies).toHaveLength(1);
    expect(copies[0].map((list) => list.name).sort()).toEqual(['Groceries', 'Party supplies']);
  });

  it('saves nothing for a list that is not there', async () => {
    expect(await deleteList('no-such-list')).toBe(404);
    expect(await listAutoBackups()).toEqual([]);
  });
});
