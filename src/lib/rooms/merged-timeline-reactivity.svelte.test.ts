import { flushSync } from 'svelte';
import { expect, test } from 'vitest';

import type { CoreEvent, TimelineItemView } from '#src/generated/protocol';
import type { CoreClient } from '#lib/core/client.svelte.js';
import { withRowFields } from '#lib/features/room/timeline/row-fixtures.js';

import { MergedTimeline } from './merged-timeline.svelte';

function message(id: string, timestamp: number): TimelineItemView {
  return withRowFields({
    id,
    event_id: `$${id}`,
    transaction_id: null,
    send_state: null,
    sender: '@alice:example.org',
    sender_name: 'Alice',
    sender_avatar: null,
    timestamp,
    content: { kind: 'message', body: id, html: id, msgtype: 'text', edited: false, jumbo: null },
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

class FakeCore {
  private readonly listeners = new Set<(event: CoreEvent) => void>();
  private nextSubscription = 1;

  subscribeEvents(listener: (event: CoreEvent) => void) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  emit(event: CoreEvent) {
    for (const listener of this.listeners) listener(event);
  }

  get rpc() {
    return {
      timeline: {
        subscribe: (params: { room_id: string }) => {
          const subscription = this.nextSubscription;
          this.nextSubscription += 1;
          return Promise.resolve({
            subscription,
            items: [message(`${params.room_id}-1`, subscription * 10)],
            aggregations: [],
          });
        },
        paginate: () => Promise.resolve({ direction: 'backward', reached_end: true }),
        unsubscribe: () => Promise.resolve(),
        readMarker: () => Promise.resolve(null),
      },
    };
  }
}

// The client-side Svelte runtime is what freezes a derived whose owning effect
// was destroyed, so this only reproduces in a project that compiles for the client.
test('a merged timeline keeps updating after the page that created it is destroyed', async () => {
  const fake = new FakeCore();
  let merged!: MergedTimeline;
  const destroyPage = $effect.root(() => {
    $effect(() => {
      merged = new MergedTimeline(fake as unknown as CoreClient);
      // A teardown keeps this effect alive as the owner of the timeline's derived.
      return () => {};
    });
  });
  flushSync();

  await merged.start(['a', 'b']);
  await merged.paginateBackward(1);
  expect(merged.items.map((entry) => entry.id)).toEqual(['a-1', 'b-1']);

  destroyPage();
  fake.emit({
    type: 'timeline_diff',
    subscription: 2,
    diffs: [{ op: 'push_back', value: message('b-2', 30) }],
  });

  expect(merged.items.map((entry) => entry.id)).toEqual(['a-1', 'b-1', 'b-2']);
});
