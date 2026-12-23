/**
 * Parts of the docs that are written but must not be on the site yet, because
 * what they describe is not out. Each is named here, with the routes the
 * endpoint list leaves out with it, and marked in the markdown:
 *
 *   <!-- unreleased: phone app -->
 *   ...
 *   <!-- /unreleased -->
 *
 * The markers can stand on lines of their own or inside a line, never one
 * inside another. To publish a part, set `isOut` to true: its markers then do
 * nothing. Take them and the line here away whenever somebody is in the pages.
 */
export const PARTS = {
  'phone app': { isOut: false, routes: /^\/api\/phones?(\/|$)/ },
  'plugin storage': { isOut: false, routes: /^\/api\/plugins\/(data|images|storage)(\/|$)/ },
  'ask a grown-up first': { isOut: false, routes: /^\/api\/rewards\/(ask-first|requests)(\/|$)/ },
}

const PART = /<!-- unreleased: (.+?) -->(\n?)([\s\S]*?)<!-- \/unreleased -->(\n?)/g

/** A page's markdown as the site may show it. Every reader of the docs goes through here, the search index too. */
export function releasedMarkdown(markdown, parts = PARTS) {
  const released = markdown.replace(PART, (_whole, name, afterOpening, words, afterClosing) => {
    // Showing something too early is the one mistake this must not make.
    if (!Object.hasOwn(parts, name)) throw new Error(`There is no unreleased part called "${name}" in unreleased.mjs`)
    if (words.includes('<!-- unreleased:')) throw new Error(`"${name}" is not closed before the next unreleased part`)
    // Markers on lines of their own take those lines with them. One that ends a sentence leaves the line break.
    const kept = afterOpening ? '' : afterClosing
    return parts[name].isOut ? words + kept : kept
  })
  if (/<!-- \/?unreleased/.test(released)) throw new Error('An unreleased part has only one of its two markers')
  return released
}

export function isReleasedRoute(route, parts = PARTS) {
  return Object.values(parts).every(({ isOut, routes }) => isOut || !routes.test(route))
}
