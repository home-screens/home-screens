// @vitest-environment jsdom

import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import PropertyGroup from '../PropertyGroup';

describe('PropertyGroup', () => {
  afterEach(() => cleanup());

  it('renders title and children', () => {
    render(
      <PropertyGroup title="Shape">
        <div data-testid="child">inside</div>
      </PropertyGroup>,
    );
    expect(screen.getByText('Shape')).toBeDefined();
    expect(screen.getByTestId('child').textContent).toBe('inside');
  });

  it('renders title as an h4 for accessibility', () => {
    render(<PropertyGroup title="Effects"><span /></PropertyGroup>);
    expect(screen.getByRole('heading', { name: 'Effects', level: 4 })).toBeDefined();
  });

  it('draws the group flat, with no coloured accent underline', () => {
    render(<PropertyGroup title="A"><span /></PropertyGroup>);
    const title = screen.getByText('A');
    expect(title.className).not.toContain('border-hs-group-accent');
    expect(title.className).not.toContain('border-b');
  });

  it('renders titleExtra on the title row', () => {
    render(
      <PropertyGroup title="T" titleExtra={<button type="button">Refresh</button>}>
        <span />
      </PropertyGroup>,
    );
    expect(screen.getByRole('button', { name: 'Refresh' })).toBeDefined();
  });
});
