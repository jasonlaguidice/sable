import type { SubscriptionId, TimelineItemView } from '#src/generated/protocol';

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

// Combines one RoomTimeline per child room into a single live view shaped
// like TimelineSnapshot, so TimelineList.svelte can render a merge the same
// way it renders a real room's timeline.

// itemRoomIds keys by item identity (WeakMap), not item.id. item.id is only
// unique within one room's own timeline, so two children's items can share
// an id
export class MergedTimeline implements TimelineSnapshot {
  items = $state.raw<readonly TimelineItemView[]>([]);
  // Extra field beyond TimelineSnapshot. RoomTimeline has no equivalent.
  itemRoomIds = $state.raw<WeakMap<TimelineItemView, string>>(new WeakMap());
  loading = $state(false);
  hasSnapshot = $state(false);
  // Set explicitly in paginateBackward/stop, since mirroring children's own
  // pagination state would fight each child's settle-timer flicker guard.
  backwardPagination = $state<BackwardPaginationState>('idle');
  forwardPagination = $state<ForwardPaginationState>('idle');
  error = $state<string | null>(null);
  readonly mode: TimelineMode = MERGED_MODE;
  // A merged timeline is always live: it has no unread-resume mode or read marker.
  readonly resumingLive = false;
  readonly readMarkerEventId: string | null = null;
  readonly canResumeLive = false;
  readonly reachesLatest = true;

  private children: readonly ChildEntry[] = [];
  private stopCoreEvents: (() => void) | null = null;
  private session = 0;

  constructor(private readonly core: CoreClient) {}

  async start(childRoomIds: readonly string[], hiddenEvents = false): Promise<void> {
    const session = ++this.session;
    this.detachCoreListener();
    const previousChildren = this.children;
    this.children = [];
    this.items = [];
    this.itemRoomIds = new WeakMap();
    this.loading = true;
    this.error = null;
    this.hasSnapshot = false;
    this.backwardPagination = 'idle';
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

    this.attachCoreListener();
    this.recompute();
    this.hasSnapshot = true;
    this.loading = false;
  }

  async paginateBackward(count: number): Promise<boolean> {
    if (this.backwardPagination === 'end') return true;
    if (this.children.length === 0) return true;

    const session = this.session;
    this.backwardPagination = 'loading';

    try {
      for (let round = 0; round < MAX_BACKWARD_RETARGET_ROUNDS; round += 1) {
        const target = this.oldestNonEndChild();
        if (!target) break;

        const [roomId, timeline] = target;
        const before = this.items.length;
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
        if (this.allChildrenAtEnd() || revealed >= count) break;
      }
    } finally {
      if (session === this.session) {
        this.backwardPagination = this.allChildrenAtEnd() ? 'end' : 'idle';
      }
    }
    return this.backwardPagination === 'end';
  }

  paginateForward(_count: number): Promise<boolean> {
    return Promise.resolve(true);
  }

  async stop(): Promise<void> {
    this.session += 1;
    this.detachCoreListener();
    const children = this.children;
    this.children = [];
    this.items = [];
    this.itemRoomIds = new WeakMap();
    this.loading = false;
    this.hasSnapshot = false;
    this.backwardPagination = 'idle';
    this.forwardPagination = 'idle';
    this.error = null;
    await Promise.all(children.map(([, timeline]) => timeline.stop()));
  }

  private recompute(): void {
    const pairs: Array<readonly [item: TimelineItemView, roomId: string, sortKey: number]> = [];
    for (const [roomId, timeline] of this.children) {
      const items = timeline.items;
      const sortKeys = anchoredSortKeys(items);
      for (const [index, item] of items.entries()) pairs.push([item, roomId, sortKeys[index]]);
    }
    pairs.sort((a, b) => a[2] - b[2]);

    const merged: TimelineItemView[] = [];
    const roomIds = new WeakMap<TimelineItemView, string>();
    for (const [item, roomId] of pairs) {
      merged.push(item);
      roomIds.set(item, roomId);
    }
    this.items = merged;
    this.itemRoomIds = roomIds;
  }

  private attachCoreListener(): void {
    this.detachCoreListener();
    const subscriptionIds = this.children
      .map(([, timeline]) => timeline.subscriptionId)
      .filter((id): id is SubscriptionId => id !== null);
    this.stopCoreEvents = this.core.subscribeEvents((event) => {
      if (event.type !== 'timeline_diff') return;
      if (!subscriptionIds.includes(event.subscription)) return;
      this.recompute();
    });
  }

  private detachCoreListener(): void {
    this.stopCoreEvents?.();
    this.stopCoreEvents = null;
  }

  private oldestNonEndChild(): ChildEntry | null {
    let best: ChildEntry | null = null;
    let bestTimestamp = Number.POSITIVE_INFINITY;
    for (const entry of this.children) {
      const [, timeline] = entry;
      if (timeline.backwardPagination === 'end') continue;
      const timestamp = timeline.items[0]?.timestamp ?? Number.NEGATIVE_INFINITY;
      if (best === null || timestamp < bestTimestamp) {
        bestTimestamp = timestamp;
        best = entry;
      }
    }
    return best;
  }

  private allChildrenAtEnd(): boolean {
    if (this.children.length === 0) return true;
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
