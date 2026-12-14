import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { withAuth, withDisplayAuth, parseJsonBody } from '@/lib/api-utils';
import { readFamilyData, familyResponse, replaceFamilyMembers } from '@/lib/family-data';
import { saveCopyBeforeRemoval } from '@/lib/auto-backup-run';

export const dynamic = 'force-dynamic';

/** The whole family list in one save: far more room than the largest family the hub allows. */
const FAMILY_BODY_BYTES = 256 * 1024;

export const GET = withDisplayAuth(async () => {
  const data = await readFamilyData();
  return NextResponse.json(familyResponse(data));
}, 'Your family could not be loaded. Try again in a moment.');

export const PUT = withAuth(async (request: NextRequest) => {
  const body = await parseJsonBody<Parameters<typeof replaceFamilyMembers>[0]>(request, { maxBytes: FAMILY_BODY_BYTES });
  if (body instanceof NextResponse) return body;
  const save = () => replaceFamilyMembers(body);
  // Removing someone clears their chores, tickets and history for good, so the hub keeps a copy first.
  const removing = Array.isArray(body?.removedIds) && body.removedIds.length > 0;
  return NextResponse.json(await (removing ? saveCopyBeforeRemoval('person', save) : save()));
}, 'Your family could not be saved. Try again in a moment.');
