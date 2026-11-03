import type { TimelineItemView } from '#src/generated/protocol';

import type { CoreClient } from '#lib/core/client.svelte.js';

import {
  RoomTimeline,
  type BackwardPaginationState,
  type ForwardPaginationState,
  type TimelineMode,
  type TimelineSnapshot,
} from './timeline.svelte.js';

// Copy MAX_EMPTY_REFILLS safety. 20 is arbitrary. Est. max 10 child rooms
const MAX_BACKWARD_RETARGET_ROUNDS = 20;

const MERGED_MODE: TimelineMode = { kind: 'live' };

type ChildEntry = readonly [roomId: string, timeline: RoomTimeline];

interface MergedView {
  items: readonly TimelineItemView[];
  itemRoomIds: WeakMap<TimelineItemView, string>;
}

// The core gives read_marker/timeline_start a timestamp of 0, a position
// within one room's own list rather than a real moment in time. Sorting by
// raw timestamp would send it to the top of the merged feed. Anchors each
// one to its nearest real neighbor instead, so it merges in where it
// belongs.
function anchoredSortKeys(items: readonly TimelineItemView[]): readonly number[] {
  const isAnchor = items.map(
    (item) => item.content.kind === 'read_marker' || item.content.kind === 'timeline_start'
  );
  const keys: (number | null)[] = items.map((item, index) =>
    isAnchor[index] ? null : item.timestamp
  );

  let next: number | null = null;
  for (let index = items.length - 1; index >= 0; index -= 1) {
    if (isAnchor[index]) keys[index] = next;
    else next = keys[index];
  }
  let prev: number | null = null;
  for (let index = 0; index < items.length; index += 1) {
    if (keys[index] === null) keys[index] = prev;
    else if (!isAnchor[index]) prev = keys[index];
  }

  return keys.map((key) => key ?? 0);
}

// Timestamp of the oldest real item a child holds, or +Infinity when it holds none.
function oldestLoadedTimestamp(items: readonly TimelineItemView[]): number {
  const oldest = items.find(
    (item) =>
      item.content.kind !== 'read_marker' &&
      item.content.kind !== 'timeline_start' &&
      item.content.kind !== 'date_divider'
  );
  return oldest?.timestamp ?? Number.POSITIVE_INFINITY;
}

// Combines one RoomTimeline per child room into a single live view shaped
// like TimelineSnapshot, so TimelineList.svelte can render a merge the same
// way it renders a real room's timeline.

// itemRoomIds keys by item identity (WeakMap), not item.id. item.id is only
// unique within one room's own timeline, so two children's items can share
// an id
export class MergedTimeline implements TimelineSnapshot {
  loading = $state(false);
  hasSnapshot = $state(false);
  forwardPagination = $state<ForwardPaginationState>('idle');
  error = $state<string | null>(null);
  readonly mode: TimelineMode = MERGED_MODE;
  // A merged timeline is always live: it has no unread-resume mode or read marker.
  readonly resumingLive = false;
  readonly readMarkerEventId: string | null = null;
  readonly canResumeLive = false;
  readonly reachesLatest = true;

  private children = $state.raw<readonly ChildEntry[]>([]);
  private paginating = $state(false);
  private session = 0;

  // Built from the children's own items, so the merge always reflects what
  // each child currently holds regardless of the order diffs are applied in.
  // items and itemRoomIds come from the same computation. Memoized by hand
  // instead of with $derived: a derived belongs to the effect that was running
  // when it was created and freezes once that effect is destroyed, while this
  // instance is cached for the whole session but first created inside
  // whichever page renders it. The reads below stay tracked by the caller.
  private memo: {
    children: readonly ChildEntry[];
    itemLists: ReadonlyArray<readonly TimelineItemView[]>;
    exhausted: readonly boolean[];
    view: MergedView;
  } | null = null;

  constructor(private readonly core: CoreClient) {}

