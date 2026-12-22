import { NextResponse } from 'next/server';
import { validFamilyId } from './family-merge';
import type { PluginManifest } from '@/types/plugins';

/**
 * Whose sign-in a request is about. Nobody named means the plugin's own
 * sign-in. Naming a person to a plugin that does not hold sign-ins per person
 * is refused rather than ignored: answering with the shared account would
 * show one person's data as another's.
 *
 * This checks the shape only. Starting a sign-in also needs the person to be
 * in the family (`validateMemberReferences`); reading one that is not there
 * simply finds nothing signed in.
 */
export function pluginAccountMember(
  manifest: Pick<PluginManifest, 'auth'>,
  memberId: unknown,
): { memberId?: string } | NextResponse {
  if (memberId === undefined || memberId === null) return {};
  if (!manifest.auth?.perPerson) {
    return NextResponse.json({ error: 'This plugin does not hold a sign-in for each person' }, { status: 400 });
  }
  if (!validFamilyId(memberId)) return NextResponse.json({ error: 'Invalid memberId' }, { status: 400 });
  return { memberId };
}

/** The same, for the sign-in routes, which name the person as `?memberId=`. */
export function pluginAccountFromQuery(
  manifest: Pick<PluginManifest, 'auth'>,
  request: Request,
): { memberId?: string } | NextResponse {
  return pluginAccountMember(manifest, new URL(request.url).searchParams.get('memberId'));
}
