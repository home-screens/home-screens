import { isRecord, type Doc, type MemberReferenceDomain, type RestorePlan } from './contract';
import { PHONE_KEYS_PATH } from '../phone-keys-file';

/**
 * Whose phone each signed-in phone is. The phone stays signed in when its
 * person leaves, or is missing from a restored family: it is the household
 * that let it in, and it only stops saying whose it is. A phone in kid
 * view for that person stays in kid view and is for nobody from then on: never
 * for all the children, and never a grown-up's again without the password.
 * The same goes for the kid view kept of a phone that went (`gone`), which is
 * the view it comes back in: its copy of the app on a hub with no password,
 * or a phone from the account that signed itself out.
 */
function withoutPeople(doc: Doc, keep: (memberId: string) => boolean): Doc {
  let changed = false;
  const without = (phone: unknown) => {
    if (!isRecord(phone)) return phone;
    const next = { ...phone };
    if (isGone(phone.memberId, keep)) next.memberId = null;
    if (isRecord(phone.view) && isGone(phone.view.memberId, keep)) next.view = { kind: 'kid', memberId: null, everybody: false };
    if (next.memberId === phone.memberId && next.view === phone.view) return phone;
    changed = true;
    return next;
  };
  // The phones that are signed in, and what is kept of the ones that went: the kid view one of those comes back in names a child too.
  const phones = Array.isArray(doc.phones) ? doc.phones.map(without) : doc.phones;
  const gone = Array.isArray(doc.gone) ? doc.gone.map(without) : doc.gone;
  return changed ? { ...doc, phones, ...(Array.isArray(doc.gone) ? { gone } : {}) } : doc;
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