  private readView(): MergedView {
    const children = this.children;
    const itemLists = children.map(([, timeline]) => timeline.items);
    const exhausted = children.map(([, timeline]) => timeline.backwardPagination === 'end');
    const memo = this.memo;
    if (
      memo !== null &&
      memo.children === children &&
      memo.itemLists.every((items, index) => items === itemLists[index]) &&
      memo.exhausted.every((end, index) => end === exhausted[index])
    ) {
      return memo.view;
    }
    const view = this.computeView();
    this.memo = { children, itemLists, exhausted, view };
    return view;
  }

  // Items at or after the frontier: older history that some child has not
  // paginated far enough to cover is held back.
  get items(): readonly TimelineItemView[] {
    return this.readView().items;
  }

  // Extra field beyond TimelineSnapshot. RoomTimeline has no equivalent.
  get itemRoomIds(): WeakMap<TimelineItemView, string> {
    return this.readView().itemRoomIds;
  }

  // 'loading' while a pagination round is in flight, 'end' once every child
  // is exhausted. Not mirrored from the children, which would fight each
  // child's settle-timer flicker guard.
  get backwardPagination(): BackwardPaginationState {
    if (this.paginating) return 'loading';
    return this.allChildrenAtEnd() ? 'end' : 'idle';
  }

  async start(childRoomIds: readonly string[], hiddenEvents = false): Promise<void> {
    const session = ++this.session;
    const previousChildren = this.children;
    this.children = [];
    this.paginating = false;
    this.loading = true;
    this.error = null;
    this.hasSnapshot = false;
    this.forwardPagination = 'idle';

    await Promise.all(previousChildren.map(([, timeline]) => timeline.stop()));
    if (session !== this.session) return;

    const roomIds = childRoomIds.filter((roomId, index) => childRoomIds.indexOf(roomId) === index);
    const entries: readonly ChildEntry[] = roomIds.map((roomId) => [
      roomId,
      new RoomTimeline(this.core),
    ]);
    this.children = entries;

    // Defensive catch in addition to what's present in RoomTimeline.start()
    const settled = await Promise.allSettled(
      entries.map(([roomId, timeline]) =>
        timeline.start(roomId, null, hiddenEvents).catch((error: unknown) => {
          console.warn('[sable rooms] a merged timeline child failed to subscribe', {
            roomId,
            error,
          });
          throw error;
        })
      )
    );

    if (session !== this.session) {
      for (const [, timeline] of entries) void timeline.stop();
      return;
    }

    this.children = entries.filter(([roomId, timeline], index) => {
      const rejected = settled[index].status === 'rejected';
      const ok = !rejected && timeline.hasSnapshot;
      if (!ok && !rejected) {
        console.warn('[sable rooms] a merged timeline child failed to subscribe', {
          roomId,
          error: timeline.error,
        });
      }
      return ok;
    });

    if (this.children.length === 0) {
      // Every child failed to subscribe
      this.error = 'load_failed';
      this.loading = false;
      return;
    }

    this.hasSnapshot = true;
    this.loading = false;
  }

  async paginateBackward(count: number): Promise<boolean> {
    if (this.children.length === 0 || this.allChildrenAtEnd()) return true;

    const session = this.session;
    this.paginating = true;

    try {
      const before = this.items.length;
      for (let round = 0; round < MAX_BACKWARD_RETARGET_ROUNDS; round += 1) {
        const target = this.shallowestNonEndChild();
        if (!target) break;

        const [roomId, timeline] = target;
        try {
          await timeline.paginateBackward(count);
        } catch (error) {
          console.warn('[sable rooms] a merged timeline child failed to paginate backward', {
            roomId,
            error,
          });
          break;
        }
        if (session !== this.session) return false;

        const revealed = this.items.length - before;
        if (this.allChildrenAtEnd() || (revealed >= count && !this.hasHeldBackItems())) break;
      }
    } finally {
      if (session === this.session) this.paginating = false;
    }
    return this.backwardPagination === 'end';
  }

