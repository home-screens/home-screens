import type { DefaultSubject } from './types';

// ---------------------------------------------------------------------------
// Built-in subject catalogue - sv-SE (Sweden, grundskolan)
// ---------------------------------------------------------------------------

// The codes are the ones Swedish schedules and grade sheets write (Sv, Ma,
// Idh, Hkk). NO and SO are what the younger years have on the schedule in
// place of the separate science and society subjects, and nobody spells them
// out, so the short form is the name too.
export const SV_SE_SUBJECTS: DefaultSubject[] = [
  { id: 'sv', code: 'Sv', name: 'Svenska', color: '#f26363', icon: 'book' },
  { id: 'sva', code: 'Sva', name: 'Svenska som andraspråk', color: '#f26363', icon: 'book' },
  { id: 'ma', code: 'Ma', name: 'Matematik', color: '#4f8ef7', icon: 'triangle' },
  { id: 'en', code: 'En', name: 'Engelska', color: '#f2c94c', icon: 'speech' },
  { id: 'mspr', code: 'Mspr', name: 'Moderna språk', color: '#f58b3c', icon: 'speech' },
  { id: 'sp', code: 'Sp', name: 'Spanska', color: '#f58b3c', icon: 'speech' },
  { id: 'ty', code: 'Ty', name: 'Tyska', color: '#f58b3c', icon: 'speech' },
  { id: 'fr', code: 'Fr', name: 'Franska', color: '#f58b3c', icon: 'speech' },
  { id: 'ml', code: 'Ml', name: 'Modersmål', color: '#f58b3c', icon: 'speech' },
  { id: 'no', code: 'NO', name: 'NO', color: '#2fc48d', icon: 'magnifier' },
  { id: 'bi', code: 'Bi', name: 'Biologi', color: '#43c07e', icon: 'leaf' },
  { id: 'fy', code: 'Fy', name: 'Fysik', color: '#3ab7f0', icon: 'atom' },
  { id: 'ke', code: 'Ke', name: 'Kemi', color: '#26b5a8', icon: 'flask' },
  { id: 'tk', code: 'Tk', name: 'Teknik', color: '#8ea3c0', icon: 'chip' },
  { id: 'so', code: 'SO', name: 'SO', color: '#7c8cf8', icon: 'globe' },
  { id: 'ge', code: 'Ge', name: 'Geografi', color: '#b5c23a', icon: 'globe' },
  { id: 'hi', code: 'Hi', name: 'Historia', color: '#e0a86e', icon: 'castle' },
  { id: 're', code: 'Re', name: 'Religionskunskap', color: '#c084fc', icon: 'star' },
  { id: 'sh', code: 'Sh', name: 'Samhällskunskap', color: '#7c8cf8', icon: 'people' },
  { id: 'bl', code: 'Bl', name: 'Bild', color: '#ee6fd8', icon: 'palette' },
  { id: 'mu', code: 'Mu', name: 'Musik', color: '#fb6f92', icon: 'music' },
  { id: 'sl', code: 'Sl', name: 'Slöjd', color: '#ee6fd8', icon: 'palette' },
  { id: 'hkk', code: 'Hkk', name: 'Hem- och konsumentkunskap', color: '#b08968', icon: 'heart' },
  { id: 'idh', code: 'Idh', name: 'Idrott och hälsa', color: '#8fdc4e', icon: 'ball', bring: 'Idrottskläder och handduk' },
  { id: 'ment', code: 'Ment', name: 'Mentorstid', color: '#cbd5e1', icon: 'chat' },
  { id: 'rast', code: 'Rast', name: 'Rast', color: '#cbd5e1', icon: 'ball' },
  { id: 'lunch', code: 'Lunch', name: 'Lunch', color: '#a1a1aa', icon: 'people' },
];

// ---------------------------------------------------------------------------
// Where a long name may break across two lines
// ---------------------------------------------------------------------------

/**
 * Each entry is one subject name split into the parts it may break between,
 * so a compound breaks at its seam ("Samhälls-kunskap") rather than wherever
 * automatic hyphenation happens to fill the line best. The parts are joined
 * back into the name itself, so an entry can never disagree with the subject
 * it belongs to.
 *
 * The names of several words break at their spaces by themselves; they are
 * listed only where the last word is itself a long compound.
 */
export const SV_SE_NAME_SEAMS: string[][] = [
  ['Religions', 'kunskap'],
  ['Samhälls', 'kunskap'],
  ['Hem- och konsument', 'kunskap'],
  ['Svenska som andra', 'språk'],
  ['Mentors', 'tid'],
  ['Moders', 'mål'],
  ['Mate', 'matik'],
  ['Geo', 'grafi'],
  ['Bio', 'logi'],
];
