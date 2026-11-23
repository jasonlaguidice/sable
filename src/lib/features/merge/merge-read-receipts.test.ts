import { expect, test } from 'vitest';

import type { TimelineItemView } from '#src/generated/protocol';

import { childCumulativeReadBy, childReadReceipts } from './merge-read-receipts.js';
import { withRowFields } from '#lib/features/room/timeline/row-fixtures.js';

function item(
  overrides: Omit<
    Partial<TimelineItemView>,
    'row' | 'visibility' | 'forwardable' | 'redactable' | 'shared_by' | 'redacted_on_ban'
  > = {}
): TimelineItemView {
  return withRowFields({
    id: 'item',
    event_id: '$item',
    transaction_id: null,
    send_state: null,
    sender: '@alice:example.org',
    sender_name: 'Alice',
    sender_avatar: null,
    timestamp: 0,
    content: {
      kind: 'message',
      body: 'hi',
      html: 'hi',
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
    mention: 'none',
    forwarded: null,
    forum_title: null,
    shield: null,
    shared_by: null,
    redacted_on_ban: null,
    ...overrides,
  });
}

test('returns null when the boundary event is not present at all', () => {
  const a1 = item({ id: 'a1', event_id: '$a1' });
  expect(childReadReceipts([a1], new WeakMap([[a1, '!a:example.org']]), '$missing')).toBeNull();
});

test('a single-child boundary yields that child’s newest event up to it', () => {
  const a1 = item({ id: 'a1', event_id: '$a1' });
  const a2 = item({ id: 'a2', event_id: '$a2' });
  const itemRoomIds = new WeakMap([
    [a1, '!a:example.org'],
    [a2, '!a:example.org'],
  ]);

  const result = childReadReceipts([a1, a2], itemRoomIds, '$a2');

  expect(result).toEqual(new Map([['!a:example.org', '$a2']]));
});

test('each child gets its own newest event at or before the boundary, oldest ignored', () => {
  // Ascending timestamp order (oldest first), mixed rooms, mirroring
  // MergedTimeline.items' own real ordering.
  const a1 = item({ id: 'a1', event_id: '$a1' });
  const b1 = item({ id: 'b1', event_id: '$b1' });
  const a2 = item({ id: 'a2', event_id: '$a2' });
  const b2 = item({ id: 'b2', event_id: '$b2' }); // past the boundary, excluded
  const itemRoomIds = new WeakMap([
    [a1, '!a:example.org'],
    [b1, '!b:example.org'],
    [a2, '!a:example.org'],
    [b2, '!b:example.org'],
  ]);

  const result = childReadReceipts([a1, b1, a2, b2], itemRoomIds, '$a2');

  expect(result).toEqual(
    new Map([
      ['!a:example.org', '$a2'],
      ['!b:example.org', '$b1'],
    ])
  );
});

test('an item with no event id (a local echo) contributes nothing', () => {
  const pending = item({ id: 'p', event_id: null, transaction_id: 'tx-1' });
  const a1 = item({ id: 'a1', event_id: '$a1' });
  const itemRoomIds = new WeakMap<TimelineItemView, string>([
    [pending, '!a:example.org'],
    [a1, '!a:example.org'],
  ]);

  const result = childReadReceipts([pending, a1], itemRoomIds, '$a1');

  expect(result).toEqual(new Map([['!a:example.org', '$a1']]));
});

test('an item missing from itemRoomIds (should never happen, but stays safe) contributes nothing', () => {
  const orphan = item({ id: 'o', event_id: '$o' });
  const a1 = item({ id: 'a1', event_id: '$a1' });
  const itemRoomIds = new WeakMap<TimelineItemView, string>([[a1, '!a:example.org']]);

  const result = childReadReceipts([orphan, a1], itemRoomIds, '$a1');

  expect(result).toEqual(new Map([['!a:example.org', '$a1']]));
});

test('counts each reader only toward earlier items of the same child room', () => {
  const a1 = item({ id: 'shared', event_id: '$a1' });
  const b1 = item({ id: 'shared', event_id: '$b1' });
  const a2 = item({ id: 'a2', event_id: '$a2', read_by: ['@signal:example.org'] });
  const b2 = item({ id: 'b2', event_id: '$b2', read_by: ['@discord:example.org'] });
  const itemRoomIds = new WeakMap([
    [a1, '!a:example.org'],
    [a2, '!a:example.org'],
    [b1, '!b:example.org'],
    [b2, '!b:example.org'],
  ]);

  const readers = childCumulativeReadBy([a1, b1, a2, b2], itemRoomIds);

  expect(readers.get(a1)).toEqual(['@signal:example.org']);
  expect(readers.get(b1)).toEqual(['@discord:example.org']);
  expect(readers.get(a2)).toEqual(['@signal:example.org']);
  expect(readers.get(b2)).toEqual(['@discord:example.org']);
});
