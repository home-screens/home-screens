// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render as renderUI, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import core from '@/translations/en-US/core.json';
import modules from '@/translations/en-US/modules.json';
import remote from '@/translations/en-US/remote.json';
import { I18nProvider } from '@/i18n/provider';
import type { Routine } from '@/types/timers';
import RoutineFormOverlay from '../RoutineFormOverlay';

function render(children: ReactNode) {
  return renderUI(children, {
    wrapper: ({ children }) => <I18nProvider locale="en-US" blob={{ core, modules, remote }}>{children}</I18nProvider>,
  });
}

const bedtime: Routine = {
  id: 'r1', name: 'Bedtime', icon: '🌙', view: 'ring', sound: true,
  steps: [{ id: 's1', label: 'Brush teeth', icon: '🪥', durationSec: 120 }],
};

afterEach(cleanup);

describe('the routine form on the phone', () => {
  it('says why a save did not go through, in its own footer, not on the tab hidden under it', async () => {
    const onSave = vi.fn(async () => false);
    const { rerender } = render(<RoutineFormOverlay routine={bedtime} onClose={() => {}} onSave={onSave} saveError={null} />);
    // An error left on the tab from before the form opened is not this form's to show.
    rerender(<RoutineFormOverlay routine={bedtime} onClose={() => {}} onSave={onSave} saveError="Old trouble." />);
    expect(screen.queryByText('Old trouble.')).toBeNull();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: core.actions.save })); });
    rerender(<RoutineFormOverlay routine={bedtime} onClose={() => {}} onSave={onSave} saveError="Couldn't save. Check that Home Screens is on." />);
    expect(onSave).toHaveBeenCalledOnce();
    expect(screen.getByText("Couldn't save. Check that Home Screens is on.")).toBeTruthy();
  });

  it('saves a step typed as 90 seconds, and names what is wrong with any other length', async () => {
    const onSave = vi.fn(async (_routine: Routine) => true);
    render(<RoutineFormOverlay routine={bedtime} onClose={() => {}} onSave={onSave} />);
    const type = (min: string, sec: string) => {
      fireEvent.change(screen.getByLabelText(remote.timers.stepMinutes), { target: { value: min } });
      fireEvent.change(screen.getByLabelText(remote.timers.stepSeconds), { target: { value: sec } });
    };
    type('', '');
    expect(screen.getByText(remote.timers.whyNoSave.stepEmpty)).toBeTruthy();
    type('', '3');
    expect(screen.getByText('Every step needs to last at least 5 seconds.')).toBeTruthy();
    type('300', '');
    expect(screen.getByText('That is too long. A step can last 4 hours at most.')).toBeTruthy();
    type('', '90');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: core.actions.save })); });
    expect(onSave.mock.calls[0][0].steps[0].durationSec).toBe(90);
  });
});
