/**
 * What the Remote access page shows for each state the hub can be in. Pure:
 * the route builds a `RemoteAccessStatus`, and the page draws the
 * `RemoteAccessView` these rules make of it and decides nothing itself.
 *
 * The page never holds the hub key or the long code the hub asks the service
 * with. Neither is in the status, so neither can reach a browser.
 */

import type { OutsidePasswordStanding } from './remote-password';
import type { AccessStop, LinkEnding, TurnOnProblem, TurnOnStep } from './remote-access-data';
import type { AccessFacts } from './remote-access-line';

/** Where a linked hub stands with the service. */
export type LinkedStep =
  /** No subscription: it ended. Linking needs one, so a linked hub without one had it and lost it. */
  | 'subscribe'
  /** The family has not chosen its address on the website yet. */
  | 'chooseAddress'
  /** Nothing is left to do on the website. */
  | 'ready'
  /** The service names a step this release has never heard of: this Home Screens needs an update. */
  | 'updateNeeded';

export interface RemoteAccessStatus {
  password: OutsidePasswordStanding;
  /** "Only allow these networks" is on and has networks on its list. */
  onlyAllowedNetworks: boolean;
  /** The page asking is outside the home. Linking and removing happen at home. */
  fromOutside: boolean;
  /**
   * Signing in from outside is paused after too many wrong passwords from
   * there: when it starts again, in milliseconds, or null. The time is all
   * the page is told.
   */
  signInPausedUntil: number | null;
  /** The hub has been told where the service is. */
  serviceConfigured: boolean;
  /**
   * The remote access helper on this computer: one the hub fetches for
   * itself, one that came with the install, or none, when there is no
   * helper for this kind of computer.
   */
  helper: 'fetched' | 'provided' | 'none';
  /** This install can update itself from its own Settings. Elsewhere the newer copy is fetched outside the app. */
  canUpdateItself: boolean;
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
    /**
     * The service says it does not know this Home Screens. The address is
     * closed and the link is kept for a day, in case the service only lost
     * track of it for a while.
     */
    keyRefused: boolean;
    /** The last the service said, or null when it has not answered since the hub started. */
    step: LinkedStep | null;
    address: string | null;
    website: string | null;
    /** The website's page for what is next there (the plan, the address), or null: the buttons that send a grown-up over land on it. */
    nextUrl: string | null;
    /** The day (`2027-02-02`) this hub's helper stops working, when the service says it is too old. */
    helperStopsOn: string | null;
    /** Whether the address is open, and how opening it is going. */
    access: AccessFacts;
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

/** The update a notice asks for is one press away on an install that updates itself, and said in words elsewhere. */
function updateNotice(id: ViewNotice['id'], words: 'helperTooOld' | 'updateNeeded', canUpdateItself: boolean): ViewNotice {
  return {
    id, tone: 'warning', actionStrong: true, action: canUpdateItself ? 'openUpdates' : null,
    titleKey: `${NOTICES}.${words}.title`,
    bodyKey: `${NOTICES}.${words}.${canUpdateItself ? 'body' : 'bodyElsewhere'}`,
  };
}

/**
 * A helper that is too old comes with a newer Home Screens, on every install
 * but one: where somebody put cloudflared on the computer themselves, that is
 * what they update. The Docker image also carries its own, and is the one
 * install that cannot update itself: there a newer image brings a newer helper.
 */
function helperTooOldNotice({ helper, canUpdateItself }: RemoteAccessStatus): ViewNotice {
  if (helper !== 'provided' || !canUpdateItself) return updateNotice('helperTooOld', 'helperTooOld', canUpdateItself);
  return {
    id: 'helperTooOld', tone: 'warning', actionStrong: true, action: null,
    titleKey: `${NOTICES}.helperTooOld.ownTitle`, bodyKey: `${NOTICES}.helperTooOld.ownBody`,
  };
}

/** What a notice's one button does. */
export type NoticeAction = 'setPassword' | 'changePassword' | 'checkPassword' | 'openSecurity' | 'openUpdates' | 'newCode' | 'tryAgain';

export interface ViewNotice {
  /** Names the notice for tests and for the page's `data-testid`. */
  id: RemoteAccessBlock | LinkEnding | 'serviceUnreachable' | 'notConnected' | 'signInPaused' | 'helperTooOld' | 'updateNeeded' | `failed-${ViewProblem}` | `stopped-${AccessStop}`;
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
  /** Linked, with nothing left to do on the website: the button that turns remote access on. */
  | 'ready'
  /** Turning on: the steps, and the one being worked on. */
  | 'settingUp'
  /** Turning on stopped at a step. The steps, and "Try again". */
  | 'failed'
  /** The address is open. */
  | 'on'
  /** The address is closed for now: a grown-up turned it off, or the hub did and says why. */
  | 'off'
  /** Linked, on a computer the remote access helper has no version for. */
  | 'cannotRun'
  /** Linked, and the subscription has ended. */
  | 'ended'
  /** Linked, and the service has not answered yet, so there is nothing to say about what is next. */
  | 'waiting';

/** The problems the page has words for. The rest are said as one of these. */
export type ViewProblem = Exclude<TurnOnProblem, 'noAddress'>;

/** One line of the list the page shows while turning on. */
export interface ViewStep {
  id: TurnOnStep;
  state: 'done' | 'doing' | 'failed' | 'waiting';
}

const STEP_ORDER: readonly TurnOnStep[] = ['setUp', 'fetch', 'check', 'start', 'try'];

/**
 * The steps of turning on as the page lists them. A helper that came with
 * the install is neither fetched nor checked, so those two lines are left
 * out, not shown as done.
 */
export function turnOnSteps(helper: RemoteAccessStatus['helper'], access: Pick<AccessFacts, 'state' | 'step'>): ViewStep[] {
  const shown = STEP_ORDER.filter((step) => helper === 'fetched' || (step !== 'fetch' && step !== 'check'));
  const at = access.step ? STEP_ORDER.indexOf(access.step) : -1;
  return shown.map((id) => {
    const place = STEP_ORDER.indexOf(id);
    if (access.state === 'on') return { id, state: 'done' };
    if (place < at) return { id, state: 'done' };
    if (place > at) return { id, state: 'waiting' };
    return { id, state: access.state === 'failed' ? 'failed' : 'doing' };
  });
}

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
  /** Turning on, turning off and "Try again" work: at home, with nothing in the way. */
  canTurnOn: boolean;
  canTurnOff: boolean;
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
  // Not a button: the notice holds the box the password is typed into, and the hub learns the rest from that.
  unknownPassword: notice('unknownPassword', 'info', 'checkPassword', false),
  onlyAllowedNetworks: notice('onlyAllowedNetworks', 'warning', 'openSecurity'),
};

function lead(tone: LeadTone, title: string, body: string): RemoteAccessView['lead'] {
  return { tone, titleKey: `${LEAD}.${title}`, bodyKey: `${LEAD}.${body}` };
}

/** A problem as the page words it. One the page should never meet is said as the service not answering. */
function viewProblem(problem: TurnOnProblem | null): ViewProblem {
  return problem === null || problem === 'noAddress' ? 'unreachable' : problem;
}

/**
 * Whether the reason remote access turned itself off for is still so. A
 * password or "Only allow these networks" can be put right since, and the
 * page must not go on saying it is wrong. The other reasons are not things
 * this hub can look at, so they stand until remote access is turned on.
 */
function stopStillHolds(stopped: AccessStop, block: RemoteAccessBlock | null): boolean {
  if (stopped === 'password') return block !== null && block !== 'onlyAllowedNetworks';
  if (stopped === 'networks') return block === 'onlyAllowedNetworks';
  return true;
}

function unreachableNotice(): ViewNotice {
  return notice('serviceUnreachable', 'warning', null);
}

/**
 * The page for this status. A helper the service says is too old is said
 * on top of whatever else a linked hub's page holds, since remote access
 * keeps working until the day named and updating is the one thing to do.
 */
export function remoteAccessView(status: RemoteAccessStatus): RemoteAccessView {
  let view = viewOf(status);
  if (!status.linked || status.linked.keyRefused) return view;
  // A step this release has never heard of. An address that has worked before stays as it is; one that has not cannot be turned on from here.
  if (status.linked.step === 'updateNeeded' && view.body !== 'failed') {
    view = {
      ...view,
      notices: [updateNotice('updateNeeded', 'updateNeeded', status.canUpdateItself), ...view.notices],
      canTurnOn: view.canTurnOn && status.linked.access.everOn,
      needsAttention: true,
    };
  }
  if (!status.linked.helperStopsOn) return view;
  return {
    ...view,
    notices: [helperTooOldNotice(status), ...view.notices],
    needsAttention: true,
  };
}

function viewOf(status: RemoteAccessStatus): RemoteAccessView {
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
      canTurnOn: false,
      canTurnOff: false,
      needsAttention: false,
    };
  }

  if (status.linked) {
    const { reachable, step, access } = status.linked;
    const notices: ViewNotice[] = [];
    if (status.linked.keyRefused) {
      // Nothing here can be turned on or tried again until the service knows this hub, or the link is removed.
      // The address is closed already. One that was open opens again by itself when the service knows the hub
      // again, and a grown-up can always say no to that: turning it off keeps it closed.
      const opensAgain = access.state !== 'off';
      return {
        body: 'waiting',
        lead: lead('warning', 'keyRefused.title', opensAgain ? 'keyRefused.body' : 'keyRefused.bodyClosed'),
        notices,
        canStart: false,
        canRemove: atHome,
        canTurnOn: false,
        canTurnOff: atHome && opensAgain,
        needsAttention: true,
      };
    }
    // The website's part comes first: a subscription, then an address.
    const website = step === 'subscribe' || step === 'chooseAddress' || (step === null && access.state === 'off' && !access.everOn && access.stopped === null);
    // A computer the helper cannot run on has no address to choose and no door a password guards:
    // all that is left of the website's part is the subscription, which backup storage needs too.
    if (status.helper === 'none' && step !== 'subscribe') {
      if (!reachable) notices.push(unreachableNotice());
      return {
        body: 'cannotRun',
        lead: lead('neutral', 'cannotRun.title', 'cannotRun.body'),
        notices,
        canStart: false,
        canRemove: atHome,
        canTurnOn: false,
        canTurnOff: false,
        needsAttention: false,
      };
    }
    if (website) {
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
            : lead('info', 'linked.title', 'linked.chooseAddress'),
        notices,
        canStart: false,
        canRemove: atHome,
        canTurnOn: false,
        canTurnOff: false,
        needsAttention: !reachable || block !== null,
      };
    }

    if (status.helper === 'none') {
      return {
        body: 'cannotRun',
        lead: lead('neutral', 'cannotRun.title', 'cannotRun.body'),
        notices,
        canStart: false,
        canRemove: atHome,
        canTurnOn: false,
        canTurnOff: false,
        needsAttention: false,
      };
    }

    const canTurnOn = atHome && block === null;
    switch (access.state) {
      case 'settingUp':
        return {
          body: 'settingUp',
          lead: lead('info', 'settingUp.title', 'settingUp.body'),
          notices,
          canStart: false, canRemove: atHome, canTurnOn: false, canTurnOff: atHome,
          needsAttention: false,
        };
      case 'failed': {
        const problem = viewProblem(access.problem);
        // Trying again gets the same answer until this Home Screens is updated, so the update is the button.
        notices.push(problem === 'updateNeeded'
          ? updateNotice('failed-updateNeeded', 'updateNeeded', status.canUpdateItself)
          : notice(`failed-${problem}`, problem === 'notReal' ? 'danger' : 'warning', canTurnOn ? 'tryAgain' : null));
        if (block) notices.push(BLOCK_NOTICES[block]);
        return {
          body: 'failed',
          lead: lead('warning', 'failed.title', 'failed.body'),
          notices,
          canStart: false, canRemove: atHome, canTurnOn, canTurnOff: atHome,
          needsAttention: true,
        };
      }
      case 'on': {
        // A helper started a moment ago (the switch, a restart) is on its way, not in trouble.
        const connected = access.link === 'connected' || access.starting;
        // The home internet, nearly always. The helper tries again by itself.
        if (!connected) notices.push(notice('notConnected', 'warning', null));
        // Too many wrong passwords from outside. The address stays open for everybody already signed in,
        // and the pause lifts by itself, so there is nothing to press: a longer password is the one thing
        // that helps, offered as a plain button.
        const paused = status.signInPausedUntil !== null;
        if (paused) notices.push(notice('signInPaused', 'warning', 'changePassword', false));
        return {
          body: 'on',
          lead: !connected ? lead('warning', 'on.notConnectedTitle', 'unreachable.body')
            : paused ? lead('warning', 'on.pausedTitle', 'on.pausedBody') : lead('success', 'on.title', 'on.body'),
          notices,
          canStart: false, canRemove: atHome, canTurnOn: false, canTurnOff: atHome,
          needsAttention: !connected || paused,
        };
      }
      case 'off': {
        const { stopped } = access;
        // Stopped for the password or the network rule: the block's own notice says what to do while
        // that is still so. Once it is put right the page says so, and if something else is in the
        // way now, that is what it names.
        const mendable = stopped === 'password' || stopped === 'networks';
        const holds = stopped !== null && stopStillHolds(stopped, block);
        // Whether the family has renewed is the service's to say, and it has to be asked.
        const renewalUnknown = stopped === 'subscription' && !reachable;
        if (stopped && !(mendable && (holds || block))) {
          const said = notice(`stopped-${stopped}`, stopped === 'badRouting' ? 'danger' : 'warning', null);
          notices.push(renewalUnknown ? { ...said, bodyKey: `${NOTICES}.stopped-subscription.unknown` } : said);
        }
        if (block) notices.push(BLOCK_NOTICES[block]);
        if (!reachable && !access.everOn && !renewalUnknown) notices.push(unreachableNotice());
        const never = !access.everOn && stopped === null;
        const words = stopped === null ? 'off.paused'
          : !mendable || holds ? `stopped.${stopped}`
            : block ? `blocked.${block}` : 'stopped.sorted';
        return {
          body: never ? 'ready' : 'off',
          lead: never
            // Not green: the account is ready, but the address does not open until it is turned on here.
            ? (reachable ? lead('info', 'linked.title', 'linked.ready') : lead('warning', 'unreachable.title', 'unreachable.body'))
            : lead(stopped || block ? 'warning' : 'neutral', 'off.title', words),
          notices,
          canStart: false, canRemove: atHome, canTurnOn: canTurnOn && (reachable || access.everOn) && !renewalUnknown, canTurnOff: false,
          needsAttention: stopped !== null || block !== null || (!reachable && !access.everOn),
        };
      }
    }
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
    // A computer the helper cannot run on still links, for backup storage: the lead says which half works here.
    lead: status.helper === 'none' ? lead('neutral', 'cannotRun.title', 'cannotRun.body')
      // A password nobody has typed yet is one quick check away, not something wrong.
      : block ? lead('warning', block === 'unknownPassword' ? 'blocked.checkTitle' : 'blocked.title', `blocked.${block}`) : lead('neutral', 'off.title', 'off.body'),
    notices: status.helper === 'none' ? [] : notices,
    // With no helper nothing can come in from outside, so the password and the network rule are in the way of nothing.
    canStart: atHome && status.serviceConfigured && (status.helper === 'none' || !block),
    canRemove: false,
    canTurnOn: false,
    canTurnOff: false,
    // Not being able to start is nothing that wants doing: a family that
    // never asked for remote access is not nagged about its password.
    needsAttention: false,
  };
}

