import { NextResponse } from 'next/server';
import { serverTranslate } from '@/i18n/server-translate';
import { DEFAULT_LOCALE } from '@/i18n/manifest';
import { readConfigCached } from '@/lib/config-cache';
import { hubName } from '@/lib/hub-name';
import { listLibraryFolders } from '@/lib/library-files';
import { withPhoneAuth } from '@/lib/phone-auth';
import { phoneWalls } from '@/lib/phone-photos';

export const dynamic = 'force-dynamic';

/** GET: where a picture can go. The folders of the picture library are its albums; '' is the library itself. */
export const GET = withPhoneAuth(async () => {
  const config = await readConfigCached();
  const [folders, t] = await Promise.all([listLibraryFolders(), serverTranslate(config.settings.locale ?? DEFAULT_LOCALE, 'core')]);
  return NextResponse.json({
    walls: phoneWalls(config.displays, hubName(config)),
    albums: [{ path: '', name: t('library.mainFolder') }, ...folders],
  });
}, 'Failed to read the walls');
