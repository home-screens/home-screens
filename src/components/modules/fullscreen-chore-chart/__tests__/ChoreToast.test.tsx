// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { I18nProvider } from '@/i18n/provider';
import modules from '@/translations/en-US/modules.json';
import ChoreToast, { type ToastItem } from '../ChoreToast';

/**
 * The fullscreen chart's strip has to carry the same warning the card chart
 * puts at its foot: un-ticking gives tickets back that may already be spent,
 * and a balance going below zero with nothing on screen is the bug the card
 * was fixed for.
 */

const toast: ToastItem = {
  id: '1', choreId: 'chore-1', memberId: 'kid-1', choreName: 'Load the dishwasher',
  memberName: 'Noah', memberColor: '#8b5cf6', wasCompleted: true,
};

function renderStrip(props: Partial<React.ComponentProps<typeof ChoreToast>>) {
  render(
    <I18nProvider locale="en-US" blob={{ modules }}>
      <ChoreToast toasts={[]} onDismiss={vi.fn()} onUndo={vi.fn()} {...props} />
    </I18nProvider>,
  );
}

afterEach(cleanup);

describe('the strip carries an overspent balance', () => {
  it('shows the notice on its own, with no chore toast in flight', () => {
    renderStrip({ notice: 'Noah already spent those tickets and now has -4 tickets. 4 more tickets to earn.' });

    expect(screen.getByTestId('chore-overspent-toast').textContent)
      .toContain('now has -4 tickets');
  });

  it('shows it alongside the toast for the tap that caused it', () => {
    renderStrip({ toasts: [toast], notice: 'Noah already spent those tickets and now has -1 ticket. 1 more ticket to earn.' });

    expect(screen.getByTestId('chore-overspent-toast')).not.toBeNull();
    expect(screen.getByText('Load the dishwasher')).not.toBeNull();
  });

  it('offers no undo on the notice, which is a statement rather than an action', () => {
    renderStrip({ notice: 'Noah already spent those tickets and now has -4 tickets. 4 more tickets to earn.' });

    expect(screen.queryByRole('button')).toBeNull();
  });

  it('draws nothing when there is neither a toast nor a notice', () => {
    const { container } = render(
      <I18nProvider locale="en-US" blob={{ modules }}>
        <ChoreToast toasts={[]} onDismiss={vi.fn()} onUndo={vi.fn()} />
      </I18nProvider>,
    );

    expect(container.textContent).toBe('');
  });
});

describe('a look-only wall', () => {
  // The strip is drawn there too, so a redemption made on a phone is said on
  // the wall. Nothing on it can be taken back from a wall nobody may touch.
  it('says a redemption with no undo', () => {
    renderStrip({ onUndo: undefined, toasts: [{ ...toast, id: 'redeem-1', choreId: '', choreName: 'Movie night', reward: true }] });

    expect(screen.getByTestId('chore-toast').textContent).toBe('Noah got Movie night');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('gives a chore toast no undo either', () => {
    renderStrip({ onUndo: undefined, toasts: [toast] });

    expect(screen.getByText('Load the dishwasher')).not.toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('a toast over the chart', () => {
  it('lets a tap through everywhere but its Undo button', () => {
    renderStrip({ toasts: [toast] });
    expect(screen.getByTestId('chore-toast').style.pointerEvents).toBe('none');
    expect(screen.getByRole('button').style.pointerEvents).toBe('auto');
  });

  it('says a tick and an un-tick as whole sentences, the name and the chore in bold', () => {
    renderStrip({ toasts: [toast, { ...toast, id: '2', wasCompleted: false }] });
    const [did, notDone] = screen.getAllByTestId('chore-toast');
    expect(did.textContent).toBe('Noah did Load the dishwasher!');
    expect(notDone.textContent).toBe('Load the dishwasher is not done for Noah');
    expect(Array.from(did.querySelectorAll('span')).map((s) => s.textContent)).toEqual(['Noah', 'Load the dishwasher']);
  });

  it('says what an Undo did in a whole sentence, with no Undo of its own', () => {
    renderStrip({ toasts: [{ ...toast, choreId: '', message: 'Load the dishwasher is not done for Noah' }] });
    expect(screen.getByTestId('chore-undone-toast').textContent).toBe('Load the dishwasher is not done for Noah');
    expect(screen.queryByRole('button')).toBeNull();
  });
});
