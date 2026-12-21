/**
 * What the Remote access page shows for each state the hub can be in. Pure:
 * the route builds a `RemoteAccessStatus`, and the page draws the
 * `RemoteAccessView` these rules make of it and decides nothing itself.
 *
 * The page never holds the hub key or the long code the hub asks the service
 * with. Neither is in the status, so neither can reach a browser.
 */

import type { OutsidePasswordStanding } from './remote-password';
import type { LinkEnding } from './remote-access-data';

/** Where a linked hub stands with the service. */
export type LinkedStep =
  /** No subscription: it ended. Linking needs one, so a linked hub without one had it and lost it. */
  | 'subscribe'
  /** The family has not chosen its address on the website yet. */
  | 'chooseAddress'
  /** Nothing is left to do on the website. */
  | 'ready';

export interface RemoteAccessStatus {
  password: OutsidePasswordStanding;
  /** "Only allow these networks" is on and has networks on its list. */
  onlyAllowedNetworks: boolean;
  /** The page asking is outside the home. Linking and removing happen at home. */
  fromOutside: boolean;
  /** The hub has been told where the service is. */
  serviceConfigured: boolean;
  /** How the last link ended, until the next try. */
  ended: LinkEnding | null;
  /** A code is on the screen and the hub is waiting for the website. */
  linking: {
    userCode: string;
    /** The website's page for the code, with the code already in it. */
    linkUrl: string;
    label: string;
    secondsLeft: number;
  } | null;
  /** The website said yes. */
  linked: {
    label: string;
    /** False when the service could not be asked just now. */
    reachable: boolean;
    /** The last the service said, or null when it has not answered since the hub started. */
    step: LinkedStep | null;
    address: string | null;
    website: string | null;
  } | null;
}

/** The one thing in the way of linking, or null. The password comes first: without one nothing else matters. */
export type RemoteAccessBlock = 'noPassword' | 'shortPassword' | 'commonPassword' | 'unknownPassword' | 'onlyAllowedNetworks';

export function remoteAccessBlock(status: Pick<RemoteAccessStatus, 'password' | 'onlyAllowedNetworks'>): RemoteAccessBlock | null {
  switch (status.password) {
    case 'none': return 'noPassword';
    case 'short': return 'shortPassword';
    case 'common': return 'commonPassword';
    case 'unknown': return 'unknownPassword';
    case 'ok': return status.onlyAllowedNetworks ? 'onlyAllowedNetworks' : null;
  }
}

export type ViewTone = 'neutral' | 'info' | 'warning' | 'danger' | 'success';
/** The page's opening box never shouts: something broken is said in a notice under it. */
type LeadTone = Exclude<ViewTone, 'danger'>;

/** What a notice's one button does. */
export type NoticeAction = 'setPassword' | 'changePassword' | 'signOut' | 'openSecurity' | 'newCode';

export interface ViewNotice {
  /** Names the notice for tests and for the page's `data-testid`. */
  id: RemoteAccessBlock | LinkEnding | 'serviceUnreachable';
  tone: Exclude<ViewTone, 'neutral' | 'success'>;
  /** Keys under `settings.remoteAccessPage.notices.<id>`. */
  titleKey: string;
  bodyKey: string;
  action: NoticeAction | null;
  /** The action button is the notice's own colour (the one thing to do) or a plain one. */
  actionStrong: boolean;
}

export type RemoteAccessBody =
  /** What remote access is and the two buttons that start linking. */
  | 'intro'
  /** The code, the website button and the wait. */
  | 'code'
  /** Linked; the family still has to choose its address on the website. */
  | 'chooseAddress'
  /** Linked, with nothing left to do on the website. */
  | 'ready'
  /** Linked, and the subscription has ended. */
  | 'ended'
  /** Linked, and the service has not answered yet, so there is nothing to say about what is next. */
  | 'waiting';

export interface RemoteAccessView {
  body: RemoteAccessBody;
  lead: {
    tone: LeadTone;
    /** Keys under `settings.remoteAccessPage.lead`. Several states share a title, so each sentence has one key. */
    titleKey: string;
    bodyKey: string;
  };
  notices: ViewNotice[];
  /** The two buttons that start linking work. Drawn greyed out otherwise. */
  canStart: boolean;
  /** "Stop and remove" is on the page and works. */
  canRemove: boolean;
  /** Something here wants doing: the sidebar row carries a count. */
  needsAttention: boolean;
}

const NOTICES = 'settings.remoteAccessPage.notices';
const LEAD = 'settings.remoteAccessPage.lead';

function notice(id: ViewNotice['id'], tone: ViewNotice['tone'], action: NoticeAction | null, actionStrong = true): ViewNotice {
  return { id, tone, titleKey: `${NOTICES}.${id}.title`, bodyKey: `${NOTICES}.${id}.body`, action, actionStrong };
}

