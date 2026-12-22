import type { DefaultSubject } from './types';

// ---------------------------------------------------------------------------
// Built-in subject catalogue - pl-PL (Poland, szkoła podstawowa)
// ---------------------------------------------------------------------------

export const PL_PL_SUBJECTS: DefaultSubject[] = [
  { id: 'pol', code: 'Pol', name: 'Język polski', color: '#f26363', icon: 'book' },
  { id: 'mat', code: 'Mat', name: 'Matematyka', color: '#4f8ef7', icon: 'triangle' },
  { id: 'ang', code: 'Ang', name: 'Język angielski', color: '#f2c94c', icon: 'speech' },
  { id: 'niem', code: 'Niem', name: 'Język niemiecki', color: '#f58b3c', icon: 'speech' },
  { id: 'hiszp', code: 'Hiszp', name: 'Język hiszpański', color: '#f58b3c', icon: 'speech' },
  { id: 'hist', code: 'Hist', name: 'Historia', color: '#e0a86e', icon: 'castle' },
  { id: 'wos', code: 'WOS', name: 'Wiedza o społeczeństwie', color: '#7c8cf8', icon: 'people' },
  { id: 'przyr', code: 'Przyr', name: 'Przyroda', color: '#2fc48d', icon: 'magnifier' },
  { id: 'biol', code: 'Biol', name: 'Biologia', color: '#43c07e', icon: 'leaf' },
  { id: 'geogr', code: 'Geogr', name: 'Geografia', color: '#b5c23a', icon: 'globe', bring: 'Atlas' },
  { id: 'chem', code: 'Chem', name: 'Chemia', color: '#26b5a8', icon: 'flask' },
  { id: 'fiz', code: 'Fiz', name: 'Fizyka', color: '#3ab7f0', icon: 'atom' },
  { id: 'inf', code: 'Inf', name: 'Informatyka', color: '#8ea3c0', icon: 'chip' },
  { id: 'tech', code: 'Tech', name: 'Technika', color: '#ee6fd8', icon: 'palette' },
  { id: 'plast', code: 'Plast', name: 'Plastyka', color: '#ee6fd8', icon: 'palette', bring: 'Przybory plastyczne' },
  { id: 'muz', code: 'Muz', name: 'Muzyka', color: '#fb6f92', icon: 'music' },
  { id: 'wf', code: 'WF', name: 'Wychowanie fizyczne', color: '#8fdc4e', icon: 'ball', bring: 'Strój na WF' },
  { id: 'rel', code: 'Rel', name: 'Religia', color: '#c084fc', icon: 'star' },
  { id: 'etyka', code: 'Etyka', name: 'Etyka', color: '#c084fc', icon: 'chat' },
  { id: 'edb', code: 'EDB', name: 'Edukacja dla bezpieczeństwa', color: '#7c8cf8', icon: 'heart' },
  { id: 'ez', code: 'EZ', name: 'Edukacja zdrowotna', color: '#b59cf0', icon: 'heart' },
  { id: 'ew', code: 'EW', name: 'Edukacja wczesnoszkolna', color: '#2fc48d', icon: 'magnifier' },
  { id: 'gw', code: 'GW', name: 'Godzina wychowawcza', color: '#cbd5e1', icon: 'chat' },
  { id: 'zw', code: 'ZW', name: 'Zajęcia wyrównawcze', color: '#a1a1aa', icon: 'heart' },
  { id: 'obiad', code: 'Obiad', name: 'Przerwa obiadowa', color: '#a1a1aa', icon: 'people' },
];

// ---------------------------------------------------------------------------
// Where a long name may break across two lines
// ---------------------------------------------------------------------------

/**
 * Each entry is one subject name split into the parts it may break between.
 *
 * Polish subject names are mostly two or three words, and the space between
 * them is already a place to break. What is listed here is the long word
 * inside such a name, split where Polish divides it: between syllables, after
 * a prefix ("bez-pieczeństwa") and before the ending "-stwo" ("społeczeń-
 * stwie"), so the line never breaks wherever automatic hyphenation happens
 * to fill it best. The parts are joined back into the name itself, so an
 * entry can never disagree with the subject it belongs to.
 *
 * Only words of nine letters or more are listed. A shorter one (Historia,
 * Biologia, Plastyka) fits a cell whole.
 */
export const PL_PL_NAME_SEAMS: string[][] = [
  ['Wiedza o społe', 'czeń', 'stwie'],
  ['Edukacja dla bez', 'pieczeń', 'stwa'],
  ['Edukacja wczesno', 'szkolna'],
  ['Edukacja zdro', 'wotna'],
  ['Wycho', 'wanie fizyczne'],
  ['Godzina wycho', 'wawcza'],
  ['Zajęcia wyrów', 'nawcze'],
  ['Język an', 'gielski'],
  ['Język nie', 'miecki'],
  ['Język hisz', 'pański'],
  ['Mate', 'matyka'],
  ['Infor', 'matyka'],
  ['Geo', 'grafia'],
];
