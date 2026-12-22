/**
 * The recovery code for backups kept in Home Screens storage: a second way
 * to open a locked backup when the backup password is forgotten and the hub
 * that knew it is gone.
 *
 * 25 characters from a 32-letter alphabet, 125 random bits, written in five
 * groups of five. The alphabet leaves out I, L, O and U, so a code read off
 * a printed sheet has no letter that looks like a digit; typing one of the
 * look-alikes is read as the digit it resembles.
 */

import crypto from 'crypto';

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const CODE_LENGTH = 25;
const GROUP = 5;

export function generateRecoveryCode(): string {
  const bytes = crypto.randomBytes(CODE_LENGTH);
  let raw = '';
  // 256 is a multiple of 32, so the low five bits of a byte are unbiased.
  for (const byte of bytes) raw += ALPHABET[byte & 31];
  return formatRecoveryCode(raw);
}

function formatRecoveryCode(raw: string): string {
  const groups: string[] = [];
  for (let i = 0; i < raw.length; i += GROUP) groups.push(raw.slice(i, i + GROUP));
  return groups.join('-');
}

/**
 * The code as it was made, from however a person typed it: any case, with
 * or without the dashes or spaces. Null when it cannot be a recovery code.
 */
export function normalizeRecoveryCode(input: string): string | null {
  const raw = input
    .toUpperCase()
    .replace(/[\s-]/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1');
  if (raw.length !== CODE_LENGTH) return null;
  for (const ch of raw) if (!ALPHABET.includes(ch)) return null;
  return formatRecoveryCode(raw);
}
