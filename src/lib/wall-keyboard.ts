/**
 * The keys and typing rules of the wall's own keyboard. A Pi kiosk has no
 * on-screen keyboard of its own, so the wall draws one (`WallKeyboard`).
 *
 * Three kinds:
 * - `search`: letters, space, delete and the action key. No Shift and no
 *   numbers, since the recipe search ignores case and only ever looks for a
 *   few letters.
 * - `text`: what a family types as words someone will read (a list item, an
 *   event title). Shift, which lights up by itself at the start and after the
 *   end of a sentence, and a second page of digits and the few marks such a
 *   line needs. Where the language's words need accented letters its letter
 *   rows lack, a row of them sits over the letters, since a word someone
 *   reads has to be spelled right.
 * - `password`: a Wi-Fi password, where every character counts and none may
 *   be changed for the typist. A row of digits stays over the letters, Shift
 *   lights for one letter only when it is tapped, and the second page holds
 *   every mark a password can have. No accent row: a Wi-Fi password is plain
 *   letters, digits and marks.
 *
 * Each language gets the letter layout its family knows from their own
 * keyboards, with the letters it needs that English does not.
 */
import { textLength } from './text-length';

export type WallKeyboardKind = 'search' | 'text' | 'password';

export interface WallKeyboardLayout {
  /** Letter rows, top to bottom. Delete follows the last row. */
  rows: readonly string[];
  /**
   * The accented letters this language's everyday words need and its letter
   * rows do not have, as one more row over the letters of a `text` keyboard
   * ("pão", "jamón", "bœuf", "één"). Absent where the letter rows already
   * spell the language.
   */
  accents?: string;
}

const QWERTY = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm'] as const;

const NORWEGIAN: WallKeyboardLayout = { rows: ['qwertyuiopå', 'asdfghjkløæ', 'zxcvbnm'], accents: 'éèêîóòôàü' };

const LAYOUTS: Record<string, WallKeyboardLayout> = {
  en: { rows: QWERTY },
  // ê and î for the French words on a Dutch shopping list: crème fraîche, crêpes.
  nl: { rows: QWERTY, accents: 'ëéèêïîöü' },
  // é, è and à for the borrowed words on a German list: Crème, Rosé, Café, à la carte.
  de: { rows: ['qwertzuiopü', 'asdfghjklöä', 'yxcvbnmß'], accents: 'éèêàç' },
  fr: { rows: ['azertyuiop', 'qsdfghjklm', 'wxcvbnéèçà'], accents: 'âêîôûùëïœ' },
  es: { rows: ['qwertyuiop', 'asdfghjklñ', 'zxcvbnm'], accents: 'áéíóúü' },
  pt: { rows: ['qwertyuiop', 'asdfghjklç', 'zxcvbnm'], accents: 'áâãàéêíóôõú' },
  // é for idé, allé, café and the stressed én.
  da: { rows: ['qwertyuiopå', 'asdfghjklæø', 'zxcvbnm'], accents: 'éèü' },
  it: { rows: QWERTY, accents: 'àèéìòù' },
  // é and è for idé, kafé and crème fraiche.
  sv: { rows: ['qwertyuiopå', 'asdfghjklöä', 'zxcvbnm'], accents: 'éèêàü' },
  // ø before æ, the reverse of the Danish row. é, ò and ô for kafé, òg and fôr,
  // è and î for crème fraîche.
  nb: NORWEGIAN,
  nn: NORWEGIAN,
  no: NORWEGIAN,
  // Polish types on plain QWERTY and reaches its own nine letters by holding a
  // key, which this keyboard does not have, so they sit in the row above.
  pl: { rows: QWERTY, accents: 'ąćęłńóśźż' },
};

/**
 * The `text` keyboard's second page: digits, then the marks a list item or a
 * title needs ("Batteries (AA)", "Dentist @ 3:30", "Mom's birthday!").
 * Delete follows the last row, like the letters.
 */
export const WALL_KEYBOARD_NUMBER_ROWS: readonly string[] = ['1234567890', "-/:()&@'", '.,!?'];

