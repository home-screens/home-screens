import { describe, it, expect } from 'vitest';
import {
  addressWords, failureBelongsTo, hubLabel, linkedStepFrom, minutesLeft, remoteAccessBlock, remoteAccessView, turnOnSteps,
  type RemoteAccessStatus,
} from '../remote-access-view';
import { flatten, loadDict } from '@/i18n/__tests__/helpers/dict';

const OFF: RemoteAccessStatus = {
  password: 'ok',
  onlyAllowedNetworks: false,
  fromOutside: false,
  signInPausedUntil: null,
  canUpdateItself: true,
  serviceConfigured: true,
  helper: 'fetched',
  ended: null,
  linking: null,
  linked: null,
};

const LINKING: RemoteAccessStatus = {
  ...OFF,
  linking: { userCode: 'ABCD-2345', linkUrl: 'https://account.example/link?code=ABCD-2345', label: 'Kitchen', secondsLeft: 1620 },
};

type Linked = NonNullable<RemoteAccessStatus['linked']>;
type Access = Linked['access'];

const NEVER_ON: Access = {
  state: 'off', step: null, problem: null, stopped: null, everOn: false,
  link: 'notConnected', starting: false, retrying: false, linkSince: 0, lastConnectedAt: null, lastOpenedAt: null,
};
const ON: Access = { ...NEVER_ON, state: 'on', everOn: true, link: 'connected', linkSince: 1000 };

function linked(over: Partial<Linked> = {}, access: Partial<Access> = {}): RemoteAccessStatus {
  return {
    ...OFF,
    linked: {
      label: 'Kitchen', reachable: true, keyRefused: false, step: 'ready', address: 'https://smith.example', website: 'https://account.example', nextUrl: null, helperStopsOn: null,
      access: { ...NEVER_ON, ...access }, ...over,
    },
  };
}

describe('what is in the way of linking', () => {
  it('names the password first, one reason at a time', () => {
    expect(remoteAccessBlock({ password: 'none', onlyAllowedNetworks: true })).toBe('noPassword');
    expect(remoteAccessBlock({ password: 'short', onlyAllowedNetworks: true })).toBe('shortPassword');
    expect(remoteAccessBlock({ password: 'common', onlyAllowedNetworks: false })).toBe('commonPassword');
    expect(remoteAccessBlock({ password: 'unknown', onlyAllowedNetworks: false })).toBe('unknownPassword');
  });

  it('names the network rule once the password is fine', () => {
    expect(remoteAccessBlock({ password: 'ok', onlyAllowedNetworks: true })).toBe('onlyAllowedNetworks');
    expect(remoteAccessBlock({ password: 'ok', onlyAllowedNetworks: false })).toBeNull();
  });
});

