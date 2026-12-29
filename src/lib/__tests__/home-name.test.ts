import { describe, it, expect } from 'vitest';
import { homeNameOf, keepHomeName, withHomeName } from '../home-name';
import type { ScreenConfiguration } from '@/types/config';

const MAIN = { id: 'main', name: 'Main display' };

function home(homeName: string | undefined, displays?: { id: string; name: string }[]): ScreenConfiguration {
  return { version: 1, screens: [], settings: { ...(homeName === undefined ? {} : { homeName }) }, ...(displays ? { displays } : {}) } as unknown as ScreenConfiguration;
}

describe('what a Home Screens is called', () => {
  it('says the name the family gave it, whatever its displays are called', () => {
    expect(homeNameOf(home('The Smiths', [MAIN]), 'pi')).toBe('The Smiths');
    expect(homeNameOf(home('The Smiths'), 'pi')).toBe('The Smiths');
  });

  it('with no name of its own, goes by its main display and then the computer', () => {
    expect(homeNameOf(home(undefined, [{ id: 'hall', name: 'Hall' }, { id: 'main', name: 'Kitchen' }]), 'pi')).toBe('Kitchen');
    expect(homeNameOf(home(undefined), 'pi')).toBe('pi');
    expect(homeNameOf(home('  \u200b '), 'pi')).toBe('pi');
    expect(homeNameOf({}, '')).toBe('Home Screens');
  });

  it('tidies a name it was given the way it tidies any other', () => {
    expect(homeNameOf(home('  The\n<b>Smiths</b> '), 'pi')).toBe('The b Smiths /b');
    expect(homeNameOf(home('S'.repeat(60)), 'pi')).toHaveLength(40);
    expect(homeNameOf(home(7 as unknown as string), 'pi')).toBe('pi');
  });
});

describe('adding the first display', () => {
  it('writes down the name the home had, so the home is not renamed after its new main display', () => {
    const after = keepHomeName(home(undefined), home(undefined, [MAIN, { id: 'hall', name: 'Hall' }]), 'home-screens');
    expect(after.settings.homeName).toBe('home-screens');
    expect(homeNameOf(after, 'home-screens')).toBe('home-screens');
  });

  it('keeps a name the family gave before or with that save', () => {
    const named = home('The Smiths', [MAIN]);
    expect(keepHomeName(home(undefined), named, 'pi')).toBe(named);
    expect(keepHomeName(home('The Smiths'), home(undefined, [MAIN]), 'pi').settings.homeName).toBe('The Smiths');
  });

  it('writes nothing on any other save', () => {
    const second = home(undefined, [MAIN, { id: 'hall', name: 'Hall' }]);
    expect(keepHomeName(home(undefined, [MAIN]), second, 'pi')).toBe(second);
    const none = home(undefined);
    expect(keepHomeName(home(undefined), none, 'pi')).toBe(none);
    expect(keepHomeName(null, second, 'pi')).toBe(second);
  });

  it('lets a home with displays give its name up again', () => {
    const cleared = home(undefined, [MAIN]);
    expect(keepHomeName(home('The Smiths', [MAIN]), cleared, 'pi')).toBe(cleared);
    expect(homeNameOf(cleared, 'pi')).toBe('Main display');
  });
});

describe('giving the home a name', () => {
  it('keeps the name, tidied', () => {
    expect(withHomeName(home(undefined, [MAIN]), '  The\nSmiths ', 'pi').settings.homeName).toBe('The Smiths');
    expect(withHomeName(home('Old'), 'New', 'pi').settings.homeName).toBe('New');
  });

  it('takes the family\'s own name away for an empty one, or for the name it would have anyway', () => {
    for (const name of ['', '  ', 'Main display', ' Main display ', 7, null]) {
      const cleared = withHomeName(home('The Smiths', [MAIN]), name, 'pi');
      expect('homeName' in cleared.settings, String(name)).toBe(false);
      expect(homeNameOf(cleared, 'pi')).toBe('Main display');
    }
    expect(withHomeName(home('x'), 'pi', 'pi').settings.homeName).toBeUndefined();
  });

  it('answers the very same settings when nothing changes, so nothing is written', () => {
    const named = home('The Smiths', [MAIN]);
    expect(withHomeName(named, 'The Smiths', 'pi')).toBe(named);
    const unnamed = home(undefined, [MAIN]);
    expect(withHomeName(unnamed, '', 'pi')).toBe(unnamed);
    expect(withHomeName(unnamed, 'Main display', 'pi')).toBe(unnamed);
  });
});
