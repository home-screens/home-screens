import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { withAuth, withDisplayAuth, parseJsonBody } from '@/lib/api-utils';
import { readTodoData } from '@/lib/todo-data';
import { createList, type CreateListInput } from '@/lib/todo-actions';
import { todoWrite, asObject } from '@/lib/todo-api';
import { listsOnTheWall } from '@/lib/todo-wall';
import { readConfigCached } from '@/lib/config-cache';
import { readMealData } from '@/lib/meal-data';
import type { TodoList } from '@/types/todos';

export const dynamic = 'force-dynamic';

/**
 * GET /api/todo/lists: every shared to-do list, with any due repeat applied.
 * The wall polls this (display auth) and filters to its own list client-side;
 * the phone remote and the editor read the same shape. `?onWall=1` adds
 * `onWall`, the lists some wall shows (`listsOnTheWall`), so the phone's
 * "On the wall" line follows a layout saved after the page opened. Only the
 * phone asks, so a wall's poll never pays for the extra reads.
 */
export const GET = withDisplayAuth(async (request: NextRequest) => {
  const data = await readTodoData();
  if (request.nextUrl.searchParams.get('onWall') !== '1') return NextResponse.json({ lists: data.lists });
  const [config, meals] = await Promise.all([readConfigCached(), readMealData()]);
  return NextResponse.json({ lists: data.lists, onWall: listsOnTheWall(config, meals.settings) });
}, 'Failed to read to-do lists');

/**
 * POST /api/todo/lists: create a list `{ name, color?, repeat?, repeatDay? }`.
 * Answers `{ lists, created }`, `created` being the new list.
 */
export const POST = withAuth(async (request: NextRequest) => {
  const body = await parseJsonBody<CreateListInput>(request);
  if (body instanceof NextResponse) return body;
  const fields = asObject(body);
  if (fields instanceof NextResponse) return fields;
  let created: TodoList | undefined;
  return todoWrite(
    (data) => {
      const result = createList(data, body);
      created = result.list;
      return result.data;
    },
    () => ({ created }),
  );
}, 'Failed to create the list');
