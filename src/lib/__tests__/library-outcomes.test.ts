import { describe, expect, it } from 'vitest';
import {
  applyLibraryRewrite,
  keptReasons,
  lastPictureUse,
  movedFilesMap,
  neighbourAfterRemoval,
  planLibraryDelete,
  renamedFolderMap,
} from '../library-outcomes';
import type { MediaUse } from '../media-usage';

const slideshow = (configPath: string, name = 'Kitchen'): MediaUse => ({ kind: 'slideshow', name, configPath });
const screen = (configPath: string, name = 'Hall'): MediaUse => ({ kind: 'screen', name, configPath });

/** A config naming one library file every way a saved config can. */
const config = () => ({
  screens: [
    { id: 's1', backgroundImage: 'lake.jpg' },
    { id: 's2', backgroundImage: '/api/backgrounds/serve?file=trips%2Flake.jpg&v=3' },
    { id: 's3', modules: [{ type: 'fullscreen-photo', config: { photoSource: { kind: 'library', folder: 'trips' } } }] },
    { id: 's4', modules: [{ type: 'fullscreen-photo', config: { photoSource: { kind: 'library', folder: 'trips/2024' } } }] },
    { id: 's5', modules: [{ type: 'fullscreen-photo', config: { photoSource: { kind: 'library', folder: 'trips-2024' } } }] },
    { id: 's6', backgroundImage: 'trips-2024/lake.jpg' },
  ],
});

describe('applyLibraryRewrite', () => {
  it('follows a moved file in every form it was written, and leaves folders alone', () => {
    const next = applyLibraryRewrite(config(), movedFilesMap([
      { from: 'lake.jpg', to: 'nature/lake.jpg' },
      { from: 'trips/lake.jpg', to: 'lake.jpg' },
    ]));
    expect(next.screens[0].backgroundImage).toBe('nature/lake.jpg');
    // A serve URL stays a serve URL and keeps what came after the file.
    expect(next.screens[1].backgroundImage).toBe('/api/backgrounds/serve?file=lake.jpg&v=3');
    expect(next.screens[2]).toEqual(config().screens[2]);
    expect(next.screens[5].backgroundImage).toBe('trips-2024/lake.jpg');
  });

  it('follows a renamed folder: its files, a slideshow playing it and one playing a folder inside it', () => {
    const next = applyLibraryRewrite(config(), renamedFolderMap('trips', 'holidays'));
    expect(next.screens[0].backgroundImage).toBe('lake.jpg');
    expect(next.screens[1].backgroundImage).toBe('/api/backgrounds/serve?file=holidays%2Flake.jpg&v=3');
    expect(next.screens[2].modules![0].config.photoSource.folder).toBe('holidays');
    expect(next.screens[3].modules![0].config.photoSource.folder).toBe('holidays/2024');
  });

  it('leaves a folder alone that only starts with the renamed one\'s letters', () => {
    const next = applyLibraryRewrite(config(), renamedFolderMap('trips', 'holidays'));
    expect(next.screens[4].modules![0].config.photoSource.folder).toBe('trips-2024');
    expect(next.screens[5].backgroundImage).toBe('trips-2024/lake.jpg');
  });

  it('hands back the very same config when nothing in it moved', () => {
    const before = config();
    expect(applyLibraryRewrite(before, movedFilesMap([{ from: 'other.jpg', to: 'nature/other.jpg' }]))).toBe(before);
    expect(applyLibraryRewrite(before, movedFilesMap([]))).toBe(before);
    expect(applyLibraryRewrite(before, renamedFolderMap('nature', 'outdoors'))).toBe(before);
  });

  it('does not change the config it was given', () => {
    const before = config();
    applyLibraryRewrite(before, renamedFolderMap('trips', 'holidays'));
    expect(before).toEqual(config());
  });
});

describe('path maps', () => {
  it('a file move names only the files that moved', () => {
    const map = movedFilesMap([{ from: 'a.jpg', to: 'x/a.jpg' }]);
    expect(map.file('a.jpg')).toBe('x/a.jpg');
    expect(map.file('b.jpg')).toBeNull();
    expect(map.folder('x')).toBeNull();
  });

  it('a folder rename maps the folder, what is under it, and nothing else', () => {
    const map = renamedFolderMap('a', 'b');
    expect(map.folder('a')).toBe('b');
    expect(map.folder('a/inner')).toBe('b/inner');
    expect(map.folder('ab')).toBeNull();
    expect(map.folder('')).toBeNull();
    expect(map.file('a/one.jpg')).toBe('b/one.jpg');
    expect(map.file('a/inner/two.jpg')).toBe('b/inner/two.jpg');
    expect(map.file('ab/one.jpg')).toBeNull();
    // A file is never the folder itself.
    expect(map.file('a')).toBeNull();
  });
});

