import { NextResponse } from 'next/server';
import { withAuth } from '@/lib/api-utils';
import { pluginBackupSummary } from '@/lib/backup-plugins';

export const dynamic = 'force-dynamic';

/**
 * How many plugins every backup carries and how much room their folders
 * take, for the note on the backup page. The plugins themselves ride in
 * `GET /api/backup`.
 */
export const GET = withAuth(async () => NextResponse.json(await pluginBackupSummary()), 'Failed to read the plugins');
