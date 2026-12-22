import type { DefaultSubject } from './types';

// ---------------------------------------------------------------------------
// Built-in subject catalogue - nb-NO (Norway, grunnskolen: barneskole and ungdomsskole)
// ---------------------------------------------------------------------------

export const NB_NO_SUBJECTS: DefaultSubject[] = [
  { id: 'no', code: 'No', name: 'Norsk', color: '#f26363', icon: 'book' },
  { id: 'ma', code: 'Ma', name: 'Matematikk', color: '#4f8ef7', icon: 'triangle' },
  { id: 'eng', code: 'Eng', name: 'Engelsk', color: '#f2c94c', icon: 'speech' },
  { id: 'spa', code: 'Spa', name: 'Spansk', color: '#f58b3c', icon: 'speech' },
  { id: 'ty', code: 'Ty', name: 'Tysk', color: '#f58b3c', icon: 'speech' },
  { id: 'fr', code: 'Fr', name: 'Fransk', color: '#f58b3c', icon: 'speech' },
  { id: 'nat', code: 'Nat', name: 'Naturfag', color: '#2fc48d', icon: 'flask' },
  { id: 'samf', code: 'Samf', name: 'Samfunnsfag', color: '#7c8cf8', icon: 'globe' },
  { id: 'krle', code: 'KRLE', name: 'KRLE', color: '#c084fc', icon: 'star' },
  { id: 'kh', code: 'K&H', name: 'Kunst og håndverk', color: '#ee6fd8', icon: 'palette' },
  { id: 'mus', code: 'Mus', name: 'Musikk', color: '#fb6f92', icon: 'music' },
  { id: 'mh', code: 'M&H', name: 'Mat og helse', color: '#e0a86e', icon: 'heart' },
  { id: 'kro', code: 'Krø', name: 'Kroppsøving', color: '#8fdc4e', icon: 'ball', bring: 'Gymtøy' },
  { id: 'svom', code: 'Svøm', name: 'Svømming', color: '#3ab7f0', icon: 'ball', bring: 'Badetøy og håndkle' },
  { id: 'ute', code: 'Ute', name: 'Uteskole', color: '#43c07e', icon: 'leaf', bring: 'Tursekk og klær etter været' },
  { id: 'valg', code: 'Valg', name: 'Valgfag', color: '#8ea3c0', icon: 'star' },
  { id: 'utv', code: 'Utv', name: 'Utdanningsvalg', color: '#b59cf0', icon: 'magnifier' },
  { id: 'arb', code: 'Arb', name: 'Arbeidslivsfag', color: '#b08968', icon: 'people' },
  { id: 'kt', code: 'KT', name: 'Klassens time', color: '#cbd5e1', icon: 'chat' },
  { id: 'lekse', code: 'Lekse', name: 'Leksehjelp', color: '#a1a1aa', icon: 'heart' },
  { id: 'fri', code: 'Fri', name: 'Friminutt', color: '#cbd5e1', icon: 'ball' },
  { id: 'lunsj', code: 'Lunsj', name: 'Lunsj', color: '#a1a1aa', icon: 'people' },
];

// ---------------------------------------------------------------------------
// Where a long name may break across two lines
// ---------------------------------------------------------------------------

/**
 * Each entry is one subject name split into the parts it may break between,
 * so a compound breaks at its seam ("Samfunns-fag") rather than wherever
 * automatic hyphenation happens to fill the line best. The parts are joined
 * back into the name itself, so an entry can never disagree with the subject
 * it belongs to.
 *
 * "Utdannings" is ten letters on its own, so it may break once more after its
 * prefix. That extra break comes before the compound seam and never after it,
 * because a line takes the last break that fits.
 */
export const NB_NO_NAME_SEAMS: string[][] = [
  ['Ut', 'dannings', 'valg'],
  ['Arbeids', 'livs', 'fag'],
  ['Samfunns', 'fag'],
  ['Kropps', 'øving'],
  ['Mate', 'matikk'],
  ['Lekse', 'hjelp'],
  ['Fri', 'minutt'],
];
