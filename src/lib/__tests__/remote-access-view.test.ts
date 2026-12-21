import { describe, it, expect } from 'vitest';
import {
  addressWords, hubLabel, linkedStepFrom, minutesLeft, remoteAccessBlock, remoteAccessView,
  type RemoteAccessStatus,
} from '../remote-access-view';
import { flatten, loadDict } from '@/i18n/__tests__/helpers/dict';

const OFF: RemoteAccessStatus = {
  password: 'ok',
  onlyAllowedNetworks: false,
  fromOutside: false,
  serviceConfigured: true,
  ended: null,
  linking: null,
  linked: null,
};

const LINKING: RemoteAccessStatus = {
  ...OFF,
  linking: { userCode: 'ABCD-2345', linkUrl: 'https://account.example/link?code=ABCD-2345', label: 'Kitchen', secondsLeft: 1620 },
};

function linked(over: Partial<NonNullable<RemoteAccessStatus['linked']>> = {}): RemoteAccessStatus {
  return {
    ...OFF,
    linked: { label: 'Kitchen', reachable: true, step: 'ready', address: 'https://smith.example', website: 'https://account.example', ...over },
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
    ['unknown', 'unknownPassword', 'signOut', 'info', false],
  ] as const)('a password that is %s: one notice, its one button, and both start buttons greyed out', (password, id, action, tone, strong) => {
    const view = remoteAccessView({ ...OFF, password });
    expect(view.body).toBe('intro');
    expect(view.canStart).toBe(false);
    expect(view.lead).toEqual({
      tone: 'warning',
      titleKey: 'settings.remoteAccessPage.lead.blocked.title',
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
    expect(view).toMatchObject({ body: 'ready', canRemove: true, needsAttention: false, notices: [] });
    // Blue, not green: the address does not open until the hub has set itself up.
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
    ];
    for (const status of statuses) {
      const view = remoteAccessView(status);
      for (const key of [view.lead.titleKey, view.lead.bodyKey, ...view.notices.flatMap((n) => [n.titleKey, n.bodyKey])]) {
        expect(words[key], key).toEqual(expect.any(String));
      }
    }
  });
});

describe('small rules of the page', () => {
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
