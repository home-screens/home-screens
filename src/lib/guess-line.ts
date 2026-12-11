/**
 * A line that secret guesses (a password, a grown-up code) are checked in,
 * one at a time.
 *
 * A wrong guess only counts once its hash has come back, so guesses checked
 * side by side would all pass a limit none of them had reached yet: a burst
 * got one guess each. In a line, every try meets the count the tries before
 * it left, and one hash runs at a time, so a burst cannot fill the hub's
 * worker threads either.
 *
 * The work a route hands to `inTurn` must ask its limiter again as its first
 * step: the tries ahead of it may have used up the guesses while it waited.
 *
 * `maxWaiting` is how many tries may stand in the line. Past it a try is
 * turned away unchecked (`inTurn` answers null): a person sends one at a
 * time, and a burst must not queue work without end.
 */
export interface GuessLine {
  /** Runs `work` after every try ahead of it, or answers null when the line is full. */
  inTurn<T>(work: () => Promise<T>): Promise<T> | null;
}

export function createGuessLine(maxWaiting: number): GuessLine {
  let line: Promise<unknown> = Promise.resolve();
  let waiting = 0;

  return {
    inTurn<T>(work: () => Promise<T>): Promise<T> | null {
      if (waiting >= maxWaiting) return null;
      waiting++;
      const turn = line.then(work).finally(() => { waiting--; });
      // The line itself never rejects, so one try that throws does not
      // refuse every try behind it.
      line = turn.catch(() => {});
      return turn;
    },
  };
}
