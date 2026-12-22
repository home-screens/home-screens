/**
 * Sent by the editor's own page code with a read that asks the hub to reach
 * an address on the home network. Another site's page can point a browser at
 * the hub, and on a hub with no password that browser is the editor as far
 * as the hub can tell; what such a page cannot do is add a header, because
 * the browser asks the hub's leave first and the hub never gives it.
 */
export const EDITOR_PAGE_HEADER = 'x-hs-editor';