  paginateForward(_count: number): Promise<boolean> {
    return Promise.resolve(true);
  }

  async stop(): Promise<void> {
    this.session += 1;
    const children = this.children;
    this.children = [];
    this.paginating = false;
    this.loading = false;
    this.hasSnapshot = false;
    this.forwardPagination = 'idle';
    this.error = null;
    await Promise.all(children.map(([, timeline]) => timeline.stop()));
  }

  private computeView(): MergedView {
    const pairs: Array<readonly [item: TimelineItemView, roomId: string, sortKey: number]> = [];
    for (const [roomId, timeline] of this.children) {
      const items = timeline.items;
      const sortKeys = anchoredSortKeys(items);
      for (const [index, item] of items.entries()) pairs.push([item, roomId, sortKeys[index]]);
    }
    pairs.sort((a, b) => a[2] - b[2]);

    const frontier = this.frontier();
    const merged: TimelineItemView[] = [];
    const roomIds = new WeakMap<TimelineItemView, string>();
    for (const [item, roomId, sortKey] of pairs) {
      if (sortKey < frontier) continue;
      merged.push(item);
      roomIds.set(item, roomId);
    }
    return { items: merged, itemRoomIds: roomIds };
  }

  // The newest of the non-exhausted children's oldest loaded items. History
  // older than this still has an unfetched gap in at least one child. A
  // non-exhausted child with nothing loaded has an unfetched gap everywhere.
  private frontier(): number {
    let frontier = Number.NEGATIVE_INFINITY;
    for (const [, timeline] of this.children) {
      if (timeline.backwardPagination === 'end') continue;
      frontier = Math.max(frontier, oldestLoadedTimestamp(timeline.items));
    }
    return frontier;
  }

  private hasHeldBackItems(): boolean {
    let total = 0;
    for (const [, timeline] of this.children) total += timeline.items.length;
    return total > this.items.length;
  }

  private shallowestNonEndChild(): ChildEntry | null {
    let best: ChildEntry | null = null;
    let bestTimestamp = Number.NEGATIVE_INFINITY;
    for (const entry of this.children) {
      const [, timeline] = entry;
      if (timeline.backwardPagination === 'end') continue;
      const timestamp = oldestLoadedTimestamp(timeline.items);
      if (best === null || timestamp > bestTimestamp) {
        bestTimestamp = timestamp;
        best = entry;
      }
    }
    return best;
  }

  private allChildrenAtEnd(): boolean {
    if (this.children.length === 0) return false;
    return this.children.every(([, timeline]) => timeline.backwardPagination === 'end');
  }
}

// Same pattern as ActiveRoomTimeline, but keyed by merge id too
export class ActiveMergedTimeline {
  readonly timeline: MergedTimeline;
  private owner: symbol | null = null;

  constructor(core: CoreClient) {
    this.timeline = new MergedTimeline(core);
  }

  async start(owner: symbol, childRoomIds: readonly string[], hiddenEvents = false): Promise<void> {
    this.owner = owner;
    await this.timeline.start(childRoomIds, hiddenEvents);
  }

  stop(owner: symbol): Promise<void> {
    if (this.owner !== owner) return Promise.resolve();
    this.owner = null;
    return this.timeline.stop();
  }
}

const sharedMergedTimelines = new WeakMap<
  CoreClient,
  ReadonlyArray<readonly [mergeId: string, active: ActiveMergedTimeline]>
>();

export function activeMergedTimeline(core: CoreClient, mergeId: string): ActiveMergedTimeline {
  const perClient = sharedMergedTimelines.get(core) ?? [];
  const existing = perClient.find(([id]) => id === mergeId);
  if (existing) return existing[1];

  const active = new ActiveMergedTimeline(core);
  sharedMergedTimelines.set(core, [...perClient, [mergeId, active]]);
  return active;
}
