import { familyPageOffered } from '@/lib/module-manifest';
import { moduleManifest } from '@/lib/module-manifest-file';
import { headers } from 'next/headers';
import { kidLock, sessionIn } from '@/lib/auth';
import { isPhoneApp } from '@/lib/phone-app';
import { readConfig } from '@/lib/config';
import { readChoreSnapshot } from '@/lib/chore-data';
import { familyResponse, readFamilyData } from '@/lib/family-data';
import { resolveChoreModuleConfig } from '@/lib/chore-module-config';
import ChoresTab from '../remote/components/ChoresTab';
import GrownUpsButton from '../remote/components/GrownUpsButton';
import KidViewRow from '../remote/components/KidViewRow';
import ChoresEmptyState from './ChoresEmptyState';
import CustomIconSeed from '@/components/custom-icons/CustomIconSeed';
import RemoteToast from '../remote/components/RemoteToast';
import StorageProblemBanner from '../remote/components/StorageProblemBanner';
import { readCustomIcons } from '@/lib/custom-icon-data';
import { withUrls } from '@/lib/custom-icon-http';
import { installablePageMetadata } from '@/lib/page-title';

export const dynamic = 'force-dynamic';

// Its own name, not the remote's: a kid's bookmark says what it opens.
export function generateMetadata() {
  return installablePageMetadata('chores');
}

export default async function ChoresPage() {
  const config = await readConfig();

  // Show chores page whenever a chore module exists on any display (even with
  // empty data) so users can manage members/chores from mobile
  const choreData = await readChoreSnapshot();
  const choreConfig = resolveChoreModuleConfig(config);
  // Nor can it fetch the family: with a password set, that read needs a
  // session the kids' page does not have.
  const family = familyResponse(await readFamilyData());
  // The kid view is open on the LAN with no credentials, so it cannot fetch
  // the icon library itself; its pictures come with the page, like the chores.
  const customIcons = await withUrls(await readCustomIcons());

  const asked = await headers();
  // A phone in kid view shows the child it is for, and nobody else to pick.
  const view = (await sessionIn(asked).catch(() => null))?.phone?.view;
  const onlyMemberId = view?.kind === 'kid' && !view.everybody ? view.memberId ?? '' : undefined;
  const inKidView = view?.kind === 'kid';
  // A grown-up gets a handed-over phone back in the app's own settings.
  const inApp = isPhoneApp(asked.get('user-agent'));
  // What a grown-up gets it back with: the password, or on a hub with none the household's PIN.
  const withPin = (await kidLock().catch(() => 'password')) !== 'password';

  // A hub whose modules file leaves out both chore modules has no chores
  // page, whatever cards an earlier layout still holds.
  const turnedOff = !familyPageOffered(moduleManifest(), 'chores');
  if (!choreConfig || turnedOff) {
    return <ChoresEmptyState inApp={inApp} inKidView={inKidView} withPin={withPin} turnedOff={turnedOff} />;
  }

  // Same 16px gutter /remote gives the tab, plus the phone's own safe areas so
  // nothing sits under a rounded corner or the home indicator.
  return (
    <div
      className="box-border min-h-dvh bg-hs-body"
      style={{
        paddingLeft: 'max(16px, env(safe-area-inset-left))',
        paddingRight: 'max(16px, env(safe-area-inset-right))',
        paddingBottom: 'calc(32px + env(safe-area-inset-bottom))',
        paddingTop: 'env(safe-area-inset-top)',
      }}
    >
      <div className="mx-auto max-w-3xl">
        <CustomIconSeed icons={customIcons} />
        <StorageProblemBanner forKids />
        <ChoresTab config={choreConfig} choreData={choreData} family={family} onlyMemberId={onlyMemberId} headerAction={inApp && inKidView ? <GrownUpsButton /> : undefined} />
        {inApp && <div className="mt-8 border-t border-hs-border pt-2"><KidViewRow inKidView={inKidView} withPin={withPin} /></div>}
        <RemoteToast />
      </div>
    </div>
  );
}