describe('keptReasons', () => {
  it('counts a file with a slideshow among its blocking uses as that slideshow\'s last picture', () => {
    const kitchen = slideshow('screens[0].modules[0].config.photoSource.folder');
    expect(keptReasons([[kitchen]])).toEqual({ lastUses: [kitchen], alone: 0 });
  });

  it('counts a file with no slideshow among them as used on its own', () => {
    expect(keptReasons([[screen('screens[1].backgroundImage')]])).toEqual({ lastUses: [], alone: 1 });
  });

  it('tells a mixed batch apart file by file, one slideshow per file', () => {
    const kitchen = slideshow('a');
    const den = slideshow('b', 'Den');
    const result = keptReasons([[kitchen, den], [screen('c')], [screen('d'), den], [screen('e')]]);
    // A file held as a last picture is said once, under the first slideshow found.
    expect(result.lastUses).toEqual([kitchen, den]);
    expect(result.alone).toBe(2);
  });

  it('says nothing was kept for an empty list', () => {
    expect(keptReasons([])).toEqual({ lastUses: [], alone: 0 });
  });

  it('lastPictureUse finds the slideshow wherever it sits in the list', () => {
    const den = slideshow('b', 'Den');
    expect(lastPictureUse([screen('c'), den])).toBe(den);
    expect(lastPictureUse([screen('c')])).toBeUndefined();
  });
});

describe('planLibraryDelete', () => {
  const kitchen = slideshow('screens[0].modules[0].config.photoSource.folder');
  const usage = {
    'wall/a.jpg': [kitchen],
    'wall/b.jpg': [kitchen],
    'hall.jpg': [screen('screens[1].backgroundImage')],
  };

  it('lets a slideshow picture go while another is left', () => {
    expect(planLibraryDelete(usage, ['wall/a.jpg'])).toEqual({ going: ['wall/a.jpg'], blocked: [] });
  });

  it('keeps the last picture of a slideshow when the whole folder is picked', () => {
    const plan = planLibraryDelete(usage, ['wall/a.jpg', 'wall/b.jpg']);
    expect(plan.going).toEqual(['wall/a.jpg']);
    expect(plan.blocked).toEqual([[kitchen]]);
  });

  it('keeps a picture a screen uses on its own, and lets a file nobody uses go', () => {
    const plan = planLibraryDelete(usage, ['spare.jpg', 'hall.jpg']);
    expect(plan.going).toEqual(['spare.jpg']);
    expect(plan.blocked).toEqual([usage['hall.jpg']]);
    expect(keptReasons(plan.blocked)).toEqual({ lastUses: [], alone: 1 });
  });

  it('has nothing going when everything picked must stay', () => {
    const only = { 'wall/a.jpg': [kitchen] };
    const plan = planLibraryDelete(only, ['wall/a.jpg']);
    expect(plan.going).toEqual([]);
    expect(keptReasons(plan.blocked)).toEqual({ lastUses: [kitchen], alone: 0 });
  });
});

describe('neighbourAfterRemoval', () => {
  const list = [{ path: 'a.jpg' }, { path: 'b.jpg' }, { path: 'c.jpg' }];

  it.each([
    ['a.jpg', 'b.jpg', 'the next one, from the first'],
    ['b.jpg', 'c.jpg', 'the next one, from the middle'],
    ['c.jpg', 'b.jpg', 'the one before, from the last'],
  ])('after %s shows %s (%s)', (leaving, shown) => {
    expect(neighbourAfterRemoval(list, leaving)).toBe(shown);
  });

  it('shows nothing once the only photo goes', () => {
    expect(neighbourAfterRemoval([{ path: 'a.jpg' }], 'a.jpg')).toBeNull();
  });

  it('shows nothing for a photo that is not on view', () => {
    expect(neighbourAfterRemoval(list, 'gone.jpg')).toBeNull();
    expect(neighbourAfterRemoval([], 'a.jpg')).toBeNull();
  });
});
