import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { withAuth, parseJsonBody } from '@/lib/api-utils';
import { readFamilyData, replaceFamilyGroups } from '@/lib/family-data';
import { saveCopyBeforeRemoval } from '@/lib/auto-backup-run';

export const dynamic = 'force-dynamic';

/** Every group with its members' ids in one save: far more room than the most groups the hub allows. */
const GROUPS_BODY_BYTES = 256 * 1024;

export const PUT = withAuth(async (request: NextRequest) => {
  const body = await parseJsonBody<Parameters<typeof replaceFamilyGroups>[0]>(request, { maxBytes: GROUPS_BODY_BYTES });
  if (body instanceof NextResponse) return body;
  const save = () => replaceFamilyGroups(body);
  // A group that goes comes off the chores that named it, so the hub keeps a copy first.
  if (Array.isArray(body?.groups)) {
    const kept = new Set(body.groups.map((group) => group?.id));
    const { groups = [] } = await readFamilyData();
    if (groups.some((group) => !kept.has(group.id))) return NextResponse.json(await saveCopyBeforeRemoval('group', save));
  }
  return NextResponse.json(await save());
}, 'Your groups could not be saved. Try again in a moment.');
