// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { renderToString } from 'react-dom/server';

/**
 * jsdom lays nothing out, so the widths the check reads are stood in here:
 * the box with `container-type` is 100 wide, and the child asked for
 * `100cqw` is whatever the browser being played gives it.
 */
function playBrowser(childWidth: number | (() => number)) {
  return vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
    const css = this.getAttribute('style') ?? '';
    if (css.includes('container-type')) return 100;
    if (css.includes('cqw')) return typeof childWidth === 'function' ? childWidth() : childWidth;
    return 0;
  });
}

async function freshHook() {
  vi.resetModules();
  return (await import('../useCanvasScaleMode')).useCanvasScaleMode;
}

function Probe({ use, seen }: { use: () => string; seen: string[] }) {
  const mode = use();
  seen.push(mode);
  return <div data-testid="mode">{mode}</div>;
}

describe('useCanvasScaleMode', () => {
  beforeEach(() => { document.body.innerHTML = ''; });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); });

  it('stays on zoom where the child is as wide as its box', async () => {
    playBrowser(100);
    const use = await freshHook();
    const seen: string[] = [];
    const { getByTestId } = render(<Probe use={use} seen={seen} />);
    expect(getByTestId('mode').textContent).toBe('zoom');
    expect(new Set(seen)).toEqual(new Set(['zoom']));
  });

  it('moves to a transform where the zoom was applied twice, after a first render on zoom', async () => {
    playBrowser(50);
    const use = await freshHook();
    const seen: string[] = [];
    const { getByTestId } = render(<Probe use={use} seen={seen} />);
    expect(seen[0]).toBe('zoom');
    expect(getByTestId('mode').textContent).toBe('transform');
  });

  it('stays on zoom when nothing can be measured', async () => {
    // Plain jsdom: every width is 0.
    const use = await freshHook();
    const { getByTestId } = render(<Probe use={use} seen={[]} />);
    expect(getByTestId('mode').textContent).toBe('zoom');
  });

  it('stays on zoom when the check throws', async () => {
    playBrowser(() => { throw new Error('no layout'); });
    const use = await freshHook();
    const { getByTestId } = render(<Probe use={use} seen={[]} />);
    expect(getByTestId('mode').textContent).toBe('zoom');
    expect(document.body.querySelector('[aria-hidden="true"]')).toBeNull();
  });

  it('says zoom on the server', async () => {
    const use = await freshHook();
    expect(renderToString(<Probe use={use} seen={[]} />)).toContain('>zoom<');
  });

  it('checks once for the page and leaves nothing behind', async () => {
    let reads = 0;
    playBrowser(() => { reads += 1; return 50; });
    const use = await freshHook();
    render(<Probe use={use} seen={[]} />);
    const both = render(<Probe use={use} seen={[]} />).getAllByTestId('mode');
    expect(both.map((el) => el.textContent)).toEqual(['transform', 'transform']);
    expect(reads).toBe(1);
    expect(document.body.querySelector('[style*="zoom"]')).toBeNull();
  });
});
