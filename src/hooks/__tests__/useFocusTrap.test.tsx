// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { useFocusTrap } from '../useFocusTrap';

afterEach(() => {
  cleanup();
  document.body.removeAttribute('aria-hidden');
});

function Dialog({ active }: { active?: boolean }) {
  const ref = useFocusTrap<HTMLDivElement>({ focus: 'container', active });
  return <div ref={ref} role="dialog" aria-modal="true" tabIndex={-1}><button>Yes</button></div>;
}

function Page({ open, active }: { open: boolean; active?: boolean }) {
  return <><button>Opener</button>{open && <Dialog active={active} />}</>;
}

/** Every time the page was hidden or shown, and whether the dialog and the focus were still there. */
function watchBody() {
  const seen: { hidden: boolean; dialog: boolean; focus: string }[] = [];
  const { setAttribute, removeAttribute } = document.body;
  const note = () => seen.push({
    hidden: document.body.getAttribute('aria-hidden') === 'true',
    dialog: document.querySelector('[role="dialog"]') !== null,
    focus: document.activeElement?.tagName ?? '',
  });
  document.body.setAttribute = function set(name: string, value: string) { setAttribute.call(this, name, value); if (name === 'aria-hidden') note(); };
  document.body.removeAttribute = function remove(name: string) { removeAttribute.call(this, name); if (name === 'aria-hidden') note(); };
  return { seen, stop: () => Object.assign(document.body, { setAttribute, removeAttribute }) };
}

describe('useFocusTrap, as its dialog closes', () => {
  it('has Safari look at the page again once the dialog is gone, and before focus goes back', () => {
    const { rerender, getByText } = render(<Page open={false} />);
    getByText('Opener').focus();
    rerender(<Page open />);
    const { seen, stop } = watchBody();
    rerender(<Page open={false} />);
    stop();
    expect(seen).toEqual([{ hidden: true, dialog: false, focus: 'BODY' }, { hidden: false, dialog: false, focus: 'BODY' }]);
    expect(document.activeElement).toBe(getByText('Opener'));
  });

  it('does so for a sheet that stays in the page and slides away', () => {
    const { rerender } = render(<Page open active />);
    const { seen, stop } = watchBody();
    rerender(<Page open active={false} />);
    stop();
    expect(seen.map((one) => one.hidden)).toEqual([true, false]);
  });

  it('leaves a page that was hidden already as it was', () => {
    const { rerender } = render(<Page open />);
    document.body.setAttribute('aria-hidden', 'true');
    rerender(<Page open={false} />);
    expect(document.body.getAttribute('aria-hidden')).toBe('true');
  });
});
