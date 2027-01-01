import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { readConfig } from '@/lib/config';
import { isAuthEnabled } from '@/lib/auth';
import { getHostCapabilities } from '@/lib/host-capabilities';
import { readFamilyData, familyResponse } from '@/lib/family-data';
import { needsSetup, stepFromQuery } from '@/lib/setup-wizard';
import { buildSetupView, setupLocale } from '@/lib/setup-view';
import SetupWizard from '@/components/setup/SetupWizard';

export const dynamic = 'force-dynamic';

/**
 * `/setup`: the first visit to a brand-new hub. A hub that is set up (every
 * updated install, every restored backup) is sent on to `/`, which opens the
 * editor on a computer and the launcher on a phone. The last page alone
 * outlives setup: it is where finishing lands, a moment after the mark that
 * asked for setup came off.
 */
export default async function SetupPage({ searchParams }: { searchParams: Promise<{ step?: string | string[] }> }) {
  const config = await readConfig();
  const raw = (await searchParams).step;
  const wanted = Array.isArray(raw) ? raw[0] : raw;
  const pending = needsSetup(config);
  if (!pending && wanted !== 'done') redirect('/');

  const [passwordSet, family] = await Promise.all([isAuthEnabled(), readFamilyData()]);
  const locale = setupLocale(config, (await headers()).get('accept-language'));
  const view = await buildSetupView({ config, locale, passwordSet, hubScreen: getHostCapabilities().hubScreen });
  const step = pending ? stepFromQuery(wanted, view.steps.filter((s) => s !== 'done')) : 'done';
  return <SetupWizard view={view} step={step} family={familyResponse(family)} />;
}
