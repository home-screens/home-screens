import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { parseJsonBody, withAuth, SMALL_BODY_BYTES } from '@/lib/api-utils';
import { updateMealData } from '@/lib/meal-data';
import { oneLineText, textLength } from '@/lib/text-length';
import { forgetTypedMeal, MAX_TYPED_MEALS, rememberTypedMeal, TYPED_MEAL_MAX_LENGTH } from '@/lib/typed-meals';

export const dynamic = 'force-dynamic';

/**
 * POST /api/meals/typed `{ text, keep, at? }`: take a meal off the ones the
 * hub remembers from being typed (`keep: false`), or put it back (`keep:
 * true`, at its old place with `at`, else in front). Meals already planned
 * are left alone.
 *
 * Signed-in people only: a wall offers the remembered meals and adds to them
 * by planning one, but tidying the list is the phone's job. Answers
 * `{ typedMeals }`, the list as it is now, null when nothing is left on it.
 */
export const POST = withAuth(async (req: NextRequest) => {
  const body = await parseJsonBody<{ text?: unknown; keep?: unknown; at?: unknown }>(req, { maxBytes: SMALL_BODY_BYTES });
  if (body instanceof NextResponse) return body;
  const { keep, at } = body;
  const text = typeof body.text === 'string' ? oneLineText(body.text) : '';
  if (!text || textLength(text) > TYPED_MEAL_MAX_LENGTH) {
    return NextResponse.json({ error: `text must be a meal of up to ${TYPED_MEAL_MAX_LENGTH} characters` }, { status: 400 });
  }
  if (typeof keep !== 'boolean') return NextResponse.json({ error: 'keep must be true or false' }, { status: 400 });
  if (at !== undefined && (typeof at !== 'number' || !Number.isInteger(at) || at < 0 || at >= MAX_TYPED_MEALS)) {
    return NextResponse.json({ error: 'at must be a place on the list' }, { status: 400 });
  }
  const data = await updateMealData((current) => {
    const typedMeals = keep ? rememberTypedMeal(current.typedMeals, text, at) : forgetTypedMeal(current.typedMeals, text);
    const next = { ...current };
    if (typedMeals) next.typedMeals = typedMeals;
    else delete next.typedMeals;
    return next;
  });
  return NextResponse.json({ typedMeals: data.typedMeals ?? null });
}, 'Failed to save the meal');