/**
 * The state of the page that the words about a press that failed belong to,
 * or null for words that stay until the next press. Most are about the page
 * as it was, and are over once it has moved on. A removal that could not be
 * finished closes the address first, so the page moves on at once, and its
 * words are about what is still to do.
 */
export function failureBelongsTo(press: 'start' | 'cancel' | 'remove' | 'on' | 'off', body: RemoteAccessBody): RemoteAccessBody | null {
  return press === 'remove' ? null : body;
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

/** The most letters a Home Screens' name has, here and on the service. */
export const MAX_LABEL_LENGTH = 40;

/** A name as one short plain line, tidied the same way the service does, so the name the page says will appear is the name that appears. */
export function tidyLabel(name: unknown): string {
  if (typeof name !== 'string') return '';
  return name.replaceAll(/[\p{Cc}\p{Cf}<>]/gu, ' ').replaceAll(/\s+/g, ' ').trim().slice(0, MAX_LABEL_LENGTH).trim();
}

/**
 * What this Home Screens is called when the family has given it no name of
 * its own (`homeNameOf` in `home-name.ts` asks that first): its main
 * display's name, or the computer's name on the network when it has no
 * displays.
 */
export function hubLabel(displays: ReadonlyArray<{ id: string; name?: string }> | undefined, hostName: string): string {
  const main = displays?.find((display) => display.id === 'main') ?? displays?.[0];
  for (const candidate of [main?.name, hostName]) {
    const label = tidyLabel(candidate);
    if (label) return label;
  }
  return 'Home Screens';
}

/** The service's word for what is next, as the page's three steps. Set-up is this hub's own job, so nothing is left on the website. */
export function linkedStepFrom(next: 'subscribe' | 'chooseAddress' | 'setUp' | 'other' | null): LinkedStep {
  if (next === 'other') return 'updateNeeded';
  return next === 'subscribe' || next === 'chooseAddress' ? next : 'ready';
}
