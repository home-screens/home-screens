/**
 * Script features the code uses that a smart TV's own browser may lack.
 *
 * The wall is opened in TV browsers as old as Chromium 85 (2022 Samsung),
 * which cannot be updated. The build target in package.json rewrites newer
 * syntax for them, but not missing functions: without these a module that
 * calls one crashes on that TV alone (the timetable did, on `findLastIndex`).
 * Each import does nothing in a browser that already has the feature.
 *
 * Add a line here when wall code starts using a function newer than
 * Chromium 85.
 */
import 'core-js/actual/array/at';
import 'core-js/actual/array/find-last';
import 'core-js/actual/array/find-last-index';
import 'core-js/actual/array/to-reversed';
import 'core-js/actual/array/to-sorted';
import 'core-js/actual/array/to-spliced';
import 'core-js/actual/array/with';
import 'core-js/actual/string/at';
import 'core-js/actual/object/has-own';
import 'core-js/actual/object/group-by';
import 'core-js/actual/promise/with-resolvers';
import 'core-js/actual/structured-clone';

if (typeof AbortSignal !== 'undefined') {
  if (typeof AbortSignal.timeout !== 'function') {
    AbortSignal.timeout = (ms: number): AbortSignal => {
      const controller = new AbortController();
      setTimeout(() => controller.abort(new DOMException('The operation timed out.', 'TimeoutError')), ms);
      return controller.signal;
    };
  }
  if (typeof AbortSignal.any !== 'function') {
    AbortSignal.any = (signals: Iterable<AbortSignal>): AbortSignal => {
      const controller = new AbortController();
      for (const signal of signals) {
        if (signal.aborted) {
          controller.abort(signal.reason);
          break;
        }
        signal.addEventListener('abort', () => controller.abort(signal.reason), { once: true });
      }
      return controller.signal;
    };
  }
}
