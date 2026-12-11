/**
 * Calls `fn` at most once per `interval` ms, always with the latest arguments,
 * and always delivers the final call (trailing edge) so the last cursor position
 * isn't lost when the pointer stops.
 */
export function throttle<A extends unknown[]>(
  fn: (...args: A) => void,
  interval: number,
  clock: { now(): number; setTimeout(cb: () => void, ms: number): unknown; clearTimeout(id: unknown): void } = {
    now: () => performance.now(),
    setTimeout: (cb, ms) => setTimeout(cb, ms),
    clearTimeout: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
  },
): { call(...args: A): void; cancel(): void } {
  let last = -Infinity;
  let pending: A | null = null;
  let timer: unknown = null;

  const flush = () => {
    timer = null;
    if (!pending) return;
    const args = pending;
    pending = null;
    last = clock.now();
    fn(...args);
  };

  return {
    call(...args: A) {
      pending = args;
      const wait = interval - (clock.now() - last);
      if (wait <= 0) {
        if (timer !== null) {
          clock.clearTimeout(timer);
          timer = null;
        }
        flush();
      } else if (timer === null) {
        timer = clock.setTimeout(flush, wait);
      }
    },
    cancel() {
      if (timer !== null) clock.clearTimeout(timer);
      timer = null;
      pending = null;
    },
  };
}
