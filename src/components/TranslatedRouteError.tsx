'use client';

import { useTranslate } from '@/i18n';
import RouteErrorScreen from './RouteErrorScreen';
import { settingsPlaceText } from '@/lib/settings-route';
import { cannotSave, storageProblemText, useStorageProblem } from '@/hooks/useStorageProblem';

/** The route error screen in the household's language, for pages inside a language provider. */
export default function TranslatedRouteError({ error }: { error: Error & { digest?: string } }) {
  const t = useTranslate('core');
  // A hub that cannot write its folder fails here too, and a backup would
  // not help, so the page says what is really wrong.
  // Only a hub that cannot write explains a page that would not load.
  const found = useStorageProblem();
  const storage = cannotSave(found) ? found : null;
  return (
    <RouteErrorScreen
      error={error}
      text={{
        title: t('routeError.title'),
        body: storage ? storageProblemText(storage, t) : t('routeError.body'),
        help: storage ? '' : t('routeError.help', { place: settingsPlaceText(t, 'data') }),
        retry: t('routeError.retry'),
      }}
    />
  );
}
