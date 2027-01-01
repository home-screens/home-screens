import { afterEach, describe, expect, it } from 'vitest';
import { moduleOfferFacts } from '../module-offer-facts';
import { forgetModuleManifestForTests, setModuleManifestForTests } from '../module-manifest-file';
import { layoutCardsLeftOut } from '../layout-export';
import { moduleOffered, familyPageOffered } from '../module-manifest';

afterEach(() => forgetModuleManifestForTests());

describe('what the Status page says about the modules file', () => {
  it('says nothing on a hub without one', () => {
    setModuleManifestForTests(null);
    expect(moduleOfferFacts()).toEqual({});
  });

  it('names the modules and services that are off, a module whose service is off included', () => {
    setModuleManifestForTests({ modules: { mode: 'except', names: ['dad-joke'] }, sources: { mode: 'except', names: ['espn'] } });
    const { moduleOffer } = moduleOfferFacts();
    expect(moduleOffer?.from).toBe('data');
    expect(moduleOffer?.modulesOff).toEqual(expect.arrayContaining(['dad-joke', 'sports', 'standings']));
    expect(moduleOffer?.modulesOff).not.toContain('clock');
    expect(moduleOffer?.sourcesOff).toEqual(['ESPN']);
    expect(moduleOffer?.error).toBeNull();
  });
});

describe('cards a layout loses on the way in', () => {
  const manifest = { modules: { mode: 'except' as const, names: ['chore-chart'] } };
  const layout = { screens: [
    { modules: [{ type: 'clock' }, { type: 'chore-chart' }] },
    { modules: [{ type: 'chore-chart' }] },
  ] } as never;

  it('counts the cards of modules that are off', () => {
    expect(layoutCardsLeftOut(layout, (type) => moduleOffered(manifest, type))).toBe(2);
    expect(layoutCardsLeftOut(layout, () => true)).toBe(0);
  });
});

describe('family pages', () => {
  it('go when every module that shows them is off, and stay while one is left', () => {
    expect(familyPageOffered({ modules: { mode: 'except', names: ['chore-chart'] } }, 'chores')).toBe(true);
    expect(familyPageOffered({ modules: { mode: 'except', names: ['chore-chart', 'fullscreen-chore-chart'] } }, 'chores')).toBe(false);
    expect(familyPageOffered({ modules: { mode: 'except', names: ['notes'] } }, 'notes')).toBe(false);
    expect(familyPageOffered({ modules: { mode: 'except', names: ['todo'] } }, 'lists')).toBe(false);
    expect(familyPageOffered(null, 'lists')).toBe(true);
  });
});
