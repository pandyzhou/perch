// Autosave (static/app.js: savers, scheduleSave, flushSave, setSaveState). Every edit is saved by itself: a toggle or a
// dropdown at once (`schedule(0)`), a number when its field is left (`markDirty()` while typing, `schedule(200)` at
// the end), a text after a pause. The note in the top bar says 有改动… / 保存中… / 已保存 / 未保存：…. One save runs at
// a time; an edit made while it runs is saved after it. A page that is left (or reloaded for a new version) first
// `flush()`es. The things that differ between the settings (what is collected, where it goes) are given.

export type SaveKind = 'pending' | 'ok' | 'error';

export interface AutosaveOptions<B> {
  /** The body to save, from what the page holds now; throws (with the words for the user) when the input is not valid. */
  collect: () => B;
  save: (body: B) => Promise<unknown>;
  /** The note in the top bar (null clears it). */
  note: (kind: SaveKind, text: string) => void;
  /** A save the panel refused (a toast in the page). */
  failed?: (e: Error) => void;
}

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export class Autosaver<B> {
  /** There are edits that no save has taken yet. */
  dirty = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private inFlight: Promise<unknown> | null = null;

  constructor(private readonly opt: AutosaveOptions<B>) {}

  /** Edits are waiting for a save, or a save is on its way: what the server answers now would not be what the page holds. */
  get busy(): boolean {
    return this.dirty || this.inFlight !== null || this.timer !== null;
  }

  /** Something was edited; the save follows after `delay` ms (a newer edit moves it). */
  schedule(delay = 800): void {
    this.dirty = true;
    this.opt.note('pending', '有改动…');
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = setTimeout(() => { this.flush().catch(() => undefined); }, delay);
  }

  /** Something is being typed: it counts as an edit and the note says so, but the save waits for `schedule` (the field is left). */
  markDirty(): void {
    this.dirty = true;
    this.opt.note('pending', '有改动…');
  }

  /** Save now if there are pending edits; resolves when the server has them, rejects when it did not or the input is not valid. */
  async flush(): Promise<void> {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    if (this.inFlight) await this.inFlight.catch(() => undefined);
    if (!this.dirty) return;
    this.dirty = false;
    let body: B;
    try {
      body = this.opt.collect();
    } catch (e) {
      this.dirty = true;
      this.opt.note('error', `未保存：${message(e)}`);
      throw e;
    }
    this.opt.note('pending', '保存中…');
    const run = this.opt.save(body);
    this.inFlight = run;
    try {
      await run;
      if (!this.dirty) this.opt.note('ok', '已保存');
    } catch (e) {
      this.dirty = true;
      this.opt.note('error', `未保存：${message(e)}`);
      this.opt.failed?.(e instanceof Error ? e : new Error(message(e)));
      throw e;
    } finally {
      this.inFlight = null;
    }
  }

  /**
   * The page is being closed: send the edits that are not saved with a request that outlives it (`send`). Returns
   * false when the input is not valid (the browser should warn about leaving), true otherwise.
   */
  leave(send: (body: B) => void): boolean {
    if (!this.dirty) return true;
    try {
      send(this.opt.collect());
      return true;
    } catch {
      return false;
    }
  }

  /** Forget everything (a new login starts over). */
  reset(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    this.dirty = false;
  }
}
