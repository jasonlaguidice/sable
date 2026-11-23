import { expect, test, vi } from 'vitest';

import type { CoreEvent, TimelineFocusView, TimelineItemView } from '#src/generated/protocol';
import type { CoreClient } from '#lib/core/client.svelte.js';

import {
  activeMergedTimeline,
  ActiveMergedTimeline,
  MergedTimeline,
} from './merged-timeline.svelte';
import { withRowFields } from '#lib/features/room/timeline/row-fixtures.js';

function item(id: string, timestamp: number, eventId = `$${id}`): TimelineItemView {
  return withRowFields({
    id,
    event_id: eventId,
    transaction_id: null,
    send_state: null,
    sender: '@alice:example.org',
    sender_name: 'Alice',
    sender_avatar: null,
    timestamp,
    content: {
      kind: 'message',
      body: id,
      html: id,
      msgtype: 'text',
      edited: false,
      jumbo: null,
    },
    in_reply_to: null,
    thread_root: null,
    thread_summary: null,
    reactions: [],
    is_own: false,
    read_by: [],
    read_timestamps: {},
    per_message_profile: null,
    bundled_link_previews: [],
    link_previews_removed: null,
    shared_by: null,
    redacted_on_ban: null,
    mention: 'none',
    forwarded: null,
    forum_title: null,
    shield: null,
  });
}

function virtualItem(id: string, kind: 'read_marker' | 'timeline_start'): TimelineItemView {
  return withRowFields({
    id,
    event_id: null,
    transaction_id: null,
    send_state: null,
    sender: null,
    sender_name: null,
    sender_avatar: null,
    timestamp: 0,
    content: { kind },
    in_reply_to: null,
    thread_root: null,
    thread_summary: null,
    reactions: [],
    is_own: false,
    read_by: [],
    read_timestamps: {},
    per_message_profile: null,
    bundled_link_previews: [],
    link_previews_removed: null,
    shared_by: null,
    redacted_on_ban: null,
    mention: 'none',
    forwarded: null,
    forum_title: null,
    shield: null,
  });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((next, fail) => {
    resolve = next;
    reject = fail;
  });
  return { promise, resolve, reject };
}

// A per-room-configurable fake `CoreClient`. Each room can be given an
// initial snapshot and a queue of backward-pagination pages; a room in
// `failRooms` rejects `subscribeTimeline`. Mirrors the emit-then-resolve
// ordering `timeline.svelte.test.ts`'s own `FakeCore` uses (a
// `timeline_pagination` status event, then the `timeline_diff`, before the
// `paginate` rpc call's own promise resolves) so a live-mode settle
// completes synchronously within the same `await`, matching real
// `RoomTimeline` behavior without needing fake timers.
class FakeCore {
  private readonly listeners = new Set<(event: CoreEvent) => void>();
  private nextSubscription = 1;
  readonly failRooms = new Set<string>();
  readonly itemsByRoom = new Map<string, TimelineItemView[]>();
  readonly historyByRoom = new Map<string, TimelineItemView[][]>();
  readonly subscriptionRoomIds = new Map<number, string>();
  readonly subscribeCalls: Array<{
    roomId: string;
    focus: TimelineFocusView;
    hiddenEvents: boolean;
  }> = [];
  readonly paginateCalls: Array<{ subscription: number; roomId: string }> = [];
  readonly unsubscribed: number[] = [];

  readMarker(_roomId: string): Promise<string | null> {
    return Promise.resolve('$read');
  }

  subscribeEvents(listener: (event: CoreEvent) => void) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  subscribeTimeline(
    roomId: string,
    focus: TimelineFocusView,
    hiddenEvents = false
  ): Promise<{
    subscription: number;
    items: TimelineItemView[];
    aggregations: TimelineItemView[];
  }> {
    this.subscribeCalls.push({ roomId, focus, hiddenEvents });
    if (this.failRooms.has(roomId)) {
      return Promise.reject(new Error(`subscribe failed for ${roomId}`));
    }
    const subscription = this.nextSubscription;
    this.nextSubscription += 1;
    this.subscriptionRoomIds.set(subscription, roomId);
    return Promise.resolve({
      subscription,
      items: this.itemsByRoom.get(roomId) ?? [],
      aggregations: [],
    });
  }

