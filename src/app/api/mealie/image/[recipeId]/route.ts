import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { withDisplayAuth } from '@/lib/api-utils';
import type { MealieImageSize } from '@/lib/mealie';
import { isMealieRecipeId } from '@/lib/mealie-map';
import { withMealieErrors } from '@/lib/mealie-api';
import { readMealiePhoto } from '@/lib/mealie-photo';

export const dynamic = 'force-dynamic';

type RouteContext = { params: Promise<{ recipeId: string }> };

const SIZES: Record<string, MealieImageSize> = { tiny: 'tiny-original', min: 'min-original', full: 'original' };

/**
 * GET /api/mealie/image/[recipeId]?size=tiny|min|full&v=<version>: a Mealie
 * recipe photo, by way of the hub. A Mealie problem answers the same way as on
 * every other Mealie route.
 */
export const GET = withDisplayAuth(withMealieErrors(async (request: NextRequest, ctx: RouteContext) => {
  const { recipeId } = await ctx.params;
  if (!isMealieRecipeId(recipeId)) return NextResponse.json({ error: 'Unknown recipe' }, { status: 400 });
  const size = SIZES[request.nextUrl.searchParams.get('size') ?? 'min'];
  if (!size) return NextResponse.json({ error: 'size must be tiny, min or full' }, { status: 400 });
  const version = request.nextUrl.searchParams.get('v') ?? '';
  const photo = await readMealiePhoto(recipeId, size, version);
  if (!photo) return NextResponse.json({ error: 'No photo' }, { status: 404 });
  return new Response(photo as BodyInit, {
    headers: {
      'Content-Type': 'image/webp',
      // A versioned URL names one photo for good; a new photo gets a new `v`.
      'Cache-Control': version ? 'private, max-age=31536000, immutable' : 'private, max-age=3600',
    },
  });
}), 'Failed to load the recipe photo');
