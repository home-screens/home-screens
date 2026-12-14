/**
 * Tailwind v4 builds a filter, a frosted-glass backdrop, a 3D turn and
 * fixed-width digits out of optional parts, written `var(--tw-blur,)`: use
 * the part if it is set, nothing if not. A browser before Chromium 111 (a
 * smart TV's own, up to 2024 models) does not accept that empty fallback and
 * drops the whole declaration, so `brightness-75`, `backdrop-blur` and
 * `tabular-nums` do nothing there.
 *
 * For those browsers only, this adds the form Tailwind v3 used, which they
 * do accept: every optional part starts as an empty value on every element,
 * and the declaration reads it with a plain `var(--tw-blur)`. It all sits
 * inside `@supports not (color: color-mix(...))`, which is false in every
 * browser the empty fallback works in, so a current browser reads exactly
 * the stylesheet it read before.
 */
const EMPTY = /var\((--tw-[a-z0-9-]+),\s*\)/g;
const OLD_ONLY = 'not (color: color-mix(in lab, red, red))';

module.exports = () => ({
  postcssPlugin: 'tv-empty-fallbacks',
  OnceExit(root, { AtRule, Rule, Declaration }) {
    const names = new Set();
    const rules = new Set();
    root.walkDecls((decl) => {
      if (!decl.value.includes(',')) return;
      const found = decl.value.match(EMPTY);
      if (!found || decl.parent.type !== 'rule') return;
      for (const m of found) names.add(m.slice(4, m.indexOf(',')));
      rules.add(decl.parent);
    });
    if (names.size === 0) return;

    for (const rule of rules) {
      const copy = new Rule({ selector: rule.selector });
      rule.each((node) => {
        if (node.type === 'decl' && EMPTY.test(node.value)) {
          copy.append(new Declaration({ prop: node.prop, value: node.value.replace(EMPTY, 'var($1)'), important: node.important }));
        }
        EMPTY.lastIndex = 0;
      });
      const guard = new AtRule({ name: 'supports', params: OLD_ONLY });
      guard.append(copy);
      rule.after(guard);
    }

    // In Tailwind's own `properties` layer, below every utility, so a utility
    // that sets a part still wins over this starting value.
    const start = new Rule({ selector: '*, ::before, ::after, ::backdrop' });
    for (const name of [...names].sort()) start.append(new Declaration({ prop: name, value: ' ', raws: { between: ':', value: { value: ' ', raw: ' ' } } }));
    const guard = new AtRule({ name: 'supports', params: OLD_ONLY });
    guard.append(start);
    const layer = new AtRule({ name: 'layer', params: 'properties' });
    layer.append(guard);
    root.prepend(layer);
  },
});
module.exports.postcss = true;
