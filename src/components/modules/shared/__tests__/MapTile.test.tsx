// @vitest-environment jsdom

import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup, fireEvent } from '@testing-library/react';
import { MapTile } from '../MapTile';

const STYLE = { width: 256, height: 256, left: 0, top: 0 };
const A = 'https://tile.openstreetmap.org/8/61/92.png';
const B = 'https://tile.openstreetmap.org/9/61/92.png';

afterEach(cleanup);

describe('MapTile', () => {
  it('shows a tile until it fails, then draws nothing in its place', () => {
    const { container } = render(<MapTile src={A} style={STYLE} />);
    const img = container.querySelector('img')!;
    expect(img.style.visibility).toBe('');

    fireEvent.error(img);
    expect(img.style.visibility).toBe('hidden');
    // Still in place and still its size, so the tiles around it do not move.
    expect(img.style.width).toBe('256px');
  });

  it('shows the same tile again once it is given an address that is not the failed one', () => {
    const { container, rerender } = render(<MapTile src={A} style={STYLE} />);
    const img = container.querySelector('img')!;
    fireEvent.error(img);
    expect(img.style.visibility).toBe('hidden');

    rerender(<MapTile src={B} style={STYLE} />);
    // The same element, as when a radar frame advances.
    expect(container.querySelector('img')).toBe(img);
    expect(img.getAttribute('src')).toBe(B);
    expect(img.style.visibility).toBe('');
  });

  it('shows a failed tile again when it loads after all', () => {
    const { container } = render(<MapTile src={A} style={STYLE} />);
    const img = container.querySelector('img')!;
    fireEvent.error(img);
    fireEvent.load(img);
    expect(img.style.visibility).toBe('');
  });
});