  paginate(
    subscription: number,
    direction: 'backward' | 'forward'
  ): Promise<{ direction: 'backward' | 'forward'; reached_end: boolean }> {
    const roomId = this.subscriptionRoomIds.get(subscription);
    if (roomId === undefined) throw new Error(`unknown subscription ${String(subscription)}`);
    this.paginateCalls.push({ subscription, roomId });

    const pages = this.historyByRoom.get(roomId) ?? [];
    const page = pages.shift();
    if (!page || page.length === 0) {
      return Promise.resolve({ direction, reached_end: true });
    }

    this.emit({
      type: 'timeline_pagination',
      subscription,
      loading: false,
      reached_start: true,
    });
    for (const value of page)
      this.emit({
        type: 'timeline_diff',
        subscription,
        diffs: [{ op: 'push_front', value }],
      });
    return Promise.resolve({ direction, reached_end: pages.length === 0 });
  }

  unsubscribe(subscription: number) {
    this.unsubscribed.push(subscription);
    return Promise.resolve();
  }

  emit(event: CoreEvent) {
    for (const listener of this.listeners) listener(event);
  }

  get rpc() {
    return {
      timeline: {
        subscribe: (params: {
          room_id: string;
          focus: TimelineFocusView;
          hidden_events: boolean;
        }) => this.subscribeTimeline(params.room_id, params.focus, params.hidden_events),
        paginate: (params: { subscription: number; direction: 'backward' | 'forward' }) =>
          this.paginate(params.subscription, params.direction),
        unsubscribe: (params: { subscription: number }) => this.unsubscribe(params.subscription),
        readMarker: (params: { room_id: string }) => this.readMarker(params.room_id),
      },
    };
  }
}

// Children with no queued history report their start on the first pagination,
// which lifts the merge's frontier so every loaded item shows.
async function startExhausted(merged: MergedTimeline, roomIds: string[]): Promise<void> {
  await merged.start(roomIds);
  await merged.paginateBackward(1);
}

function core(): CoreClient {
  return new FakeCore() as unknown as CoreClient;
}

test('merges items from every child into one timestamp-ordered array', async () => {
  const fake = new FakeCore();
  fake.itemsByRoom.set('!a:example.org', [item('a-2', 20), item('a-3', 30)]);
  fake.itemsByRoom.set('!b:example.org', [item('b-1', 10), item('b-4', 40)]);
  const merged = new MergedTimeline(fake as unknown as CoreClient);

  await startExhausted(merged, ['!a:example.org', '!b:example.org']);

  expect(merged.items.map((entry) => entry.id)).toEqual(['b-1', 'a-2', 'a-3', 'b-4']);
  expect(merged.hasSnapshot).toBe(true);
  expect(merged.loading).toBe(false);
  expect(merged.mode).toEqual({ kind: 'live' });
});

test('a child room read_marker merges in next to its own neighbors, not at timestamp 0', async () => {
  const fake = new FakeCore();
  // The core gives read_marker/timeline_start a raw timestamp of 0. Left
  // uncorrected, sorting the merge by that raw value would put b-marker
  // before every other item here, including b-old. That lands the initial
  // scroll target far above where B actually left off reading.
  fake.itemsByRoom.set('!a:example.org', [item('a-1', 5000), item('a-2', 6000)]);
  fake.itemsByRoom.set('!b:example.org', [
    item('b-old', 1000),
    virtualItem('b-marker', 'read_marker'),
    item('b-new', 2000),
  ]);
  const merged = new MergedTimeline(fake as unknown as CoreClient);

  await startExhausted(merged, ['!a:example.org', '!b:example.org']);

  expect(merged.items.map((entry) => entry.id)).toEqual([
    'b-old',
    'b-marker',
    'b-new',
    'a-1',
    'a-2',
  ]);
});

test('itemRoomIds attributes every item to its real child room, collision-safe', async () => {
  const fake = new FakeCore();
  // Both rooms independently produce an item with the same `id` (matching
  // matrix-sdk-ui's per-timeline-instance unique_id counters in practice).
  // itemRoomIds must still tell them apart since it's keyed by the item
  // object itself, not the (possibly colliding) id string.
  fake.itemsByRoom.set('!a:example.org', [item('dup', 10, '$a-event')]);
  fake.itemsByRoom.set('!b:example.org', [item('dup', 20, '$b-event')]);
  const merged = new MergedTimeline(fake as unknown as CoreClient);

  await startExhausted(merged, ['!a:example.org', '!b:example.org']);

  const fromA = merged.items.find((entry) => entry.event_id === '$a-event');
  const fromB = merged.items.find((entry) => entry.event_id === '$b-event');
  if (!fromA || !fromB) throw new Error('expected both colliding items in the merge');

  expect(merged.itemRoomIds.get(fromA)).toBe('!a:example.org');
  expect(merged.itemRoomIds.get(fromB)).toBe('!b:example.org');
});

