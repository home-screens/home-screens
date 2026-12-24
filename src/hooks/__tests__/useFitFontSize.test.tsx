// @vitest-environment jsdom

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { useLayoutEffect, useState } from 'react';
import { render, act, cleanup } from '@testing-library/react';
import { useFitFontSize } from '@/hooks/useFitFontSize';

/**
 * jsdom lays nothing out, so the "browser" here is a pair of getters: an
 * element's height is its `data-h`. The content is `rows * 5` lines of the
 * fitted size tall in a 360px box, which is all the hook measures.
 */
const BOX = 360;
const descriptors = ['clientHeight', 'offsetHeight', 'scrollHeight', 'clientWidth', 'scrollWidth'].map((prop) => [prop, Object.getOwnPropertyDescriptor(HTMLElement.prototype, prop)] as const);
const realResizeObserver = globalThis.ResizeObserver;

beforeAll(() => {
  for (const [prop] of descriptors) {
    Object.defineProperty(HTMLElement.prototype, prop, {
      configurable: true,
      get(this: HTMLElement) { return Number((prop.endsWith('Width') ? this.dataset.w : this.dataset.h) ?? 0); },
    });
  }
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
});

afterAll(() => {
  for (const [prop, descriptor] of descriptors) {
    if (descriptor) Object.defineProperty(HTMLElement.prototype, prop, descriptor);
  }
  globalThis.ResizeObserver = realResizeObserver;
  cleanup();
});

/** The size the hook settled on, as the harness last rendered it. */
const fitted = () => Number(document.querySelector('[data-font]')?.getAttribute('data-font'));

function Harness({ desired, rows }: { desired: number; rows: number }) {
  // `rows` is left out of the key on purpose: it stands for content that
  // changes under a key, as the countdown's "+N more" changes its list.
  const { boxRef, contentRef, fontSize } = useFitFontSize(desired, 'list');
  return (
    <div ref={boxRef} data-h={BOX} data-font={fontSize}>
      <div ref={contentRef} data-h={rows * 5 * fontSize} />
    </div>
  );
}

describe('useFitFontSize', () => {
  it('shrinks content that overflows to the largest size that fits', () => {
    render(<Harness desired={28} rows={4} />);
    // 20 lines in 360px: 18px at most.
    expect(fitted()).toBeLessThanOrEqual(18);
    expect(fitted()).toBeGreaterThan(17);
    cleanup();
  });

  it('refits from scratch when a size steps down and straight back up', () => {
    // Settled for three rows at 28px, then stepped to 16.8px where four rows
    // fit untouched, then straight back to 28px with four rows. The bracket
    // settled for three rows used to come back with the 28px key and pin four
    // rows at 24px, 480px of content in a 360px box.
    const { rerender } = render(<Harness desired={28} rows={3} />);
    expect(fitted() * 15).toBeLessThanOrEqual(BOX);
    act(() => { rerender(<Harness desired={16.8} rows={4} />); });
    expect(fitted()).toBe(16.8);
    act(() => { rerender(<Harness desired={28} rows={4} />); });
    expect(fitted() * 20).toBeLessThanOrEqual(BOX);
    expect(fitted()).toBeGreaterThan(17);
    cleanup();
  });

  /** Content whose size and words change under one key; it fills its box, as a table does, so it never measures narrower. */
  function Filled({ em, text = 'x', floor, onRender }: { em: number; text?: string; floor?: number; onRender?: () => void }) {
    onRender?.();
    const { boxRef, contentRef, fontSize } = useFitFontSize(20, 'table', floor);
    return (
      <div ref={boxRef} data-h={BOX} data-w={400} data-font={fontSize}>
        <div ref={contentRef} data-h={BOX} data-w={Math.max(400, em * fontSize)}>{text}</div>
      </div>
    );
  }

  it('shrinks again when later values are wider, and grows back when they are not', () => {
    // 25em is 500px at full size, 27em 540px.
    const { rerender } = render(<Filled em={25} text="9 mph" />);
    expect(fitted() * 25).toBeLessThanOrEqual(400);
    const first = fitted();
    act(() => { rerender(<Filled em={27} text="12 mph" />); });
    expect(fitted() * 27).toBeLessThanOrEqual(400);
    expect(fitted() * 27).toBeGreaterThan(385);
    act(() => { rerender(<Filled em={25} text="9 mph" />); });
    expect(fitted()).toBe(first);
    act(() => { rerender(<Filled em={18} text="0" />); });
    expect(fitted()).toBe(20);
    cleanup();
  });

  it('follows content that measures its own height, with the same words', () => {
    const { rerender } = render(<Harness desired={28} rows={4} />);
    act(() => { rerender(<Harness desired={28} rows={5} />); });
    expect(fitted() * 25).toBeLessThanOrEqual(BOX);
    act(() => { rerender(<Harness desired={28} rows={2} />); });
    expect(fitted()).toBe(28);
    cleanup();
  });

  it('draws once and keeps its size when the content is the same, or only its digits are', () => {
    let renders = 0;
    const count = () => { renders += 1; };
    const { rerender } = render(<Filled em={25} text="11 mph" onRender={count} />);
    const settled = fitted();
    for (const text of ['11 mph', '12 mph', '98 mph']) {
      renders = 0;
      act(() => { rerender(<Filled em={25} text={text} onRender={count} />); });
      expect(renders).toBe(1);
      expect(fitted()).toBe(settled);
    }
    cleanup();
  });

  it('with a floor of its own shrinks for wider content but does not swing back', () => {
    const { rerender } = render(<Filled em={25} text="9 seconds" floor={10} />);
    act(() => { rerender(<Filled em={27} text="10 seconds" floor={10} />); });
    const settled = fitted();
    expect(settled * 27).toBeLessThanOrEqual(400);
    act(() => { rerender(<Filled em={25} text="9 seconds" floor={10} />); });
    expect(fitted()).toBe(settled);
    cleanup();
  });

  it('with a floor of its own grows back into the room the caller makes there', () => {
    // As the countdown list does: at the floor it drops the rows that do not fit.
    function Limited() {
      const { boxRef, contentRef, fontSize } = useFitFontSize(28, 'list', 20);
      const [rows, setRows] = useState(6);
      useLayoutEffect(() => {
        if (fontSize <= 20 && rows > 3) setRows(3);
      }, [fontSize, rows]);
      return <div ref={boxRef} data-h={BOX} data-font={fontSize}><div ref={contentRef} data-h={rows * 5 * fontSize} /></div>;
    }
    render(<Limited />);
    // Three rows are 15 lines: 24px at most in 360px.
    expect(fitted()).toBeGreaterThan(23);
    expect(fitted()).toBeLessThanOrEqual(24);
    cleanup();
  });

  it('stops on content that never reads the same twice', () => {
    let n = 0;
    const next = () => { n += 1; return 'x'.repeat(n); };
    function Restless({ words }: { words: () => string }) {
      const { boxRef, contentRef, fontSize } = useFitFontSize(20, 'restless');
      return <div ref={boxRef} data-h={BOX} data-w={400} data-font={fontSize}><div ref={contentRef} data-h={BOX} data-w={25 * fontSize}>{words()}</div></div>;
    }
    const { rerender } = render(<Restless words={next} />);
    n = 0;
    expect(() => act(() => { rerender(<Restless words={next} />); })).not.toThrow();
    expect(n).toBeLessThan(40);
    expect(fitted() * 25).toBeLessThanOrEqual(400);
    cleanup();
  });
});
