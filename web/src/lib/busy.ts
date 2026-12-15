// A button that does something slow: disabled while it runs, the reason on screen when it fails.
// The old front end's withBusy(btn, fn) of static/app.js, as a hook.
import { useCallback, useState } from 'react';
import { toast } from '../store/panel';
import { errorText } from './errors';

/**
 * Run `fn` with `setBusy(true)` meanwhile. A failure becomes an error toast with its message (not a rejection)
 * and the result is `undefined`; `setBusy(false)` comes at the end either way.
 */
export async function withBusy<T>(setBusy: (busy: boolean) => void, fn: () => Promise<T>): Promise<T | undefined> {
  setBusy(true);
  try {
    return await fn();
  } catch (e) {
    toast(errorText(e), 'error');
    return undefined;
  } finally {
    setBusy(false);
  }
}

/**
 * `busy` is true while an action `run` started is going: `<Button disabled={busy} onClick={() => { void run(async () => ...) }}>`.
 * One hook per button (or per group of buttons that must not run together). A failed action says why in a toast.
 */
export function useBusy(): { busy: boolean; run: <T>(fn: () => Promise<T>) => Promise<T | undefined> } {
  const [busy, setBusy] = useState(false);
  const run = useCallback(<T,>(fn: () => Promise<T>): Promise<T | undefined> => withBusy(setBusy, fn), []);
  return { busy, run };
}
