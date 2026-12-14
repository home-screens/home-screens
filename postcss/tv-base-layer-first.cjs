/**
 * The cascade-layers step flattens Tailwind's `@layer`s for old browsers by
 * giving each layer more weight than the ones before it, written as extra
 * ids (`:not(#\#)`). A rule the build never sees gets none of that: a
 * module's own `<style>` block, the editor's print sheet, a plugin's
 * stylesheet. In a browser that keeps the layers, such a rule beats every
 * layer; flattened, it loses to any layer that was given extra weight.
 *
 * The layer that matters is `base`. Its reset puts `padding: 0`,
 * `margin: 0` and `border: 0` on every element, and its defaults reach every
 * button, list and picture, so with extra weight it undid the spacing and
 * borders of every such rule. Naming `base` before any other layer makes it
 * the first, which the step leaves at its own weight (`*` weighs nothing),
 * so a one-class rule from anywhere beats it again. The two layers it now
 * comes before, `properties` and `theme`, set only custom properties, none
 * of which `base` sets, so the swap changes no element's style.
 *
 * Only a stylesheet that has a `base` layer is touched: naming a layer in
 * one that has none (Font Awesome's) would give all its rules extra weight.
 */
module.exports = () => ({
  postcssPlugin: 'tv-base-layer-first',
  OnceExit(root, { AtRule }) {
    let hasBase = false;
    root.walkAtRules('layer', (rule) => {
      if (rule.params.split(',').some((name) => name.trim() === 'base')) hasBase = true;
    });
    if (hasBase) root.prepend(new AtRule({ name: 'layer', params: 'base' }));
  },
});
module.exports.postcss = true;
