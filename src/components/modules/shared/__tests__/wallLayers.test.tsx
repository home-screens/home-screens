// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { setWallTouchGate } from '@/lib/wall-touch-gate';
import { useWallLayer, wallLayerIsOpen, wallLayerOnTop, type WallLayerOptions } from '../wallLayers';

afterEach(() => {
  cleanup();
  setWallTouchGate(null);
});

function Layer({ testId, children, ...options }: WallLayerOptions & { testId: string; children?: ReactNode; open?: boolean }) {
  const ref = useWallLayer(options);
  return <div ref={ref} data-testid={testId}>{children}</div>;
}

/** A key pressed wherever focus is, the way a real one arrives. */
const press = (key: string, extra: Partial<KeyboardEventInit> = {}) => {
  fireEvent.keyDown(document.activeElement ?? document.body, { key, ...extra });
};
const focused = () => (document.activeElement as HTMLElement | null)?.textContent || document.activeElement?.getAttribute('data-testid');

function Wall({ sheet }: { sheet: ReactNode }) {
  return (
    <>
      <button type="button">Add to Groceries</button>
      <button type="button">Start a 1 minute timer</button>
      {sheet}
    </>
  );
}

describe('wall layers', () => {
  it('takes focus as it opens and hands it back to what opened it as it closes', () => {
    const { rerender } = render(<Wall sheet={null} />);
    screen.getByText('Add to Groceries').focus();
    rerender(<Wall sheet={<Layer testId="sheet"><button type="button">Close</button></Layer>} />);
    expect(document.activeElement).toBe(screen.getByTestId('sheet'));
    expect(wallLayerIsOpen()).toBe(true);
    rerender(<Wall sheet={null} />);
    expect(document.activeElement).toBe(screen.getByText('Add to Groceries'));
    expect(wallLayerIsOpen()).toBe(false);
  });

  it('keeps Tab and Shift+Tab going round its own controls, past ones that cannot be pressed', () => {
    render(
      <Wall
        sheet={(
          <Layer testId="sheet">
            <button type="button">Close</button>
            <button type="button" disabled>Add</button>
            <span style={{ display: 'none' }}><button type="button">Hidden</button></span>
            <fieldset disabled><button type="button">Settling</button></fieldset>
            <button type="button">Eggs</button>
          </Layer>
        )}
      />,
    );
    press('Tab');
    expect(focused()).toBe('Close');
    press('Tab');
    expect(focused()).toBe('Eggs');
    press('Tab');
    expect(focused()).toBe('Close');
    press('Tab', { shiftKey: true });
    expect(focused()).toBe('Eggs');
  });

  it('stays on itself when it has nothing to press', () => {
    render(<Wall sheet={<Layer testId="sheet" />} />);
    press('Tab');
    expect(document.activeElement).toBe(screen.getByTestId('sheet'));
  });

  it('puts focus that lands on the wall behind it back inside', () => {
    render(<Wall sheet={<Layer testId="sheet"><button type="button">Close</button></Layer>} />);
    screen.getByText('Start a 1 minute timer').focus();
    expect(document.activeElement).toBe(screen.getByTestId('sheet'));
  });

  it('closes the layer on top with Escape or Back, one press at a time', () => {
    const lower = vi.fn();
    const upper = vi.fn();
    render(
      <Wall
        sheet={(
          <>
            <Layer testId="lower" onDismiss={lower} />
            <Layer testId="upper" onDismiss={upper} />
          </>
        )}
      />,
    );
    press('Escape');
    expect(upper).toHaveBeenCalledTimes(1);
    expect(lower).not.toHaveBeenCalled();
    press('BrowserBack');
    expect(upper).toHaveBeenCalledTimes(2);
    // The repeats of a held key close nothing more.
    press('Escape', { repeat: true });
    expect(upper).toHaveBeenCalledTimes(2);
  });

  it('keeps Back from the page even where it closes nothing', () => {
    render(<Wall sheet={<Layer testId="timer" />} />);
    const back = new KeyboardEvent('keydown', { key: 'BrowserBack', bubbles: true, cancelable: true });
    document.activeElement!.dispatchEvent(back);
    expect(back.defaultPrevented).toBe(true);
  });

  it('on a sleeping or dimmed wall a key only wakes it', () => {
    const onDismiss = vi.fn();
    const onActivate = vi.fn();
    const onKey = vi.fn();
    render(<Wall sheet={<Layer testId="sheet" onDismiss={onDismiss} onActivate={onActivate} onKey={onKey} />} />);
    setWallTouchGate(() => false);
    press('Escape');
    press('Enter');
    expect(onDismiss).not.toHaveBeenCalled();
    expect(onActivate).not.toHaveBeenCalled();
    // Still someone at the wall.
    expect(onKey).toHaveBeenCalledTimes(2);
    setWallTouchGate(() => true);
    press('Escape');
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('takes Enter and Space as a tap on itself, and leaves them to a picked control', () => {
    const onActivate = vi.fn();
    const onClose = vi.fn();
    render(<Wall sheet={<Layer testId="times-up" onActivate={onActivate}><button type="button" onClick={onClose}>Stop</button></Layer>} />);
    press('Enter');
    press(' ');
    expect(onActivate).toHaveBeenCalledTimes(2);
    press('Tab');
    expect(focused()).toBe('Stop');
    press('Enter');
    expect(onActivate).toHaveBeenCalledTimes(2);
  });

  it('says whether a node belongs to the layer on top', () => {
    render(
      <Wall
        sheet={(
          <>
            <Layer testId="lower"><span>typing</span></Layer>
            <Layer testId="upper"><span>recipe</span></Layer>
          </>
        )}
      />,
    );
    expect(wallLayerOnTop(screen.getByText('recipe'))).toBe(true);
    expect(wallLayerOnTop(screen.getByText('typing'))).toBe(false);
    cleanup();
    expect(wallLayerOnTop(document.body)).toBe(true);
  });

  describe('a key still down as the layer closes', () => {
    /** A key event as the browser sends it, at whatever has focus. */
    const send = (type: 'keydown' | 'keyup', init: KeyboardEventInit) => {
      const event = new KeyboardEvent(type, { bubbles: true, cancelable: true, ...init });
      (document.activeElement ?? document.body).dispatchEvent(event);
      return event;
    };

    function openThenClose(key: string) {
      const onOpenerKey = vi.fn();
      const sheet = <Layer testId="timer"><button type="button">Stop</button></Layer>;
      const wall = (open: boolean) => (
        <>
          <button type="button" onKeyDown={onOpenerKey} onKeyUp={onOpenerKey}>Timers</button>
          {open && sheet}
        </>
      );
      const { rerender } = render(wall(false));
      screen.getByText('Timers').focus();
      rerender(wall(true));
      press('Tab');
      expect(focused()).toBe('Stop');
      // Held on Stop until the layer goes (a hold that acted, a timer stopped from the phone).
      send('keydown', { key });
      rerender(wall(false));
      expect(focused()).toBe('Timers');
      return onOpenerKey;
    }

    it('cannot press the button focus went back to with its repeats (Enter)', () => {
      const onOpenerKey = openThenClose('Enter');
      const repeat = send('keydown', { key: 'Enter', repeat: true });
      expect(repeat.defaultPrevented).toBe(true);
      expect(send('keyup', { key: 'Enter' }).defaultPrevented).toBe(true);
      expect(onOpenerKey).not.toHaveBeenCalled();
      // Pressed again, it is a new press, and the button has it.
      expect(send('keydown', { key: 'Enter' }).defaultPrevented).toBe(false);
      expect(onOpenerKey).toHaveBeenCalledTimes(1);
    });

    it('cannot press it as it comes up (Space)', () => {
      const onOpenerKey = openThenClose(' ');
      expect(send('keydown', { key: ' ', repeat: true }).defaultPrevented).toBe(true);
      expect(send('keyup', { key: ' ' }).defaultPrevented).toBe(true);
      expect(onOpenerKey).not.toHaveBeenCalled();
    });

    it('holds back nothing that came up before the layer closed', () => {
      const onOpenerKey = vi.fn();
      const wall = (open: boolean) => (
        <>
          <button type="button" onKeyDown={onOpenerKey}>Add to Groceries</button>
          {open && <Layer testId="sheet"><button type="button">Close</button></Layer>}
        </>
      );
      const { rerender } = render(wall(false));
      screen.getByText('Add to Groceries').focus();
      rerender(wall(true));
      send('keydown', { key: 'Escape' });
      send('keyup', { key: 'Escape' });
      rerender(wall(false));
      expect(send('keydown', { key: 'Enter', repeat: true }).defaultPrevented).toBe(false);
      expect(onOpenerKey).toHaveBeenCalledTimes(1);
    });

    it('holds a key back for the layer underneath too, when the one on top closes', () => {
      const onAdd = vi.fn();
      const stack = (upper: boolean) => (
        <Layer testId="lower">
          <button type="button" onKeyDown={onAdd}>Add</button>
          {upper && <Layer testId="upper" />}
        </Layer>
      );
      const { rerender } = render(stack(false));
      press('Tab');
      expect(focused()).toBe('Add');
      rerender(stack(true));
      send('keydown', { key: 'Enter' });
      rerender(stack(false));
      expect(focused()).toBe('Add');
      expect(send('keydown', { key: 'Enter', repeat: true }).defaultPrevented).toBe(true);
      expect(onAdd).not.toHaveBeenCalled();
      send('keyup', { key: 'Enter' });
    });
  });

  it('is no layer while not open', () => {
    render(<Wall sheet={<Layer testId="timer" open={false} />} />);
    expect(wallLayerIsOpen()).toBe(false);
    screen.getByText('Add to Groceries').focus();
    expect(document.activeElement).toBe(screen.getByText('Add to Groceries'));
  });

  describe('a control Tab reaches inside a part that scrolls', () => {
    /**
     * jsdom lays nothing out, so each box is given its place by hand: the
     * grid shows `shown` px of `rows` rows of 100 px, drawn at `k` times its
     * own size (the wall's zoom), and each face sits where the grid's scroll
     * puts it.
     */
    function layOut(grid: HTMLElement, faces: HTMLElement[], { shown = 200, k = 1 }: { shown?: number; k?: number } = {}) {
      const gridTop = 500;
      Object.defineProperty(grid, 'clientHeight', { configurable: true, get: () => shown });
      Object.defineProperty(grid, 'offsetHeight', { configurable: true, get: () => shown });
      Object.defineProperty(grid, 'scrollHeight', { configurable: true, get: () => faces.length * 100 });
      Object.defineProperty(grid, 'clientWidth', { configurable: true, get: () => 400 });
      Object.defineProperty(grid, 'offsetWidth', { configurable: true, get: () => 400 });
      Object.defineProperty(grid, 'scrollWidth', { configurable: true, get: () => 400 });
      grid.getBoundingClientRect = () => new DOMRect(0, gridTop, 400 * k, shown * k);
      faces.forEach((face, i) => {
        face.getBoundingClientRect = () => new DOMRect(0, gridTop + (i * 100 + 10 - grid.scrollTop) * k, 400 * k, 80 * k);
      });
    }

    function Faces({ clip = false }: { clip?: boolean }) {
      return (
        <div data-testid="canvas" style={{ overflow: clip ? 'hidden' : undefined }}>
          <Layer testId="sheet">
            <button type="button">Close</button>
            <div data-testid="grid" style={{ overflowY: 'auto' }}>
              {['Mom', 'Dad', 'Someone'].map((name) => <button key={name} type="button" data-testid="face">{name}</button>)}
            </div>
          </Layer>
        </div>
      );
    }

    it('scrolls the grid just far enough to show the face, and back again', () => {
      render(<Faces />);
      const grid = screen.getByTestId('grid');
      layOut(grid, screen.getAllByTestId('face'));
      press('Tab');
      press('Tab');
      expect(focused()).toBe('Mom');
      expect(grid.scrollTop).toBe(0);
      press('Tab');
      expect(focused()).toBe('Dad');
      expect(grid.scrollTop).toBe(0);
      // Someone is the third row: 210 to 290 in a grid that shows 0 to 200,
      // so the grid moves 96 (the bottom and the ring's 6 px of room).
      press('Tab');
      expect(focused()).toBe('Someone');
      expect(grid.scrollTop).toBe(96);
      // Round to Close (outside the grid, nothing moves), then on to Mom,
      // which the grid scrolls back up to show.
      press('Tab');
      expect(focused()).toBe('Close');
      press('Tab');
      expect(focused()).toBe('Mom');
      expect(grid.scrollTop).toBe(4);
    });

    it('scrolls by the grid\'s own pixels on a wall drawn at another size', () => {
      render(<Faces />);
      const grid = screen.getByTestId('grid');
      layOut(grid, screen.getAllByTestId('face'), { k: 0.5 });
      press('Tab');
      press('Tab');
      press('Tab');
      press('Tab');
      expect(focused()).toBe('Someone');
      expect(grid.scrollTop).toBe(96);
    });

    it('never moves a box that only clips, nor anything outside the layer', () => {
      render(<Faces clip />);
      const grid = screen.getByTestId('grid');
      const canvas = screen.getByTestId('canvas');
      layOut(grid, screen.getAllByTestId('face'));
      Object.defineProperty(canvas, 'scrollHeight', { configurable: true, get: () => 5000 });
      Object.defineProperty(canvas, 'clientHeight', { configurable: true, get: () => 100 });
      for (let i = 0; i < 4; i++) press('Tab');
      expect(focused()).toBe('Someone');
      expect(canvas.scrollTop).toBe(0);
    });
  });

  describe('keys that scroll a part nothing in it can be picked in', () => {
    /**
     * A recipe's steps: a box that shows 300 px of 1000, with nothing in it
     * that takes Tab. jsdom lays nothing out, so the sizes are given by hand,
     * and `scrollTo` records how each move was asked for.
     */
    function layOut(box: HTMLElement, { shown = 300, all = 1000 }: { shown?: number; all?: number } = {}) {
      Object.defineProperty(box, 'clientHeight', { configurable: true, get: () => shown });
      Object.defineProperty(box, 'scrollHeight', { configurable: true, get: () => all });
      const moves: string[] = [];
      box.scrollTo = ((options: ScrollToOptions) => {
        box.scrollTop = options.top ?? box.scrollTop;
        moves.push(options.behavior ?? 'auto');
      }) as typeof box.scrollTo;
      return moves;
    }

    function Recipe({ notes = 1, onChipKey }: { notes?: number; onChipKey?: (e: React.KeyboardEvent) => void }) {
      return (
        <Layer testId="sheet">
          <button type="button">Close</button>
          <button type="button" onKeyDown={onChipKey}>Rate meal</button>
          <input aria-label="Search" />
          {Array.from({ length: notes }, (_, i) => (
            <div key={i} data-testid="steps" style={{ overflowY: 'auto' }}><p>Step one</p></div>
          ))}
          <div data-testid="clipped" style={{ overflow: 'hidden' }}><p>Ingredients</p></div>
        </Layer>
      );
    }

    it('moves the steps by arrows, pages and to either end with focus on a button outside them', () => {
      render(<Recipe />);
      const steps = screen.getByTestId('steps');
      layOut(steps);
      press('Tab');
      expect(focused()).toBe('Close');
      // An arrow moves a fifth of what shows; a page what shows less one arrow.
      press('ArrowDown');
      expect(steps.scrollTop).toBe(60);
      press('PageDown');
      expect(steps.scrollTop).toBe(300);
      press('End');
      expect(steps.scrollTop).toBe(700);
      press('ArrowUp');
      expect(steps.scrollTop).toBe(640);
      press('PageUp');
      expect(steps.scrollTop).toBe(400);
      press('Home');
      expect(steps.scrollTop).toBe(0);
    });

    it('stops at the ends and leaves the key alone there', () => {
      render(<Recipe />);
      const steps = screen.getByTestId('steps');
      layOut(steps, { shown: 300, all: 340 });
      const down = new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true });
      document.activeElement!.dispatchEvent(down);
      expect(steps.scrollTop).toBe(40);
      expect(down.defaultPrevented).toBe(true);
      const again = new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true });
      document.activeElement!.dispatchEvent(again);
      expect(steps.scrollTop).toBe(40);
      expect(again.defaultPrevented).toBe(false);
    });

    it('glides on a single press and steps at once while a key is held', () => {
      render(<Recipe />);
      const moves = layOut(screen.getByTestId('steps'));
      press('ArrowDown');
      press('ArrowDown', { repeat: true });
      expect(moves).toEqual(['smooth', 'auto']);
    });

    it('reads every part in turn: down through the first, then the next, and up from the last', () => {
      render(<Recipe notes={2} />);
      const [first, second] = screen.getAllByTestId('steps');
      layOut(first, { shown: 300, all: 400 });
      layOut(second, { shown: 300, all: 400 });
      press('PageDown');
      press('PageDown');
      expect([first.scrollTop, second.scrollTop]).toEqual([100, 100]);
      press('ArrowUp');
      expect([first.scrollTop, second.scrollTop]).toEqual([100, 40]);
    });

    it('leaves the keys to a control that takes them, and to a box being typed in', () => {
      const chip = vi.fn((e: React.KeyboardEvent) => { e.preventDefault(); });
      render(<Recipe onChipKey={chip} />);
      const steps = screen.getByTestId('steps');
      layOut(steps);
      press('Tab');
      press('Tab');
      expect(focused()).toBe('Rate meal');
      press('ArrowDown');
      expect(chip).toHaveBeenCalledTimes(1);
      expect(steps.scrollTop).toBe(0);
      screen.getByRole('textbox', { name: 'Search' }).focus();
      press('ArrowDown');
      press('End');
      expect(steps.scrollTop).toBe(0);
    });

    it('never moves a box that only clips', () => {
      render(<Recipe notes={0} />);
      const clipped = screen.getByTestId('clipped');
      layOut(clipped);
      press('ArrowDown');
      expect(clipped.scrollTop).toBe(0);
    });

    it('on a sleeping or dimmed wall a key only wakes it', () => {
      setWallTouchGate(() => false);
      render(<Recipe />);
      const steps = screen.getByTestId('steps');
      layOut(steps);
      press('ArrowDown');
      expect(steps.scrollTop).toBe(0);
    });

    it('does nothing with no layer open', () => {
      render(<div data-testid="steps" style={{ overflowY: 'auto' }}><button type="button">Tick</button></div>);
      const steps = screen.getByTestId('steps');
      layOut(steps);
      screen.getByText('Tick').focus();
      press('ArrowDown');
      expect(steps.scrollTop).toBe(0);
    });
  });
});