describe('what the Remote access page shows', () => {
  it('off and not linked: the two buttons work', () => {
    const view = remoteAccessView(OFF);
    expect(view).toMatchObject({ body: 'intro', canStart: true, canRemove: false, needsAttention: false, notices: [] });
    expect(view.lead).toMatchObject({ tone: 'neutral', titleKey: 'settings.remoteAccessPage.lead.off.title' });
  });

  it.each([
    ['none', 'noPassword', 'setPassword', 'warning', true],
    ['short', 'shortPassword', 'changePassword', 'warning', true],
    ['common', 'commonPassword', 'changePassword', 'warning', true],
    ['unknown', 'unknownPassword', 'checkPassword', 'info', false],
  ] as const)('a password that is %s: one notice, its one button, and both start buttons greyed out', (password, id, action, tone, strong) => {
    const view = remoteAccessView({ ...OFF, password });
    expect(view.body).toBe('intro');
    expect(view.canStart).toBe(false);
    expect(view.lead).toEqual({
      tone: 'warning',
      titleKey: `settings.remoteAccessPage.lead.blocked.${password === 'unknown' ? 'checkTitle' : 'title'}`,
      bodyKey: `settings.remoteAccessPage.lead.blocked.${id}`,
    });
    expect(view.notices).toEqual([{
      id, tone, action, actionStrong: strong,
      titleKey: `settings.remoteAccessPage.notices.${id}.title`,
      bodyKey: `settings.remoteAccessPage.notices.${id}.body`,
    }]);
    // A family that never asked for remote access is not nagged about its password.
    expect(view.needsAttention).toBe(false);
  });

  it('"Only allow these networks" on: sends them to Security', () => {
    const view = remoteAccessView({ ...OFF, onlyAllowedNetworks: true });
    expect(view.canStart).toBe(false);
    expect(view.notices.map((n) => [n.id, n.action])).toEqual([['onlyAllowedNetworks', 'openSecurity']]);
  });

  it('while blocked, says the one thing to do and nothing about an old code', () => {
    const view = remoteAccessView({ ...OFF, password: 'none', ended: 'expired', serviceConfigured: false });
    expect(view.notices.map((n) => n.id)).toEqual(['noPassword']);
  });

  it('linking: the code, with nothing to start and nothing to remove', () => {
    const view = remoteAccessView(LINKING);
    expect(view).toMatchObject({ body: 'code', canStart: false, canRemove: false, notices: [], needsAttention: false });
    expect(view.lead.tone).toBe('info');
  });

  it('the code ran out: a notice with "Make a new code" as the one thing to do', () => {
    const view = remoteAccessView({ ...OFF, ended: 'expired' });
    expect(view.body).toBe('intro');
    expect(view.canStart).toBe(true);
    expect(view.notices).toMatchObject([{ id: 'expired', tone: 'warning', action: 'newCode', actionStrong: true }]);
  });

  it('the link was refused: a red notice whose button is a plain one', () => {
    const view = remoteAccessView({ ...OFF, ended: 'refused' });
    expect(view.notices).toMatchObject([{ id: 'refused', tone: 'danger', action: 'newCode', actionStrong: false }]);
  });

  it('unlinked on the website: says so, and linking can start again', () => {
    const view = remoteAccessView({ ...OFF, ended: 'unlinkedElsewhere' });
    expect(view.notices).toMatchObject([{ id: 'unlinkedElsewhere', tone: 'info', action: null }]);
    expect(view.canStart).toBe(true);
  });

  it('no service address: says the service cannot be reached and starts nothing', () => {
    const view = remoteAccessView({ ...OFF, serviceConfigured: false, ended: 'expired' });
    expect(view.canStart).toBe(false);
    expect(view.notices.map((n) => [n.id, n.action])).toEqual([['serviceUnreachable', null], ['expired', null]]);
  });

  it('read from outside the home: nothing can be started, cancelled or removed', () => {
    expect(remoteAccessView({ ...OFF, fromOutside: true })).toMatchObject({ canStart: false, canRemove: false });
    expect(remoteAccessView({ ...OFF, fromOutside: true, ended: 'expired' }).notices).toMatchObject([{ id: 'expired', action: null }]);
    expect(remoteAccessView({ ...linked(), fromOutside: true }).canRemove).toBe(false);
  });

  it('linked, with the address still to choose on the website', () => {
    const view = remoteAccessView(linked({ step: 'chooseAddress', address: null }));
    expect(view).toMatchObject({ body: 'chooseAddress', canStart: false, canRemove: true, needsAttention: false });
    expect(view.lead).toEqual({
      tone: 'info',
      titleKey: 'settings.remoteAccessPage.lead.linked.title',
      bodyKey: 'settings.remoteAccessPage.lead.linked.chooseAddress',
    });
  });

  it('linked, with nothing left to do on the website', () => {
    const view = remoteAccessView(linked());
    expect(view).toMatchObject({ body: 'ready', canRemove: true, canTurnOn: true, canTurnOff: false, needsAttention: false, notices: [] });
    // Blue, not green: the address does not open until it is turned on here.
    expect(view.lead.tone).toBe('info');
  });

  it('linked, and the subscription has ended', () => {
    const view = remoteAccessView(linked({ step: 'subscribe' }));
    expect(view).toMatchObject({ body: 'ended', canRemove: true, needsAttention: false });
    expect(view.lead).toMatchObject({ tone: 'neutral', titleKey: 'settings.remoteAccessPage.lead.ended.title' });
  });

  it('linked, and the service cannot be reached: amber, a notice, and a count on the sidebar row', () => {
    const view = remoteAccessView(linked({ reachable: false }));
    // What the service said last still shows under the notice.
    expect(view.body).toBe('ready');
    expect(view.lead).toMatchObject({ tone: 'warning', titleKey: 'settings.remoteAccessPage.lead.unreachable.title' });
    expect(view.notices.map((n) => n.id)).toEqual(['serviceUnreachable']);
    expect(view.needsAttention).toBe(true);
    expect(view.canRemove).toBe(true);
    // Turning on for the first time needs the service.
    expect(view.canTurnOn).toBe(false);
  });

  it('linked, and the service has not answered since the hub started', () => {
    const view = remoteAccessView(linked({ reachable: false, step: null, address: null }));
    expect(view.body).toBe('waiting');
    expect(view.lead.tone).toBe('warning');
  });

  it('linked, and the password was taken off afterwards: the same one thing to do, and a count', () => {
    const view = remoteAccessView({ ...linked(), password: 'none' });
    expect(view.notices.map((n) => n.id)).toEqual(['noPassword']);
    expect(view.needsAttention).toBe(true);
  });

  it('never names a sentence the English dictionary does not have', () => {
    const words = flatten(loadDict('en-US', 'editor')!);
    const statuses: RemoteAccessStatus[] = [
      OFF, LINKING, linked(), linked({ step: 'chooseAddress' }), linked({ step: 'subscribe' }), linked({ reachable: false, step: null }),
      { ...OFF, serviceConfigured: false },
      ...(['none', 'short', 'common', 'unknown'] as const).map((password) => ({ ...OFF, password })),
      { ...OFF, onlyAllowedNetworks: true },
      ...(['expired', 'refused', 'unlinkedElsewhere'] as const).map((ended) => ({ ...OFF, ended })),
      { ...OFF, helper: 'none' }, { ...linked(), helper: 'none' },
      linked({}, { state: 'settingUp', step: 'fetch' }),
      ...PROBLEMS.map((problem) => linked({}, { state: 'failed', step: 'start', problem })),
      ...[true, false].flatMap((canUpdateItself) => [
        { ...linked({}, { state: 'failed', step: 'setUp', problem: 'updateNeeded' }), canUpdateItself },
        { ...linked({ step: 'updateNeeded' }), canUpdateItself },
      ]),
      linked({ keyRefused: true }),
      linked({}, ON), linked({}, { ...ON, link: 'reconnecting' }),
      linked({}, { everOn: true }),
      ...STOPS.map((stopped) => linked({}, { everOn: true, stopped })),
      ...STOPS.map((stopped) => ({ ...linked({}, { everOn: true, stopped }), onlyAllowedNetworks: true })),
      ...STOPS.map((stopped) => ({ ...linked({}, { everOn: true, stopped }), password: 'short' as const })),
      ...STOPS.map((stopped) => linked({ reachable: false }, { everOn: true, stopped })),
      ...STOPS.map((stopped) => linked({ reachable: false, step: null }, { stopped })),
    ];
    expect(words['settings.remoteAccessPage.steps.retrying']).toEqual(expect.any(String));
    // Every state a step can be listed in has its words too.
    for (const step of ['setUp', 'fetch', 'check', 'start', 'try']) {
      for (const form of ['name', 'done']) expect(words[`settings.remoteAccessPage.steps.${step}.${form}`], `${step}.${form}`).toEqual(expect.any(String));
    }
    for (const status of statuses) {
      const view = remoteAccessView(status);
      for (const key of [view.lead.titleKey, view.lead.bodyKey, ...view.notices.flatMap((n) => [n.titleKey, n.bodyKey])]) {
        expect(words[key], key).toEqual(expect.any(String));
      }
    }
  });
});

