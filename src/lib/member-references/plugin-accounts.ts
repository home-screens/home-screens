import { isRecord, type Doc, type MemberReferenceDomain, type RestorePlan } from './contract';

export const PLUGIN_MEMBER_TOKENS_PATH = 'data/plugin-member-tokens.json';

/**
 * Plugin sign-ins held per person: `plugins.<plugin id>.<member id>`.
 *
 * A sign-in is worth nothing without its person and is a secret, so removal
 * and restore both drop it. The dropped tokens are never written to the
 * evidence file. A card still set to that person keeps naming them and reads
 * as not connected: clearing the choice would show whoever's sign-in belongs
 * to nobody in their place.
 */
function keepAccounts(doc: Doc, keep: (memberId: string) => boolean): Doc {
  if (!isRecord(doc.plugins)) return doc;
  let changed = false;
  const plugins: Doc = {};
  for (const [pluginId, accounts] of Object.entries(doc.plugins)) {
    if (!isRecord(accounts)) { plugins[pluginId] = accounts; continue; }
    const kept = Object.entries(accounts).filter(([memberId]) => keep(memberId));
    if (kept.length === Object.keys(accounts).length) { plugins[pluginId] = accounts; continue; }
    changed = true;
    if (kept.length > 0) plugins[pluginId] = Object.fromEntries(kept);
  }
  return changed ? { ...doc, plugins } : doc;
}

export const pluginAccountReferences: MemberReferenceDomain = {
  path: PLUGIN_MEMBER_TOKENS_PATH,
  unreadable: 'skip',
  mode: 0o600,
  removeMembers: (doc, removed) => keepAccounts(doc, (id) => !removed.has(id)),
  planRestore(doc, members): RestorePlan {
    const next = keepAccounts(doc, (id) => members.has(id));
    return { ...(next !== doc ? { doc: next } : {}), missing: [], evidence: {} };
  },
};