test('hasSnapshot only flips once every child has reported its own snapshot', async () => {
  const fake = new FakeCore();
  const pendingA = deferred<{
    subscription: number;
    items: TimelineItemView[];
    aggregations: TimelineItemView[];
  }>();
  const pendingB = deferred<{
    subscription: number;
    items: TimelineItemView[];
    aggregations: TimelineItemView[];
  }>();
  let call = 0;
  fake.subscribeTimeline = (_roomId, _focus, _hiddenEvents) => {
    call += 1;
    return call === 1 ? pendingA.promise : pendingB.promise;
  };
  const merged = new MergedTimeline(fake as unknown as CoreClient);

  const start = merged.start(['!a:example.org', '!b:example.org']);
  expect(merged.loading).toBe(true);
  expect(merged.hasSnapshot).toBe(false);

  pendingA.resolve({
    subscription: 1,
    items: [item('a-1', 10)],
    aggregations: [],
  });
  await Promise.resolve();
  await Promise.resolve();
  expect(merged.hasSnapshot).toBe(false);

  pendingB.resolve({
    subscription: 2,
    items: [item('b-1', 20)],
    aggregations: [],
  });
  await start;
  fake.subscriptionRoomIds.set(1, '!a:example.org');
  fake.subscriptionRoomIds.set(2, '!b:example.org');
  await merged.paginateBackward(1);

  expect(merged.hasSnapshot).toBe(true);
  expect(merged.items).toHaveLength(2);
});

test('backward pagination targets the child whose oldest loaded item is the newest', async () => {
  const fake = new FakeCore();
  fake.itemsByRoom.set('!a:example.org', [item('a-recent', 1000)]);
  fake.itemsByRoom.set('!b:example.org', [item('b-recent', 100)]);
  // A is the shallowest child (its oldest loaded item is 1000, newer than B's 100).
  fake.historyByRoom.set('!a:example.org', [[item('a-old', 50)]]);
  const merged = new MergedTimeline(fake as unknown as CoreClient);
  await merged.start(['!a:example.org', '!b:example.org']);

  expect(merged.items.map((entry) => entry.id)).toEqual(['a-recent']);

  await merged.paginateBackward(1);

  // A is exhausted after its page, but a-old predates B's loaded depth, so B
  // is paginated next and a-old is revealed once B reports its start.
  expect(fake.paginateCalls.map((call) => call.roomId)).toEqual([
    '!a:example.org',
    '!b:example.org',
  ]);
  expect(merged.items.map((entry) => entry.id)).toEqual(['a-old', 'b-recent', 'a-recent']);
});

test('backward pagination re-targets to the next-shallowest child across multiple rounds', async () => {
  const fake = new FakeCore();
  fake.itemsByRoom.set('!a:example.org', [item('a-recent', 1000)]);
  fake.itemsByRoom.set('!b:example.org', [item('b-recent', 900)]);
  fake.historyByRoom.set('!a:example.org', [[item('a-old', 400)]]);
  fake.historyByRoom.set('!b:example.org', [[item('b-old', 500)]]);
  const merged = new MergedTimeline(fake as unknown as CoreClient);
  await merged.start(['!a:example.org', '!b:example.org']);

  const reachedEnd = await merged.paginateBackward(5);

  expect(fake.paginateCalls.map((call) => call.roomId)).toEqual([
    '!a:example.org',
    '!b:example.org',
  ]);
  expect(merged.items.map((entry) => entry.id)).toEqual(['a-old', 'b-old', 'b-recent', 'a-recent']);
  expect(reachedEnd).toBe(true);
  expect(merged.backwardPagination).toBe('end');
});

test('items older than the frontier stay hidden until the shallow child is paginated past them', async () => {
  const fake = new FakeCore();
  fake.itemsByRoom.set('!a:example.org', [item('a-700', 700), item('a-1000', 1000)]);
  fake.itemsByRoom.set('!b:example.org', [item('b-100', 100), item('b-900', 900)]);
  fake.historyByRoom.set('!a:example.org', [[item('a-500', 500)], [item('a-200', 200)]]);
  const merged = new MergedTimeline(fake as unknown as CoreClient);
  await merged.start(['!a:example.org', '!b:example.org']);

  expect(merged.items.map((entry) => entry.id)).toEqual(['a-700', 'b-900', 'a-1000']);

  const reachedEnd = await merged.paginateBackward(1);

  expect(fake.paginateCalls.map((call) => call.roomId)).toEqual([
    '!a:example.org',
    '!a:example.org',
  ]);
  expect(merged.items.map((entry) => entry.id)).toEqual([
    'b-100',
    'a-200',
    'a-500',
    'a-700',
    'b-900',
    'a-1000',
  ]);
  expect(reachedEnd).toBe(false);
  expect(merged.backwardPagination).toBe('idle');
});

