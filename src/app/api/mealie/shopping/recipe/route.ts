import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { withDisplayAuth, parseJsonBody } from '@/lib/api-utils';
import { hasEditorSession } from '@/lib/auth';
import { readConfig } from '@/lib/config';
import { readMealData } from '@/lib/meal-data';
import { wallMayPlanMeals } from '@/lib/meal-plan-wall';
import { mealieShoppingResponse, withMealieErrors } from '@/lib/mealie-api';
import { parseMealieMealId } from '@/lib/mealie-map';
import { addMealieRecipesToShopping, readMealieShopping, removeMealieRecipesFromShopping, type MealieRecipeBatches } from '@/lib/mealie-shopping';
import { asObject } from '@/lib/todo-api';

export const dynamic = 'force-dynamic';

/** More recipes than a week plans; past it the body is not a week's meals. */
const MAX_RECIPES = 40;
const MAX_TIMES = 20;

/** `[{ mealId, times? }]` as recipes and batches, or null when any of it is not that. */
function readBatches(raw: unknown): MealieRecipeBatches[] | null {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_RECIPES) return null;
  const out: MealieRecipeBatches[] = [];
  for (const one of raw) {
    const entry = one && typeof one === 'object' ? one as { mealId?: unknown; times?: unknown } : null;
    const recipeId = typeof entry?.mealId === 'string' ? parseMealieMealId(entry.mealId) : null;
    const times = entry?.times === undefined ? 1 : entry.times;
    if (!recipeId || typeof times !== 'number' || !Number.isFinite(times) || times <= 0 || times > MAX_TIMES) return null;
    out.push({ recipeId, times });
  }
  return out;
}

/**
 * POST /api/mealie/shopping/recipe `{ mealId }`: put a Mealie recipe's
 * ingredients on the list the family shops from, the way Mealie's own "Add
 * to list" does. Answers like `GET /api/mealie/shopping` for that list, read
 * fresh.
 *
 * A phone or the editor may also send `{ recipes: [{ mealId, times }] }`, a
 * week's meals at once with how many batches of each, and
 * `{ undo: [{ mealId, times }] }`, which takes those batches back off.
 *
 * Offered on the wall right after a recipe goes on the menu, since Mealie
 * does not build its shopping list from the plan. A wall may do it with the
 * display token only while the plan lives in Mealie and some meal card has
 * "Plan meals on the wall" on, and only ever to the family's own list.
 */
export const POST = withDisplayAuth(withMealieErrors(async (request: NextRequest) => {
  const parsed = await parseJsonBody<unknown>(request, { maxBytes: 8 * 1024 });
  if (parsed instanceof NextResponse) return parsed;
  const body = asObject(parsed);
  if (body instanceof NextResponse) return body;
  const many = body.recipes !== undefined || body.undo !== undefined;
  const batches = readBatches(body.undo ?? body.recipes ?? [{ mealId: body.mealId }]);
  if (!batches) {
    return NextResponse.json({ error: many ? 'recipes must name Mealie recipes, with how many times each' : 'mealId must name a Mealie recipe' }, { status: 400 });
  }

  const meals = await readMealData();
  const signedIn = await hasEditorSession(request);
  // A wall adds the one recipe it just planned; a week at once and Undo are the phone's and the editor's.
  const allowed = meals.settings.planSource === 'mealie'
    && (signedIn || (!many && wallMayPlanMeals(await readConfig())));
  if (!allowed) {
    return NextResponse.json({ error: 'Planning meals from the wall is turned off', code: 'meals.wallPlanOff' }, { status: 403 });
  }
  const family = await readMealieShopping(meals.mealieShoppingList);
  if (family.status === 'failed') return mealieShoppingResponse(family);
  if (!family.list) return NextResponse.json({ error: 'There is no shopping list in Mealie yet', reason: 'gone' }, { status: 404 });

  if (body.undo !== undefined) await removeMealieRecipesFromShopping(family.list.id, batches);
  else await addMealieRecipesToShopping(family.list.id, batches);
  return mealieShoppingResponse(await readMealieShopping(family.list.id, { fresh: true }));
}), 'Failed to add the recipe to the Mealie shopping list');
