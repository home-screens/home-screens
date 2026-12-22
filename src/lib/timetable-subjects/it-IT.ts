import type { DefaultSubject } from './types';

// ---------------------------------------------------------------------------
// Built-in subject catalogue - it-IT (Italy, primaria and secondaria di primo grado)
// ---------------------------------------------------------------------------

export const IT_IT_SUBJECTS: DefaultSubject[] = [
  { id: 'ita', code: 'Ita', name: 'Italiano', color: '#f26363', icon: 'book' },
  { id: 'mat', code: 'Mat', name: 'Matematica', color: '#4f8ef7', icon: 'triangle' },
  { id: 'ing', code: 'Ing', name: 'Inglese', color: '#f2c94c', icon: 'speech' },
  { id: 'fra', code: 'Fra', name: 'Francese', color: '#f58b3c', icon: 'speech' },
  { id: 'spa', code: 'Spa', name: 'Spagnolo', color: '#f58b3c', icon: 'speech' },
  { id: 'ted', code: 'Ted', name: 'Tedesco', color: '#f58b3c', icon: 'speech' },
  { id: 'sci', code: 'Sci', name: 'Scienze', color: '#2fc48d', icon: 'magnifier' },
  { id: 'geo', code: 'Geo', name: 'Geografia', color: '#b5c23a', icon: 'globe', bring: 'Atlante' },
  { id: 'sto', code: 'Sto', name: 'Storia', color: '#e0a86e', icon: 'castle' },
  { id: 'edciv', code: 'EdCiv', name: 'Educazione civica', color: '#7c8cf8', icon: 'people' },
  { id: 'rel', code: 'Rel', name: 'Religione', color: '#c084fc', icon: 'star' },
  { id: 'alt', code: 'Alt', name: 'Alternativa', color: '#b59cf0', icon: 'people' },
  { id: 'arte', code: 'Arte', name: 'Arte e immagine', color: '#ee6fd8', icon: 'palette', bring: 'Album e colori' },
  { id: 'mus', code: 'Mus', name: 'Musica', color: '#fb6f92', icon: 'music', bring: 'Strumento musicale' },
  { id: 'edfis', code: 'EdFis', name: 'Educazione fisica', color: '#8fdc4e', icon: 'ball', bring: 'Sacca e scarpe da ginnastica' },
  { id: 'tec', code: 'Tec', name: 'Tecnologia', color: '#8ea3c0', icon: 'chip', bring: 'Righello, squadre e compasso' },
  { id: 'rec', code: 'Rec', name: 'Recupero', color: '#a1a1aa', icon: 'heart' },
  { id: 'int', code: 'Int', name: 'Intervallo', color: '#cbd5e1', icon: 'ball' },
  { id: 'mensa', code: 'Mensa', name: 'Mensa', color: '#a1a1aa', icon: 'people' },
];

// ---------------------------------------------------------------------------
// Where a long name may break across two lines
// ---------------------------------------------------------------------------

/**
 * Each entry is one subject name split into the parts it may break between.
 *
 * Italian has no compound seams to protect, but a break still reads better
 * at the middle of a word ("Mate-matica") than after its first syllable
 * ("Ma-tematica"), which is where automatic hyphenation goes when that fills
 * the line best. Every break here falls between two syllables, and the parts
 * are joined back into the name itself, so an entry can never disagree with
 * the subject it belongs to.
 *
 * A name of two or three words breaks at its spaces first. Its long word
 * carries a break of its own for a cell too narrow to hold that word whole.
 */
export const IT_IT_NAME_SEAMS: string[][] = [
  ['Mate', 'matica'],
  ['Geo', 'grafia'],
  ['Tecno', 'logia'],
  ['Reli', 'gione'],
  ['Inter', 'vallo'],
  ['Alter', 'nativa'],
  ['Ita', 'liano'],
  ['Fran', 'cese'],
  ['Spa', 'gnolo'],
  ['Recu', 'pero'],
  ['Educa', 'zione fisica'],
  ['Educa', 'zione civica'],
  ['Arte e imma', 'gine'],
];
