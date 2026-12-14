import { readConfig } from '@/lib/config';
import { readChoreSnapshot } from '@/lib/chore-data';
import { familyResponse, readFamilyData } from '@/lib/family-data';
import { resolveChoreModuleConfig } from '@/lib/chore-module-config';
import ChoresTab from '../remote/components/ChoresTab';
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

  if (!choreConfig) {
    return <ChoresEmptyState />;
  }

  // Same 16px gutter /remote gives the tab, plus the phone's own safe areas so
  // nothing sits under a rounded corner or the home indicator.
  return (
    <div
      className="min-h-screen bg-hs-body"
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
        <ChoresTab config={choreConfig} choreData={choreData} family={family} />
        <RemoteToast />
      </div>
    </div>
  );
}
