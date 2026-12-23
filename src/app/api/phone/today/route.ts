import { NextResponse } from 'next/server';
import { withPhoneAuth } from '@/lib/phone-auth';
import { kidToday, phoneToday } from '@/lib/phone-today';

export const dynamic = 'force-dynamic';

/** GET: today in one small answer, for the app's widget and its own screens. In kid view, only the chores of the children the phone is for. */
export const GET = withPhoneAuth(async (_request, { view }) => NextResponse.json(await (view.kind === 'kid' ? kidToday(view) : phoneToday())), 'Failed to read today');