const BLOCK_NOTICES: Record<RemoteAccessBlock, ViewNotice> = {
  noPassword: notice('noPassword', 'warning', 'setPassword'),
  shortPassword: notice('shortPassword', 'warning', 'changePassword'),
  commonPassword: notice('commonPassword', 'warning', 'changePassword'),
  unknownPassword: notice('unknownPassword', 'info', 'signOut', false),
  onlyAllowedNetworks: notice('onlyAllowedNetworks', 'warning', 'openSecurity'),
};

function lead(tone: LeadTone, title: string, body: string): RemoteAccessView['lead'] {
  return { tone, titleKey: `${LEAD}.${title}`, bodyKey: `${LEAD}.${body}` };
}

function unreachableNotice(): ViewNotice {
  return notice('serviceUnreachable', 'warning', null);
}

export function remoteAccessView(status: RemoteAccessStatus): RemoteAccessView {
  const block = remoteAccessBlock(status);
  // Somebody outside the home may read the page and change nothing on it.
  const atHome = !status.fromOutside;

  if (status.linking) {
    // A code is already on the screen. Whatever is in the way now is in the
    // way of the next step, not of reading the code.
    return {
      body: 'code',
      lead: lead('info', 'linking.title', 'linking.body'),
      notices: [],
      canStart: false,
      canRemove: false,
      needsAttention: false,
    };
  }

  if (status.linked) {
    const { reachable, step } = status.linked;
    const notices: ViewNotice[] = [];
    if (!reachable) notices.push(unreachableNotice());
    // A password taken off or "Only allow these networks" switched on after
    // linking: the same one thing to do as before linking.
    if (block) notices.push(BLOCK_NOTICES[block]);
    const body: RemoteAccessBody = step === 'subscribe' ? 'ended' : step ?? 'waiting';
    return {
      body,
      lead: !reachable || body === 'waiting'
        ? lead('warning', 'unreachable.title', 'unreachable.body')
        : body === 'ended' ? lead('neutral', 'ended.title', 'ended.body')
          : body === 'chooseAddress' ? lead('info', 'linked.title', 'linked.chooseAddress')
            // Not green: the account is ready, but the address does not open
            // until this Home Screens has set itself up, which comes later.
            : lead('info', 'linked.title', 'linked.ready'),
      notices,
      canStart: false,
      canRemove: atHome,
      needsAttention: !reachable || block !== null,
    };
  }

  const notices: ViewNotice[] = [];
  if (block) {
    notices.push(BLOCK_NOTICES[block]);
  } else {
    if (!status.serviceConfigured) notices.push(unreachableNotice());
    if (status.ended === 'expired') notices.push(notice('expired', 'warning', atHome && status.serviceConfigured ? 'newCode' : null));
    if (status.ended === 'refused') notices.push(notice('refused', 'danger', atHome && status.serviceConfigured ? 'newCode' : null, false));
    if (status.ended === 'unlinkedElsewhere') notices.push(notice('unlinkedElsewhere', 'info', null));
  }
  return {
    body: 'intro',
    lead: block ? lead('warning', 'blocked.title', `blocked.${block}`) : lead('neutral', 'off.title', 'off.body'),
    notices,
    canStart: !block && atHome && status.serviceConfigured,
    canRemove: false,
    // Not being able to start is nothing that wants doing: a family that
    // never asked for remote access is not nagged about its password.
    needsAttention: false,
  };
}

/**
 * The minutes a code is still good for, as the page counts them down: never
 * less than one while the code is being shown, so it does not read "0 more
 * minutes" in its last seconds.
 */
export function minutesLeft(secondsLeft: number): number {
  return Math.max(1, Math.ceil(secondsLeft / 60));
}

/** An address as a person reads it: `smith.example`, with no `https://` in front. */
export function addressWords(address: string): string {
  return address.replace(/^https?:\/\//, '').replace(/\/+$/, '');
}

const MAX_LABEL_LENGTH = 40;

/**
 * What this Home Screens calls itself on the website: its main display's
 * name, or the computer's name on the network when it has no displays, made
 * one short plain line the same way the service does, so the name the page
 * says will appear is the name that appears.
 */
export function hubLabel(displays: ReadonlyArray<{ id: string; name?: string }> | undefined, hostName: string): string {
  const main = displays?.find((display) => display.id === 'main') ?? displays?.[0];
  for (const candidate of [main?.name, hostName]) {
    const label = (candidate ?? '').replaceAll(/[\p{Cc}\p{Cf}<>]/gu, ' ').replaceAll(/\s+/g, ' ').trim().slice(0, MAX_LABEL_LENGTH).trim();
    if (label) return label;
  }
  return 'Home Screens';
}

/** The service's word for what is next, as the page's three steps. Set-up is this hub's own job, so nothing is left on the website. */
export function linkedStepFrom(next: 'subscribe' | 'chooseAddress' | 'setUp' | null): LinkedStep {
  return next === 'subscribe' || next === 'chooseAddress' ? next : 'ready';
}
