/**
 * The link a family asked to try Home Screens Plus is sent: `/editor?plus=on`.
 * On a brand-new hub that address opens the setup pages first, so the word is
 * carried through them and handed to the editor when setup is over.
 */

/** What the link carries. */
export const PLUS_LINK_PARAM = 'plus';

/** The editor's address with the link's word on it. */
export const EDITOR_WITH_PLUS = `/editor?${PLUS_LINK_PARAM}=on`;

const KEPT_KEY = 'hs-setup-plus';

/** Called on the setup pages: remembers, for this tab, that the visitor came by the link. True when they did. */
export function keepPlusLink(): boolean {
  try {
    if (new URL(window.location.href).searchParams.get(PLUS_LINK_PARAM) === 'on') window.sessionStorage.setItem(KEPT_KEY, '1');
    return window.sessionStorage.getItem(KEPT_KEY) === '1';
  } catch {
    // No storage in this browser: the link is clicked again after setup.
    return false;
  }
}

/** Setup is handing over to the editor: the word goes along once and is forgotten here. */
export function forgetPlusLink(): void {
  try {
    window.sessionStorage.removeItem(KEPT_KEY);
  } catch {
    // Nothing was kept.
  }
}
