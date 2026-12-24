/**
 * Parts of the docs that are written but must not be on the site yet, because
 * what they describe is not out. Each is named here, with the routes the
 * endpoint list leaves out with it, and marked in the markdown:
 *
 *   <!-- unreleased: phone app -->
 *   ...
 *   <!-- /unreleased -->
 *
 * Words that are true only until then, such as a button's old name, take the
 * opposite pair, with the same name. They show while the part does not:
 *
 *   <!-- until released: phone app -->
 *   ...
 *   <!-- /until released -->
 *
 * The markers can stand on lines of their own or inside a line, never one
 * inside another. To publish a part, set `isOut` to true: its words show, and
 * the ones it replaces go. Take the markers, the replaced words and the line
 * here away whenever somebody is in the pages.
 */
export const PARTS = {
  'phone app': { isOut: false, routes: /^\/api\/phones?(\/|$)/ },
  'plugin storage': { isOut: false, routes: /^\/api\/plugins\/(data|images|storage)(\/|$)/ },
  'ask a grown-up first': { isOut: false, routes: /^\/api\/rewards\/(ask-first|requests)(\/|$)/ },
  'hide an event': { isOut: false, routes: /^\/api\/calendar\/hidden(\/|$)/ },
  // These add no endpoint, so their pattern matches none.
  'a copy before a restore': { isOut: false, routes: /(?!)/ },
  'the new backups page': { isOut: false, routes: /(?!)/ },
  'the rest of 1.18': { isOut: false, routes: /(?!)/ },
}

const PART = /<!-- (unreleased|until released): (.+?) -->(\n?)([\s\S]*?)<!-- \/\1 -->(\n?)/g

/** A page's markdown as the site may show it. Every reader of the docs goes through here, the search index too. */
export function releasedMarkdown(markdown, parts = PARTS) {
  const released = markdown.replace(PART, (_whole, kind, name, afterOpening, words, afterClosing) => {
    // Showing something too early is the one mistake this must not make.
    if (!Object.hasOwn(parts, name)) throw new Error(`There is no unreleased part called "${name}" in unreleased.mjs`)
    if (/<!-- (unreleased|until released):/.test(words)) throw new Error(`"${name}" is not closed before the next unreleased part`)
    // Markers on lines of their own take those lines with them. One that ends a sentence leaves the line break.
    const kept = afterOpening ? '' : afterClosing
    return parts[name].isOut === (kind === 'unreleased') ? words + kept : kept
  })
  if (/<!-- \/?(unreleased|until released)/.test(released)) throw new Error('An unreleased part has only one of its two markers')
  return released
}

export function isReleasedRoute(route, parts = PARTS) {
  return Object.values(parts).every(({ isOut, routes }) => isOut || !routes.test(route))
}
