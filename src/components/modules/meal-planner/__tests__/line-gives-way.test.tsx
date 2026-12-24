// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { useLineGivesWay } from '../useLineGivesWay';

/**
 * jsdom lays nothing out, so the room is stood in for: the view is 200 px
 * tall with the line gone and 160 with it, and the meal in it is centred.
 */
const FULL = 200;
const LINE = 40;

function stubLayout(meal: number) {
  const viewHeight = () => (screen.getByTestId('line').style.display === 'none' ? FULL : FULL - LINE);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(viewHeight);
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(viewHeight);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const height = this.dataset.testid === 'heading' ? meal : viewHeight();
    const top = this.dataset.testid === 'heading' ? (viewHeight() - meal) / 2 : 0;
    return { top, bottom: top + height, height, left: 0, right: 0, width: 0, x: 0, y: top, toJSON: () => ({}) };
  });
}

function Card({ note = '' }: { note?: string }) {
  const { cardRef, viewRef, lineRef } = useLineGivesWay();
  return (
    <div ref={cardRef}>
      <div ref={viewRef}><div><div data-testid="heading">Tomorrow {note}</div></div></div>
      <div ref={lineRef} data-testid="line">Any day this week</div>
    </div>
  );
}

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('useLineGivesWay', () => {
  it('leaves the line where the view has room for both', () => {
    render(<div data-testid="line-host"><Card /></div>);
    expect(screen.getByTestId('line').style.display).toBe('');
  });

  it('takes the line away when it pushes the meal out of the top, and brings it back once there is room', () => {
    const { rerender } = render(<Card />);
    stubLayout(190);
    rerender(<Card note="a" />);
    expect(screen.getByTestId('line').style.display).toBe('none');
    rerender(<Card note="b" />);
    expect(screen.getByTestId('line').style.display).toBe('none');
    vi.restoreAllMocks();
    stubLayout(100);
    rerender(<Card note="c" />);
    expect(screen.getByTestId('line').style.display).toBe('');
  });
});