const PROBLEMS = ['unreachable', 'tooMany', 'busy', 'doorMoved', 'noAddress', 'download', 'notReal', 'storage', 'doorTaken', 'wontRun', 'notConnected', 'notAnswering'] as const;
const STOPS = ['password', 'networks', 'subscription', 'closedByService', 'badRouting'] as const;

describe('what the page shows once the hub is linked and the website is done', () => {
  it('a computer with no helper: says so, offers nothing to turn on, and still lets the link be removed', () => {
    const view = remoteAccessView({ ...linked(), helper: 'none' });
    expect(view).toMatchObject({ body: 'cannotRun', canTurnOn: false, canTurnOff: false, canRemove: true, needsAttention: false });
    expect(view.lead.titleKey).toBe('settings.remoteAccessPage.lead.cannotRun.title');
    // No address to choose and no password to mend there, only a subscription that ran out.
    const noAddress = remoteAccessView({ ...linked({ step: 'chooseAddress' }), helper: 'none', password: 'short' });
    expect(noAddress).toMatchObject({ body: 'cannotRun', notices: [], needsAttention: false });
    expect(remoteAccessView({ ...linked({ step: 'subscribe' }), helper: 'none' }).body).toBe('ended');
  });

  it('a computer with no helper, not linked: it can still link, for backup storage, whatever the password is', () => {
    const view = remoteAccessView({ ...OFF, helper: 'none' });
    expect(view).toMatchObject({ body: 'intro', canStart: true, notices: [] });
    expect(remoteAccessView({ ...OFF, helper: 'none', password: 'unknown' }).canStart).toBe(true);
    expect(remoteAccessView({ ...OFF, helper: 'none', fromOutside: true }).canStart).toBe(false);
    expect(view.lead.titleKey).toBe('settings.remoteAccessPage.lead.cannotRun.title');
  });

  it('turning on: the steps, with only a way to cancel', () => {
    const view = remoteAccessView(linked({}, { state: 'settingUp', step: 'check' }));
    expect(view).toMatchObject({ body: 'settingUp', canTurnOn: false, canTurnOff: true, canRemove: true, needsAttention: false, notices: [] });
    expect(view.lead).toMatchObject({ tone: 'info', titleKey: 'settings.remoteAccessPage.lead.settingUp.title' });
  });

  it.each(PROBLEMS)('a step failed (%s): one notice with "Try again", and a count', (problem) => {
    const view = remoteAccessView(linked({}, { state: 'failed', step: 'fetch', problem }));
    expect(view).toMatchObject({ body: 'failed', canTurnOn: true, canTurnOff: true, needsAttention: true });
    expect(view.lead.tone).toBe('warning');
    const said = problem === 'noAddress' ? 'unreachable' : problem;
    expect(view.notices).toMatchObject([{ id: `failed-${said}`, action: 'tryAgain', tone: problem === 'notReal' ? 'danger' : 'warning' }]);
  });

  it('a step failed because this Home Screens needs an update: the update is the button, not "Try again"', () => {
    const status = linked({}, { state: 'failed', step: 'setUp', problem: 'updateNeeded' });
    expect(remoteAccessView(status).notices).toMatchObject([{
      id: 'failed-updateNeeded', action: 'openUpdates',
      titleKey: 'settings.remoteAccessPage.notices.updateNeeded.title', bodyKey: 'settings.remoteAccessPage.notices.updateNeeded.body',
    }]);
    // Where the newer copy is fetched outside the app there is no button, and the words say how.
    expect(remoteAccessView({ ...status, canUpdateItself: false }).notices).toMatchObject([{
      id: 'failed-updateNeeded', action: null, bodyKey: 'settings.remoteAccessPage.notices.updateNeeded.bodyElsewhere',
    }]);
  });

  it('a step the service names that this release has never heard of: says to update, and offers no turning on for an address never yet open', () => {
    const never = remoteAccessView(linked({ step: 'updateNeeded' }));
    expect(never).toMatchObject({ canTurnOn: false, needsAttention: true });
    expect(never.notices).toMatchObject([{ id: 'updateNeeded', action: 'openUpdates' }]);
    // An address that is open stays open, and says the same.
    const on = remoteAccessView(linked({ step: 'updateNeeded' }, ON));
    expect(on).toMatchObject({ body: 'on', canTurnOff: true, needsAttention: true });
    expect(on.notices).toMatchObject([{ id: 'updateNeeded' }]);
  });

  it('a key the service says it does not know: says so in place of everything else, with only the ways out', () => {
    const LEAD = 'settings.remoteAccessPage.lead.keyRefused';
    // An address that was open, or on its way, opens again by itself: that can be turned off.
    for (const access of [ON, { ...NEVER_ON, state: 'settingUp' as const }, { ...NEVER_ON, state: 'failed' as const, step: 'setUp' as const, problem: 'unreachable' as const }]) {
      const view = remoteAccessView(linked({ keyRefused: true, helperStopsOn: '2027-02-02' }, access));
      expect(view).toMatchObject({ body: 'waiting', notices: [], canTurnOn: false, canTurnOff: true, canRemove: true, needsAttention: true });
      expect(view.lead).toEqual({ tone: 'warning', titleKey: `${LEAD}.title`, bodyKey: `${LEAD}.body` });
    }
    // One that is off stays closed, and the page says that.
    const closed = remoteAccessView(linked({ keyRefused: true }, NEVER_ON));
    expect(closed).toMatchObject({ body: 'waiting', canTurnOn: false, canTurnOff: false, canRemove: true, needsAttention: true });
    expect(closed.lead.bodyKey).toBe(`${LEAD}.bodyClosed`);
    // Somebody away from home changes nothing.
    expect(remoteAccessView({ ...linked({ keyRefused: true }, ON), fromOutside: true })).toMatchObject({ canRemove: false, canTurnOff: false });
  });

  it('a step failed, read from outside: no "Try again"', () => {
    const view = remoteAccessView({ ...linked({}, { state: 'failed', step: 'fetch', problem: 'download' }), fromOutside: true });
    expect(view.notices).toMatchObject([{ id: 'failed-download', action: null }]);
    expect(view).toMatchObject({ canTurnOn: false, canTurnOff: false, canRemove: false });
  });

  it('on and connected: green, nothing to do', () => {
    const view = remoteAccessView(linked({}, ON));
    expect(view).toMatchObject({ body: 'on', canTurnOn: false, canTurnOff: true, canRemove: true, needsAttention: false, notices: [] });
    expect(view.lead).toEqual({ tone: 'success', titleKey: 'settings.remoteAccessPage.lead.on.title', bodyKey: 'settings.remoteAccessPage.lead.on.body' });
  });

  it.each(['reconnecting', 'notConnected'] as const)('on but %s: amber, says it is trying by itself, and a count', (link) => {
    const view = remoteAccessView(linked({}, { ...ON, link }));
    expect(view).toMatchObject({ body: 'on', needsAttention: true, canTurnOff: true });
    expect(view.lead).toMatchObject({ tone: 'warning', titleKey: 'settings.remoteAccessPage.lead.on.notConnectedTitle' });
    expect(view.notices.map((n) => n.id)).toEqual(['notConnected']);
  });

  it('on, with signing in from outside paused: amber, one notice with a plain way to the password, and a count', () => {
    const view = remoteAccessView({ ...linked({}, ON), signInPausedUntil: 1_800_000 });
    // Still on: the switch and everything else are as they were.
    expect(view).toMatchObject({ body: 'on', needsAttention: true, canTurnOff: true, canTurnOn: false, canRemove: true });
    expect(view.lead).toEqual({ tone: 'warning', titleKey: 'settings.remoteAccessPage.lead.on.pausedTitle', bodyKey: 'settings.remoteAccessPage.lead.on.pausedBody' });
    expect(view.notices).toEqual([{
      id: 'signInPaused', tone: 'warning', action: 'changePassword', actionStrong: false,
      titleKey: 'settings.remoteAccessPage.notices.signInPaused.title', bodyKey: 'settings.remoteAccessPage.notices.signInPaused.body',
    }]);
  });

  it('the pause over: green again, with nothing left to say', () => {
    const view = remoteAccessView({ ...linked({}, ON), signInPausedUntil: null });
    expect(view).toMatchObject({ body: 'on', needsAttention: false, notices: [] });
    expect(view.lead.tone).toBe('success');
  });

  it('paused and read from outside: the same notice, for somebody who is already signed in', () => {
    const view = remoteAccessView({ ...linked({}, ON), signInPausedUntil: 1_800_000, fromOutside: true });
    expect(view.notices.map((n) => n.id)).toEqual(['signInPaused']);
    expect(view.lead.titleKey).toBe('settings.remoteAccessPage.lead.on.pausedTitle');
    expect(view).toMatchObject({ needsAttention: true, canTurnOff: false });
  });

  it('paused while the address cannot be reached: the line comes first, and both are said', () => {
    const view = remoteAccessView({ ...linked({}, { ...ON, link: 'reconnecting' }), signInPausedUntil: 1_800_000 });
    expect(view.lead.titleKey).toBe('settings.remoteAccessPage.lead.on.notConnectedTitle');
    expect(view.notices.map((n) => n.id)).toEqual(['notConnected', 'signInPaused']);
  });

  it.each([
    ['off', { ...NEVER_ON, everOn: true }],
    ['setting up', { ...NEVER_ON, state: 'settingUp', step: 'start' }],
  ] as const)('a pause is not spoken of while remote access is %s: the address is closed to everybody then', (_name, access) => {
    const view = remoteAccessView({ ...linked({}, access), signInPausedUntil: 1_800_000 });
    expect(view.notices.map((n) => n.id)).not.toContain('signInPaused');
    expect(view.needsAttention).toBe(false);
  });

  it('on and only just started: calm, with no notice and no count, since it is on its way', () => {
    const view = remoteAccessView(linked({}, { ...ON, link: 'reconnecting', starting: true }));
    expect(view).toMatchObject({ body: 'on', needsAttention: false, notices: [] });
    expect(view.lead).toMatchObject({ tone: 'success', titleKey: 'settings.remoteAccessPage.lead.on.title' });
  });

  it('on, and the service cannot be asked: nothing to say, since the address works without it', () => {
    const view = remoteAccessView(linked({ reachable: false }, ON));
    expect(view).toMatchObject({ body: 'on', needsAttention: false, notices: [] });
    expect(view.lead.tone).toBe('success');
  });

  it('turned off by a grown-up: the switch works, with nothing to explain', () => {
    const view = remoteAccessView(linked({}, { everOn: true }));
    expect(view).toMatchObject({ body: 'off', canTurnOn: true, canTurnOff: false, needsAttention: false, notices: [] });
    expect(view.lead).toEqual({ tone: 'neutral', titleKey: 'settings.remoteAccessPage.lead.off.title', bodyKey: 'settings.remoteAccessPage.lead.off.paused' });
    // The service is not needed to open an address that has worked before.
    expect(remoteAccessView(linked({ reachable: false }, { everOn: true }))).toMatchObject({ canTurnOn: true, notices: [] });
  });

  it('turned itself off for "Only allow these networks": says why, sends them to Security, and the switch is greyed out', () => {
    const view = remoteAccessView({ ...linked({}, { everOn: true, stopped: 'networks' }), onlyAllowedNetworks: true });
    expect(view).toMatchObject({ body: 'off', canTurnOn: false, needsAttention: true });
    expect(view.lead).toMatchObject({ tone: 'warning', bodyKey: 'settings.remoteAccessPage.lead.stopped.networks' });
    // One notice, not two saying the same thing.
    expect(view.notices).toMatchObject([{ id: 'onlyAllowedNetworks', action: 'openSecurity' }]);
  });

  it('turned itself off for the password: the password notice, then once it is fixed the note that it is safe to turn back on', () => {
    const weak = remoteAccessView({ ...linked({}, { everOn: true, stopped: 'password' }), password: 'short' });
    expect(weak.notices).toMatchObject([{ id: 'shortPassword', action: 'changePassword' }]);
    expect(weak.canTurnOn).toBe(false);
    const fixed = remoteAccessView(linked({}, { everOn: true, stopped: 'password' }));
    expect(fixed.notices).toMatchObject([{ id: 'stopped-password', action: null }]);
    expect(fixed).toMatchObject({ body: 'off', canTurnOn: true, needsAttention: true });
  });

  it('stops saying the password is too weak once it has been changed for a good one', () => {
    const fixed = remoteAccessView(linked({}, { everOn: true, stopped: 'password' }));
    expect(fixed.lead).toEqual({ tone: 'warning', titleKey: 'settings.remoteAccessPage.lead.off.title', bodyKey: 'settings.remoteAccessPage.lead.stopped.sorted' });
    // While it is still weak, it goes on saying so.
    const weak = remoteAccessView({ ...linked({}, { everOn: true, stopped: 'password' }), password: 'common' });
    expect(weak.lead.bodyKey).toBe('settings.remoteAccessPage.lead.stopped.password');
  });

  it('names what is in the way now, not what was: stopped for the password, with "Only allow these networks" on since', () => {
    const view = remoteAccessView({ ...linked({}, { everOn: true, stopped: 'password' }), onlyAllowedNetworks: true });
    expect(view.lead.bodyKey).toBe('settings.remoteAccessPage.lead.blocked.onlyAllowedNetworks');
    // One notice, saying the one thing to do. Not the note that it can be turned back on, which it cannot.
    expect(view.notices).toMatchObject([{ id: 'onlyAllowedNetworks', action: 'openSecurity' }]);
    expect(view.canTurnOn).toBe(false);
    // And the other way round: stopped for the networks, the switch off again, the password weak since.
    const other = remoteAccessView({ ...linked({}, { everOn: true, stopped: 'networks' }), password: 'short' });
    expect(other.lead.bodyKey).toBe('settings.remoteAccessPage.lead.blocked.shortPassword');
    expect(other.notices).toMatchObject([{ id: 'shortPassword' }]);
  });

  it('says "Only allow these networks" is off again only when it is', () => {
    const fixed = remoteAccessView(linked({}, { everOn: true, stopped: 'networks' }));
    expect(fixed.lead.bodyKey).toBe('settings.remoteAccessPage.lead.stopped.sorted');
    expect(fixed.notices).toMatchObject([{ id: 'stopped-networks' }]);
    expect(fixed.canTurnOn).toBe(true);
  });

  it('does not say the family has renewed when the service cannot be asked whether they have', () => {
    const known = remoteAccessView(linked({}, { everOn: true, stopped: 'subscription' }));
    expect(known.notices).toMatchObject([{ id: 'stopped-subscription', bodyKey: 'settings.remoteAccessPage.notices.stopped-subscription.body' }]);
    expect(known.canTurnOn).toBe(true);
    const unknown = remoteAccessView(linked({ reachable: false }, { everOn: true, stopped: 'subscription' }));
    expect(unknown.notices).toMatchObject([{ id: 'stopped-subscription', bodyKey: 'settings.remoteAccessPage.notices.stopped-subscription.unknown' }]);
    expect(unknown.canTurnOn).toBe(false);
  });

  it('closed for where the helper was told to send visitors: says so in red, and it is never lost behind "can\'t reach the service"', () => {
    const view = remoteAccessView(linked({}, { stopped: 'badRouting' }));
    expect(view).toMatchObject({ body: 'off', needsAttention: true });
    expect(view.lead).toEqual({ tone: 'warning', titleKey: 'settings.remoteAccessPage.lead.off.title', bodyKey: 'settings.remoteAccessPage.lead.stopped.badRouting' });
    expect(view.notices).toMatchObject([{ id: 'stopped-badRouting', tone: 'danger', action: null }]);
    // A hub restarted since, with the service out of reach: the reason still shows.
    const later = remoteAccessView(linked({ reachable: false, step: null }, { stopped: 'badRouting' }));
    expect(later.body).toBe('off');
    expect(later.notices.map((n) => n.id)).toContain('stopped-badRouting');
    expect(later.canTurnOn).toBe(false);
  });

  it('closed by the service: says so and the switch works', () => {
    const view = remoteAccessView(linked({}, { stopped: 'closedByService' }));
    expect(view).toMatchObject({ body: 'off', canTurnOn: true });
    expect(view.notices.map((n) => n.id)).toEqual(['stopped-closedByService']);
  });

  it('the subscription ended while on: the ended page, as before', () => {
    expect(remoteAccessView(linked({ step: 'subscribe' }, { everOn: true, stopped: 'subscription' })).body).toBe('ended');
  });

  it('lists the steps a fetched helper goes through, and marks where it is', () => {
    expect(turnOnSteps('fetched', { state: 'settingUp', step: 'check' })).toEqual([
      { id: 'setUp', state: 'done' }, { id: 'fetch', state: 'done' }, { id: 'check', state: 'doing' },
      { id: 'start', state: 'waiting' }, { id: 'try', state: 'waiting' },
    ]);
    expect(turnOnSteps('fetched', { state: 'failed', step: 'fetch' }).map((s) => s.state)).toEqual(['done', 'failed', 'waiting', 'waiting', 'waiting']);
    expect(turnOnSteps('fetched', { state: 'on', step: null }).every((s) => s.state === 'done')).toBe(true);
  });

  it('leaves fetching and checking out for a helper that came with the install', () => {
    expect(turnOnSteps('provided', { state: 'settingUp', step: 'start' })).toEqual([
      { id: 'setUp', state: 'done' }, { id: 'start', state: 'doing' }, { id: 'try', state: 'waiting' },
    ]);
  });
});

