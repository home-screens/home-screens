import { NextResponse } from 'next/server';
import { withAuth } from '@/lib/api-utils';
import { currentSignInMark } from '@/lib/auth';
import { readFamilyData } from '@/lib/family-data';
import { phonesUnder } from '@/lib/phone-keys-file';
import type { PhonesApiResponse } from '@/lib/phones-api-types';

export const dynamic = 'force-dynamic';

/** GET: the phones signed in to this hub, for a grown-up. Never a key, in any form. */
export const GET = withAuth(async () => {
  const { members } = await readFamilyData();
  const phones = phonesUnder(await currentSignInMark()).map(({ id, name, memberId, createdAt, lastSeenAt, push, choices, view }) => ({
    id,
    name,
    memberId: members.some((member) => member.id === memberId) ? memberId : null,
    createdAt,
    lastSeenAt,
    notifications: push !== null && Object.values(choices).some(Boolean),
    view,
  }));
  return NextResponse.json({ phones } satisfies PhonesApiResponse);
}, 'Failed to read the phones');
