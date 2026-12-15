// What waits for the event stream's first moment: the old `whenLive()` of static/app.js. What the events keep up to date is asked
// for after the stream said hello (what changed before is in the answer, what changes after comes as an event, so nothing
// falls in between); a stream that does not say hello (a proxy holding it back, a failure) is not waited for long.
// store/stream.ts calls `liveHello()`, `liveLate()` and `liveReset()`; a caller that wants the data after the stream calls `whenLive()`.
// It is a file of its own so that a module that only waits (lib/http) does not pull in the stream and the pages' stores.

/** How long a hello may take before the data goes without it. */
export const LIVE_WAIT_MS = 1500;

interface Gate {
  open: boolean;
  early: boolean;
  wait: Promise<void> | null;
  release: (() => void) | null;
}

const fresh = (): Gate => ({ open: false, early: false, wait: null, release: null });
let live = fresh();

/** Resolves once the stream said hello; at once when it failed, after a moment when it is late. */
export function whenLive(): Promise<void> {
  if (live.open || live.early) return Promise.resolve();
  if (!live.wait) {
    const l = live;
    l.wait = new Promise<void>((resolve) => {
      l.release = resolve;
    });
    // the stream set off with the account list, so its hello is due about now
    setTimeout(() => liveLate(l), LIVE_WAIT_MS);
  }
  return live.wait as Promise<void>;
}

/** The hello did not come in time, or the stream failed: what waits goes on. */
export function liveLate(l: Gate = live): void {
  if (l !== live || l.open || l.early) return;
  l.early = true;
  if (l.release) l.release();
}

/** The stream said hello: true when nothing was asked for before it, so there is nothing to catch up on. */
export function liveHello(): boolean {
  const first = !live.open;
  live.open = true;
  if (live.release) live.release();
  return first && !live.early;
}

/** The login form is shown: the next login waits for its own stream, and what waits for this one is let go. */
export function liveReset(): void {
  const l = live;
  live = fresh();
  if (l.release) l.release();
}
