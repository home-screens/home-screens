import { createJsonStore } from './json-store';
import { FamilyError } from './family-errors';
import { readFamilyData } from './family-data';
import { withDataTransaction } from './data-transaction';
import { PLUGIN_MEMBER_TOKENS_PATH } from './member-references/plugin-accounts';
import type { PluginTokens } from './plugin-auth-types';

/**
 * Plugin sign-ins that belong to one person ("Mia's Garmin"), for plugins
 * whose manifest says `auth.perPerson`. The sign-in that belongs to nobody in
 * particular stays in `data/plugin-tokens/<id>.json`, so a household that
 * never picks a person is untouched.
 *
 * One file for every plugin and person, rather than a file each, so removing
 * somebody from the family takes their sign-ins with them in the same
 * transaction (`member-references/plugin-accounts.ts`).
 */
export type MemberTokensByPlugin = Record<string, Record<string, PluginTokens>>;
export interface MemberTokensFile { plugins: MemberTokensByPlugin }

const store = createJsonStore<MemberTokensFile>({
  path: PLUGIN_MEMBER_TOKENS_PATH,
  defaultValue: { plugins: {} },
  chmod: 0o600,
});

const own = <T>(map: Record<string, T> | undefined, key: string): T | undefined =>
  map && Object.hasOwn(map, key) ? map[key] : undefined;

export async function readAllMemberTokens(): Promise<MemberTokensByPlugin> {
  return (await store.read()).plugins ?? {};
}

export async function readMemberTokens(pluginId: string, memberId: string): Promise<PluginTokens | null> {
  return own(own(await readAllMemberTokens(), pluginId), memberId) ?? null;
}

/**
 * Save one person's sign-in. Refused when they are not in the family: a
 * sign-in can take minutes, and one that finishes after its person was
 * removed must not leave their tokens behind with nobody to remove them.
 */
export async function writeMemberTokens(pluginId: string, memberId: string, tokens: PluginTokens): Promise<void> {
  await withDataTransaction(async () => {
    const { members } = await readFamilyData();
    if (!members.some((member) => member.id === memberId)) {
      throw new FamilyError('family.memberRemoved', 'Someone in this selection was removed. Refresh and choose again.', { status: 409 });
    }
    await store.updateAtomic((file) => ({
      ...file,
      plugins: { ...file.plugins, [pluginId]: { ...own(file.plugins, pluginId), [memberId]: tokens } },
    }));
  });
}

/** Forget one person's sign-in, or with no person everyone's for this plugin. */
export async function removeMemberTokens(pluginId: string, memberId?: string): Promise<void> {
  await store.updateAtomic((file) => {
    const accounts = own(file.plugins, pluginId);
    if (!accounts || (memberId !== undefined && !Object.hasOwn(accounts, memberId))) return file;
    const { [pluginId]: _plugin, ...others } = file.plugins;
    if (memberId === undefined) return { ...file, plugins: others };
    const { [memberId]: _account, ...rest } = accounts;
    return { ...file, plugins: Object.keys(rest).length > 0 ? { ...others, [pluginId]: rest } : others };
  });
}
