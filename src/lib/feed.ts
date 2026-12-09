// Merges several newest-first, paginated Currencycloud lists into one ordered timeline.
export type FeedEntry = { key: string; ts: number };
export type FeedPage<T> = { items: T[]; hasMore: boolean; oldestTs: number | null };
export type FeedSource<T> = { id: string; fetchPage(page: number): Promise<FeedPage<T>> };

type SourceState<T> = { source: FeedSource<T>; page: number; items: T[]; exhausted: boolean; oldestTs: number };

export class MergedFeed<T extends FeedEntry> {
  private states: SourceState<T>[];
  private shown = 0;
  private pageSize: number;

  constructor(sources: FeedSource<T>[], pageSize = 20) {
    this.pageSize = pageSize;
    this.states = sources.map((source) => ({ source, page: 0, items: [], exhausted: false, oldestTs: Infinity }));
  }

  /** Items at or after this time are known to be complete across every source. */
  private watermark(): number {
    return this.states.reduce((mark, state) => (state.exhausted ? mark : Math.max(mark, state.oldestTs)), -Infinity);
  }

  private eligible(): T[] {
    const mark = this.watermark();
    const seen = new Set<string>();
    const items: T[] = [];
    for (const state of this.states) {
      for (const item of state.items) {
        if (item.ts >= mark && !seen.has(item.key)) {
          seen.add(item.key);
          items.push(item);
        }
      }
    }
    return items.sort((a, b) => b.ts - a.ts || a.key.localeCompare(b.key));
  }

  get items(): T[] {
    return this.eligible().slice(0, this.shown);
  }

  get done(): boolean {
    return this.states.every((state) => state.exhausted) && this.eligible().length <= this.shown;
  }

  private running: Promise<void> = Promise.resolve();

  /** Shows up to one more page; overlapping calls queue so no source page is fetched twice or skipped. */
  loadMore(): Promise<void> {
    const next = this.running.then(() => this.fill());
    this.running = next.catch(() => undefined);
    return next;
  }

  private async fill(): Promise<void> {
    const target = this.shown + this.pageSize;
    for (let round = 0; round < 40 && this.eligible().length < target; round++) {
      const open = this.states.filter((state) => !state.exhausted);
      if (!open.length) break;
      const unfetched = open.filter((state) => state.page === 0);
      const batch = unfetched.length ? unfetched : [open.reduce((a, b) => (b.oldestTs > a.oldestTs ? b : a))];
      await Promise.all(batch.map((state) => this.fetch(state)));
    }
    this.shown = Math.min(target, this.eligible().length);
  }

  private async fetch(state: SourceState<T>) {
    const page = await state.source.fetchPage(state.page + 1);
    state.page += 1;
    state.items.push(...page.items);
    if (page.oldestTs !== null) state.oldestTs = Math.min(state.oldestTs, page.oldestTs);
    if (!page.hasMore) state.exhausted = true;
  }
}
