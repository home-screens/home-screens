/**
 * `inset`, and the two-sided `padding-block`, `padding-inline`,
 * `margin-block` and `margin-inline`, arrived in Chromium 87. A 2022 Samsung
 * TV's own browser is Chromium 85 and drops them: a full-size layer (a
 * backdrop, a sky, a sheet's scrim) collapses to nothing, and a button
 * loses its padding.
 *
 * The build already rewrites a plain one (`inset: 0`) for that browser, but
 * leaves any that holds a `var()`, which is every Tailwind spacing step
 * (`-inset-2`, `inset-x-4`, `px-2`, `py-2`). This writes the plain sides in
 * front of each of those. A current browser reads both and the later,
 * original line wins with the same answer. The inline ones are written left
 * to right, which is the only direction a shipped language uses.
 */
const SIDES = {
  inset: null,
  'inset-block': ['top', 'bottom'],
  'inset-inline': ['left', 'right'],
  'inset-block-start': ['top'],
  'inset-block-end': ['bottom'],
  'inset-inline-start': ['left'],
  'inset-inline-end': ['right'],
  'padding-block': ['padding-top', 'padding-bottom'],
  'padding-inline': ['padding-left', 'padding-right'],
  'margin-block': ['margin-top', 'margin-bottom'],
  'margin-inline': ['margin-left', 'margin-right'],
};

/** Split on spaces that are not inside brackets. */
function parts(value) {
  const out = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < value.length; i++) {
    const c = value[i];
    if (c === '(') depth++;
    else if (c === ')') depth--;
    else if (/\s/.test(c) && depth === 0) {
      if (i > from) out.push(value.slice(from, i));
      from = i + 1;
    }
  }
  if (from < value.length) out.push(value.slice(from));
  return out;
}

module.exports = () => ({
  postcssPlugin: 'tv-plain-sides',
  Declaration(decl) {
    if (!(decl.prop in SIDES) || decl.tvSidesDone || !decl.value.includes('var(')) return;
    decl.tvSidesDone = true;
    const v = parts(decl.value.trim());
    if (v.length === 0) return;
    let pairs;
    if (decl.prop === 'inset') {
      const [t, r = t, b = t, l = r] = v;
      pairs = [['top', t], ['right', r], ['bottom', b], ['left', l]];
    } else {
      const sides = SIDES[decl.prop];
      pairs = sides.map((side, i) => [side, v[i] ?? v[0]]);
    }
    for (const [prop, value] of pairs) decl.cloneBefore({ prop, value });
  },
});
module.exports.postcss = true;