test('backwardPagination reads loading while a pagination round is in flight', async () => {
  const fake = new FakeCore();
  fake.itemsByRoom.set('!a:example.org', [item('a-1', 10)]);
  const pending = deferred<{ direction: 'backward'; reached_end: boolean }>();
  fake.paginate = (subscription, _direction) => {
    fake.paginateCalls.push({ subscription, roomId: '!a:example.org' });
    return pending.promise;
  };
  const merged = new MergedTimeline(fake as unknown as CoreClient);
  await merged.start(['!a:example.org']);

  const done = merged.paginateBackward(5);
  expect(merged.backwardPagination).toBe('loading');
  pending.resolve({ direction: 'backward', reached_end: true });
  await done;

  expect(merged.backwardPagination).toBe('end');
});

test('merged items reflect a child diff regardless of listener registration order', async () => {
  const fake = new FakeCore();
  fake.itemsByRoom.set('!a:example.org', [item('a-1', 10)]);
  fake.itemsByRoom.set('!b:example.org', [item('b-1', 20)]);
  const merged = new MergedTimeline(fake as unknown as CoreClient);
  await startExhausted(merged, ['!a:example.org', '!b:example.org']);

  // A listener registered before any child applies its diff reads the merge
  // while the child state is mid-update.
  const seen: string[][] = [];
  fake.subscribeEvents(() => {
    seen.push(merged.items.map((entry) => entry.id));
  });
  const incoming = item('b-2', 30);
  fake.emit({
    type: 'timeline_diff',
    subscription: 2,
    diffs: [{ op: 'push_back', value: incoming }],
  });

  expect(merged.items.map((entry) => entry.id)).toEqual(['a-1', 'b-1', 'b-2']);
  expect(merged.itemRoomIds.get(incoming)).toBe('!b:example.org');
  expect(merged.items.every((entry) => merged.itemRoomIds.has(entry))).toBe(true);
});

test('a failing child is excluded with a warning but does not break the merge', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    const fake = new FakeCore();
    fake.itemsByRoom.set('!a:example.org', [item('a-1', 10)]);
    fake.failRooms.add('!b:example.org');
    const merged = new MergedTimeline(fake as unknown as CoreClient);

    await merged.start(['!a:example.org', '!b:example.org']);

    expect(merged.error).toBeNull();
    expect(merged.hasSnapshot).toBe(true);
    expect(merged.items.map((entry) => entry.id)).toEqual(['a-1']);
    expect(warn).toHaveBeenCalled();
  } finally {
    warn.mockRestore();
  }
});

test('every child failing surfaces an error instead of an empty success', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    const fake = new FakeCore();
    fake.failRooms.add('!a:example.org');
    fake.failRooms.add('!b:example.org');
    const merged = new MergedTimeline(fake as unknown as CoreClient);

    await merged.start(['!a:example.org', '!b:example.org']);

    expect(merged.error).toBe('load_failed');
    expect(merged.hasSnapshot).toBe(false);
    expect(merged.items).toEqual([]);
  } finally {
    warn.mockRestore();
  }
});

test('subscribes every child with hidden events only when asked to', async () => {
  const fake = new FakeCore();
  const merged = new MergedTimeline(fake as unknown as CoreClient);

  await merged.start(['!a:example.org', '!b:example.org']);
  expect(fake.subscribeCalls.map((call) => call.hiddenEvents)).toEqual([false, false]);

  await merged.start(['!a:example.org', '!b:example.org'], true);
  expect(fake.subscribeCalls.slice(2).map((call) => call.hiddenEvents)).toEqual([true, true]);
});

test('ActiveMergedTimeline passes hidden events through to its timeline', async () => {
  const fake = new FakeCore();
  const active = new ActiveMergedTimeline(fake as unknown as CoreClient);

  await active.start(Symbol('owner'), ['!a:example.org'], true);

  expect(fake.subscribeCalls.map((call) => call.hiddenEvents)).toEqual([true]);
});

