const PICTURE = /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3/u;

/**
 * A saved icon as something with no icons of its own can show it: an emoji is
 * itself, and the name of a drawn icon ("ice-cream") or one the family
 * uploaded is nothing.
 */
export function plainEmoji(icon: string | null | undefined): string | null {
  return icon && PICTURE.test(icon) ? icon : null;
}
