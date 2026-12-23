import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

/**
 * Which version of the phone app's own routes this hub speaks. Goes up when
 * the app could no longer work with an older hub.
 */
const PHONE_APP_VERSION = 1;

/**
 * GET: the first thing the phone app asks, before anybody has signed in, to
 * tell a Home Screens that knows the app from one that needs an update. Open
 * to everybody, so it says nothing about the household.
 */
export async function GET() {
  return NextResponse.json({ app: PHONE_APP_VERSION });
}
