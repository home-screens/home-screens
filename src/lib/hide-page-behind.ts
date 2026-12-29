/** On what is drawn over an open sheet and has to be heard there: the phone's messages. */
export const OVER_SHEETS = 'data-over-sheets';

/** How many open sheets hide each part of the page. Two sheets can hide the same part and close in either order. */
const hiddenBy = new WeakMap<Element, number>();

/**
 * Hides everything beside `dialog` from a screen reader, and returns what shows
 * it again. `aria-modal` alone does not do it everywhere: TalkBack on Android
 * goes on reading the page under an open sheet.
 *
 * `aria-hidden` and not `inert`, because the dimmed area beside the sheet
 * still has to take a tap.
 */
export function hidePageBehind(dialog: Element): () => void {
  const hidden: Element[] = [];
  const hide = (part: Element) => {
    if (part.hasAttribute(OVER_SHEETS)) return;
    if (part.querySelector(`[${OVER_SHEETS}]`)) {
      for (const inner of part.children) hide(inner);
      return;
    }
    const sheets = hiddenBy.get(part) ?? 0;
    // Hidden by the page itself, which will show it again when it wants to.
    if (sheets === 0 && part.hasAttribute('aria-hidden')) return;
    hiddenBy.set(part, sheets + 1);
    part.setAttribute('aria-hidden', 'true');
    hidden.push(part);
  };
  // What this sheet stands in, hidden by one that opened before it: it is on top now.
  const uncovered: Element[] = [];
  for (let at: Element | null = dialog; at && at !== document.body; at = at.parentElement) {
    if (hiddenBy.get(at)) {
      at.removeAttribute('aria-hidden');
      uncovered.push(at);
    }
    for (const beside of at.parentElement?.children ?? []) if (beside !== at) hide(beside);
  }
  return () => {
    for (const part of uncovered.splice(0)) if (hiddenBy.get(part)) part.setAttribute('aria-hidden', 'true');
    for (const part of hidden.splice(0)) {
      const sheets = (hiddenBy.get(part) ?? 1) - 1;
      hiddenBy.set(part, sheets);
      if (sheets === 0) part.removeAttribute('aria-hidden');
    }
  };
}