describe('small rules of the page', () => {
  it('keeps the words about a removal that could not be finished until the next press, since the page moves on at once', () => {
    expect(failureBelongsTo('remove', 'on')).toBeNull();
    for (const press of ['start', 'cancel', 'on', 'off'] as const) expect(failureBelongsTo(press, 'ready')).toBe('ready');
  });

  it('counts a code down in whole minutes and never to zero', () => {
    expect(minutesLeft(1800)).toBe(30);
    expect(minutesLeft(1621)).toBe(28);
    expect(minutesLeft(61)).toBe(2);
    expect(minutesLeft(60)).toBe(1);
    expect(minutesLeft(1)).toBe(1);
    expect(minutesLeft(0)).toBe(1);
  });

  it('writes an address as a person reads it', () => {
    expect(addressWords('https://smith.example')).toBe('smith.example');
    expect(addressWords('http://smith.example/')).toBe('smith.example');
  });

  it('calls the hub by its main display, else its first display, else its name on the network', () => {
    expect(hubLabel([{ id: 'hall', name: 'Hall' }, { id: 'main', name: 'Kitchen' }], 'homescreens')).toBe('Kitchen');
    expect(hubLabel([{ id: 'hall', name: 'Hall' }], 'homescreens')).toBe('Hall');
    expect(hubLabel(undefined, 'homescreens')).toBe('homescreens');
    expect(hubLabel([], '')).toBe('Home Screens');
  });

  it('tidies the name the way the service does, so the page promises the name that appears', () => {
    expect(hubLabel([{ id: 'main', name: '  Kitchen\n<b>wall</b>  ' }], 'x')).toBe('Kitchen b wall /b');
    expect(hubLabel([{ id: 'main', name: 'K'.repeat(60) }], 'x')).toHaveLength(40);
    expect(hubLabel([{ id: 'main', name: ' \u200b ' }], 'pi')).toBe('pi');
  });

  it('reads set-up and nothing-left as ready: both leave nothing to do on the website', () => {
    expect(linkedStepFrom('subscribe')).toBe('subscribe');
    expect(linkedStepFrom('chooseAddress')).toBe('chooseAddress');
    expect(linkedStepFrom('setUp')).toBe('ready');
    expect(linkedStepFrom(null)).toBe('ready');
  });
});

