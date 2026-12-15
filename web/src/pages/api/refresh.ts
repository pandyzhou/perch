// When the API tab asks the panel again after an `openai` event (tokens or usage changed): at most once a
// second, and only while the tab shows. Behaves as apiOnEvent() of the old app.js; no polling.

export class EventThrottle {
  /** When the last load started (ms). */
  private last = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    /** Loads the data; it must call `started()` first. */
    private readonly load: () => void,
    /** Whether the tab shows now. */
    private readonly visible: () => boolean,
    private readonly now: () => number = Date.now,
  ) {}

  /** A load is starting: the second's wait counts from here. */
  started(): void {
    this.last = this.now();
  }

  /**
   * An `openai` event. Hidden tab: nothing (the tab loads when it is opened). Within a second of the last
   * load: one load when the second is over (more events meanwhile make no more). Else: now.
   */
  onEvent(): void {
    if (!this.visible()) return;
    const wait = this.last + 1000 - this.now();
    if (wait <= 0) { this.load(); return; }
    if (!this.timer) {
      this.timer = setTimeout(() => {
        this.timer = null;
        if (this.visible()) this.load();
      }, wait);
    }
  }

  /** The tab is gone: no more loads. */
  dispose(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
}
