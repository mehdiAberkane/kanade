// An answer of the Rust side for an effect that may be redone before it comes
// (KAN-89): the list read again, the queue changed. The answer to an older
// run, come after a newer one, would show the older state.

/**
 * Gives the answer of `asked` to `use`, or its error to `fail`, unless the
 * effect was cleaned up meanwhile. Returns the cleanup, for the effect to
 * return.
 */
export function whileLive<T>(
  asked: Promise<T>,
  use: (answer: T) => void,
  fail: (error: unknown) => void,
): () => void {
  let live = true;
  asked.then(
    (answer) => {
      if (live) use(answer);
    },
    (error: unknown) => {
      if (live) fail(error);
    },
  );
  return () => {
    live = false;
  };
}