describe('a helper the service says is too old', () => {
  const OLD = { helperStopsOn: '2027-02-02' };

  it('is said first on every page of a linked hub, with the way to update as its button', () => {
    for (const status of [linked(OLD), linked(OLD, ON), linked({ ...OLD, step: 'subscribe' }), linked({ ...OLD, reachable: false }, ON)]) {
      const view = remoteAccessView(status);
      expect(view.notices[0]).toMatchObject({
        id: 'helperTooOld', tone: 'warning', action: 'openUpdates',
        titleKey: 'settings.remoteAccessPage.notices.helperTooOld.title', bodyKey: 'settings.remoteAccessPage.notices.helperTooOld.body',
      });
      expect(view.needsAttention).toBe(true);
      // Nothing else on the page changes: it keeps working until the day named.
      const { notices, needsAttention: _count, ...rest } = view;
      const { notices: plain, needsAttention: _plainCount, ...plainRest } = remoteAccessView({ ...status, linked: { ...status.linked!, helperStopsOn: null } });
      expect(rest).toEqual(plainRest);
      expect(notices.slice(1)).toEqual(plain);
    }
  });

  it('has no button, and other words, on an install that cannot update itself', () => {
    const view = remoteAccessView({ ...linked(OLD, ON), canUpdateItself: false });
    expect(view.notices[0]).toMatchObject({ id: 'helperTooOld', action: null, bodyKey: 'settings.remoteAccessPage.notices.helperTooOld.bodyElsewhere' });
  });

  it('asks for a newer cloudflared where somebody installed that themselves, and for a newer Home Screens where the image carries it', () => {
    const own = remoteAccessView({ ...linked(OLD, ON), helper: 'provided' });
    expect(own.notices[0]).toMatchObject({
      id: 'helperTooOld', tone: 'warning', action: null,
      titleKey: 'settings.remoteAccessPage.notices.helperTooOld.ownTitle', bodyKey: 'settings.remoteAccessPage.notices.helperTooOld.ownBody',
    });
    expect(own.needsAttention).toBe(true);
    const image = remoteAccessView({ ...linked(OLD, ON), helper: 'provided', canUpdateItself: false });
    expect(image.notices[0]).toMatchObject({ action: null, bodyKey: 'settings.remoteAccessPage.notices.helperTooOld.bodyElsewhere' });
  });

  it('says nothing while the helper is new enough', () => {
    expect(remoteAccessView(linked({}, ON)).notices).toEqual([]);
  });
});