/** The digits, which a `password` keyboard keeps over its letters. */
export const WALL_KEYBOARD_DIGITS = '1234567890';

/**
 * The `password` keyboard's second page: the digits again, then all 32 marks
 * a Wi-Fi password may hold. Delete follows the fourth row, and the last
 * three marks sit in the bottom row beside the key that goes back to letters.
 */
export const WALL_KEYBOARD_MARK_ROWS: readonly string[] = [WALL_KEYBOARD_DIGITS, '-/:;()$&@"', ".,?!'#%^*+", '=_\\|~<>[]'];
export const WALL_KEYBOARD_LAST_MARKS = '{}`';
/** How wide delete is after the fourth row of marks, in keys: nine marks and delete make the ten of every other row. */
export const WALL_KEYBOARD_MARKS_DELETE_KEYS = 1;

/**
 * The accent row a keyboard of this kind draws over its letters, or '' for
 * none. Only `text` has one: the recipe search finds "pao" and "pão" alike,
 * so its keys stay as few and as large as they were.
 */
export function wallKeyboardAccents(layout: WallKeyboardLayout, kind: WallKeyboardKind): string {
  return kind === 'text' ? layout.accents ?? '' : '';
}

/** The recipe search's cap: more than any recipe name anyone types on a wall. */
export const WALL_SEARCH_MAX_LENGTH = 60;

/** The layout for a BCP-47 locale ("de-DE"), by its language; English for anything else. */
export function wallKeyboardLayout(locale: string): WallKeyboardLayout {
  const language = locale.toLowerCase().split(/[-_]/)[0];
  return LAYOUTS[language] ?? LAYOUTS.en;
}

/**
 * How many key widths the widest row needs, so every key is that fraction of
 * the keyboard's width and rows line up like a real keyboard. The last letter
 * row carries delete (about two keys wide) on a `search` keyboard, and Shift
 * and delete (one and a half keys each) on a `text` one, which also fits its
 * accent row, and on a `password` one, which also fits its ten digits.
 */
export function wallKeyboardColumns(layout: WallKeyboardLayout, kind: WallKeyboardKind = 'search'): number {
  const rows = layout.rows;
  const last = rows[rows.length - 1] ?? '';
  const around = kind === 'search' ? 2 : 3;
  // A password's digits and marks are ten to a row.
  const digits = kind === 'password' ? WALL_KEYBOARD_DIGITS.length : 0;
  return Math.max(...rows.slice(0, -1).map((r) => [...r].length), [...last].length + around, [...wallKeyboardAccents(layout, kind)].length, digits);
}

/**
 * A key typed onto the words: one space at most between words and none
 * before the first; nothing once the words are at `maxLength` characters
 * (counted the way people count them, so an emoji is one).
 */
export function typeKey(words: string, key: string, maxLength = WALL_SEARCH_MAX_LENGTH): string {
  if (key === ' ' && (words === '' || words.endsWith(' '))) return words;
  if (textLength(words) + textLength(key) > maxLength) return words;
  return `${words}${key}`;
}

/**
 * A key typed onto a password: exactly the key, spaces and all, since a
 * password is what it is. Nothing once it is at `maxLength` characters.
 */
export function typeExactKey(words: string, key: string, maxLength: number): string {
  if (textLength(words) + textLength(key) > maxLength) return words;
  return `${words}${key}`;
}

/** Delete: the last character (a whole one, never half of an emoji). */
export function deleteKey(words: string): string {
  return [...words].slice(0, -1).join('');
}

/** The next letter starts a sentence: nothing typed yet, or after ". ", "! " or "? ". */
export function startsSentence(words: string): boolean {
  return words.trim() === '' || /[.!?]\s+$/.test(words);
}

/**
 * A letter as Shift makes it. A language whose capital is more than one
 * letter (German ß is "SS") keeps the letter as it is, since one key types
 * one character.
 */
export function shiftLetter(letter: string, locale: string): string {
  const upper = letter.toLocaleUpperCase(locale);
  return textLength(upper) === 1 ? upper : letter;
}
