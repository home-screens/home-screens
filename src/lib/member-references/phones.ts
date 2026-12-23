import { isRecord, type Doc, type MemberReferenceDomain, type RestorePlan } from './contract';
import { PHONE_KEYS_PATH } from '../phone-keys-file';

/**
 * Whose phone each signed-in phone is. The phone stays signed in when its
 * person leaves, or is missing from a restored family: it is signed in with
 * the household's password, and only stops saying whose it is. A phone in kid
 * view for that person stays in kid view and is for nobody from then on: never
 * for all the children, and never a grown-up's again without the password.
 */
function withoutPeople(doc: Doc, keep: (memberId: string) => boolean): Doc {
  if (!Array.isArray(doc.phones)) return doc;
  let changed = false;
  const phones = doc.phones.map((phone: unknown) => {
    if (!isRecord(phone)) return phone;
    const next = { ...phone };
    if (isGone(phone.memberId, keep)) next.memberId = null;
    if (isRecord(phone.view) && isGone(phone.view.memberId, keep)) next.view = { kind: 'kid', memberId: null, everybody: false };
    if (next.memberId === phone.memberId && next.view === phone.view) return phone;
    changed = true;
    return next;
  });
  return changed ? { ...doc, phones } : doc;
}

const isGone = (id: unknown, keep: (memberId: string) => boolean) => typeof id === 'string' && !keep(id);

export const phoneReferences: MemberReferenceDomain = {
  path: PHONE_KEYS_PATH,
  unreadable: 'skip',
  mode: 0o600,
  removeMembers: (doc, removed) => withoutPeople(doc, (id) => !removed.has(id)),
  // Nothing goes to the evidence file: this one holds secrets.
  planRestore(doc, members): RestorePlan {
    const next = withoutPeople(doc, (id) => members.has(id));
    return { ...(next !== doc ? { doc: next } : {}), missing: [], evidence: {} };
  },
};