describe('the time signing in starts again, in Spanish', () => {
  // Spanish says "a la 1:05" and "a las 13:05": the page passes the hour as
  // `count`, and each sentence with the time in it keeps a form for one o'clock.
  it.each([
    ['lead.on.pausedBody'],
    ['notices.signInPaused.body'],
    ['rows.signInPaused'],
  ])('%s has an article for one o\'clock and one for every other hour', async (key) => {
    const { default: es } = await import('@/translations/es-ES/editor.json');
    const forms = key.split('.').reduce<unknown>((at, part) => (at as Record<string, unknown>)[part], es.settings.remoteAccessPage) as { one: string; other: string };
    expect(forms.one).toMatch(/\bla \{time\}/);
    expect(forms.other).toMatch(/\blas \{time\}/);
    expect(forms.one.replace(/\bla \{time\}/, 'las {time}')).toBe(forms.other);
  });
});

describe('the time signing in starts again, in Portuguese', () => {
  // Portuguese says "à 1:05" and "às 13:05", and midnight takes "à" as well.
  it('has a form for one o\'clock and one for the later hours', async () => {
    const { default: pt } = await import('@/translations/pt-BR/editor.json');
    const forms = pt.settings.remoteAccessPage.lead.on.pausedBody;
    expect(forms.one).toMatch(/ à \{time\}/);
    expect(forms.other).toMatch(/ às \{time\}/);
    expect(forms.one.replace(' à {time}', ' às {time}')).toBe(forms.other);
    expect(new Intl.PluralRules('pt-BR').select(0)).toBe('one');
  });
});
