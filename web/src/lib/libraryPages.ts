import { libPageCount, type LibItem } from './library';

export interface LibraryPageData {
  items: LibItem[];
  total: number;
}

export const HISTORY_LIMIT = 10;
const MAX_AGE = 60_000;

interface Entry {
  result: Promise<LibraryPageData>;
  started: number;
}

// One instance per filter set and library generation. Only the list is prefetched,
// never the originals. Speculative pages don't evict pages the user actually saw.
export class LibraryPages {
  private visited = new Map<number, Entry>();
  private neighbours = new Map<number, Entry>();

  private fresh(page: number): Entry | undefined {
    const entry = this.visited.get(page) ?? this.neighbours.get(page);
    if (entry && performance.now() - entry.started < MAX_AGE) return entry;
    this.visited.delete(page);
    this.neighbours.delete(page);
    return undefined;
  }

  async read(page: number, load: (page: number) => Promise<LibraryPageData>): Promise<LibraryPageData> {
    const cached = this.fresh(page);
    const entry = cached ?? { started: performance.now(), result: load(page) };
    const data = await entry.result;
    if (page <= libPageCount(data.total)) {
      this.neighbours.delete(page);
      this.visited.delete(page);
      this.visited.set(page, entry);
      if (this.visited.size > HISTORY_LIMIT) this.visited.delete(this.visited.keys().next().value!);
    }
    return data;
  }

  prefetch(page: number, total: number, load: (page: number) => Promise<LibraryPageData>): void {
    const last = libPageCount(total);
    for (const n of this.neighbours.keys()) {
      if (Math.abs(n - page) !== 1 || n > last) this.neighbours.delete(n);
    }
    for (const n of [page - 1, page + 1]) {
      if (n < 1 || n > last || this.fresh(n)) continue;
      const entry = { started: performance.now(), result: load(n) };
      this.neighbours.set(n, entry);
      // A failed background request should not show a toast or poison a later visit.
      void entry.result.catch(() => {
        if (this.neighbours.get(n) === entry) this.neighbours.delete(n);
      });
    }
  }
}
