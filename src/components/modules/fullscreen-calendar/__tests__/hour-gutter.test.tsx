// @vitest-environment jsdom

import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { HourGutter } from '../shared-time-grid';

afterEach(cleanup);

/** The labels a 6 AM to 10 PM column draws, with hours this tall and type this large. */
function labels(hourHeight: number, fontSize: number) {
  const { container } = render(
    <HourGutter hourStart={6} totalHours={16} hourHeight={hourHeight} fontSize={fontSize} weight={400} inset={4} timeFormat="12h" locale="en-US" />,
  );
  return Array.from(container.children).map((el) => el.textContent);
}

describe('HourGutter', () => {
  it('labels every hour while the labels have room, and until the grid is measured', () => {
    expect(labels(29, 20)).toHaveLength(17);
    cleanup();
    expect(labels(0, 20)).toHaveLength(17);
  });

  it('skips hours evenly once the labels would touch', () => {
    expect(labels(29, 29)).toEqual(['6 AM', '8 AM', '10 AM', '12 PM', '2 PM', '4 PM', '6 PM', '8 PM', '10 PM']);
    cleanup();
    expect(labels(18, 27)).toEqual(['6 AM', '9 AM', '12 PM', '3 PM', '6 PM', '9 PM']);
  });
});