test('stop cleanly unsubscribes every child and detaches from further events', async () => {
  const fake = new FakeCore();
  fake.itemsByRoom.set('!a:example.org', [item('a-1', 10)]);
  fake.itemsByRoom.set('!b:example.org', [item('b-1', 20)]);
  const merged = new MergedTimeline(fake as unknown as CoreClient);
  await merged.start(['!a:example.org', '!b:example.org']);

  await merged.stop();

  expect(fake.unsubscribed.slice().sort((a, b) => a - b)).toEqual([1, 2]);
  expect(merged.items).toEqual([]);
  expect(merged.hasSnapshot).toBe(false);

  // A diff on the now-stopped subscription must not resurrect merged state.
  fake.emit({
    type: 'timeline_diff',
    subscription: 1,
    diffs: [{ op: 'push_back', value: item('late', 999) }],
  });
  expect(merged.items).toEqual([]);
});

test('stopping while a child subscription is still in flight leaves nothing leaked', async () => {
  const fake = new FakeCore();
  const pendingB = deferred<{
    subscription: number;
    items: TimelineItemView[];
    aggregations: TimelineItemView[];
  }>();
  let call = 0;
  fake.subscribeTimeline = (_roomId, _focus, _hiddenEvents) => {
    call += 1;
    if (call === 1) {
      return Promise.resolve({
        subscription: 1,
        items: [item('a-1', 10)],
        aggregations: [],
      });
    }
    return pendingB.promise;
  };
  const merged = new MergedTimeline(fake as unknown as CoreClient);

  const start = merged.start(['!a:example.org', '!b:example.org']);
  await Promise.resolve();
  await Promise.resolve();

  const stop = merged.stop();
  pendingB.resolve({
    subscription: 2,
    items: [item('b-1', 20)],
    aggregations: [],
  });
  await Promise.all([start, stop]);

  expect(merged.items).toEqual([]);
  expect(merged.hasSnapshot).toBe(false);
  // B's late subscription must have been torn down even though it resolved
  // after stop() had already run.
  expect(fake.unsubscribed).toContain(2);
});

test('ActiveMergedTimeline only lets its current owner stop it', async () => {
  const fake = new FakeCore();
  fake.itemsByRoom.set('!a:example.org', [item('a-1', 10)]);
  const active = new ActiveMergedTimeline(fake as unknown as CoreClient);
  const owner = Symbol('owner');
  const intruder = Symbol('intruder');

  await active.start(owner, ['!a:example.org']);
  await active.stop(intruder);
  expect(active.timeline.hasSnapshot).toBe(true);

  await active.stop(owner);
  expect(active.timeline.hasSnapshot).toBe(false);
});

test('activeMergedTimeline caches per client and per merge id', () => {
  const clientA = core();
  const clientB = core();

  expect(activeMergedTimeline(clientA, 'merge-1')).toBe(activeMergedTimeline(clientA, 'merge-1'));
  expect(activeMergedTimeline(clientA, 'merge-1')).not.toBe(
    activeMergedTimeline(clientA, 'merge-2')
  );
  expect(activeMergedTimeline(clientA, 'merge-1')).not.toBe(
    activeMergedTimeline(clientB, 'merge-1')
  );
});

test('paginateForward is a live-mode no-op, matching RoomTimeline', async () => {
  const fake = new FakeCore();
  fake.itemsByRoom.set('!a:example.org', [item('a-1', 10)]);
  const merged = new MergedTimeline(fake as unknown as CoreClient);
  await merged.start(['!a:example.org']);

  await expect(merged.paginateForward(25)).resolves.toBe(true);
  expect(fake.paginateCalls).toEqual([]);
  expect(merged.forwardPagination).toBe('idle');
});

test('a restarted merged timeline applies diffs for the new subscriptions', async () => {
  const fake = new FakeCore();
  fake.itemsByRoom.set('!a:example.org', [item('a-1', 10)]);
  fake.itemsByRoom.set('!b:example.org', [item('b-1', 20)]);
  const active = new ActiveMergedTimeline(fake as unknown as CoreClient);
  const first = Symbol('first');
  const second = Symbol('second');

  await active.start(first, ['!a:example.org', '!b:example.org']);
  await active.timeline.paginateBackward(1);
  void active.stop(first);
  const restart = active.start(second, ['!a:example.org', '!b:example.org']);
  await restart;
  await active.timeline.paginateBackward(1);

  fake.emit({
    type: 'timeline_diff',
    subscription: 4,
    diffs: [{ op: 'push_back', value: item('b-2', 30) }],
  });
  expect(active.timeline.items.map((entry) => entry.id)).toEqual(['a-1', 'b-1', 'b-2']);
});
