import { expect, test } from 'vitest';

import type { TimelineItemView } from '#src/generated/protocol';

import { childEventBefore, childRoomIdForEvent } from './merge-event-lookup.js';
import { withRowFields } from '#lib/features/room/timeline/row-fixtures.js';

// The omitted keys are derived by `withRowFields` or spread-widened by the
// overrides, so they stay out of the parameter type and the base literal.
type ItemOverrides = Omit<
  Partial<TimelineItemView>,
  'row' | 'visibility' | 'forwardable' | 'redactable' | 'shared_by' | 'redacted_on_ban'
>;

function item(overrides: ItemOverrides = {}): TimelineItemView {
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
    shield: null,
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
    ...overrides,
  });
}

test('childRoomIdForEvent resolves the item’s own room, not any other child’s', () => {
  const a1 = item({ id: 'a1', event_id: '$a1' });
  const b1 = item({ id: 'b1', event_id: '$b1' });
  const itemRoomIds = new WeakMap([
    [a1, '!a:example.org'],
    [b1, '!b:example.org'],
  ]);

  expect(childRoomIdForEvent([a1, b1], itemRoomIds, '$b1')).toBe('!b:example.org');
});

test('childRoomIdForEvent returns null for an event id not present at all', () => {
  const a1 = item({ id: 'a1', event_id: '$a1' });
  expect(childRoomIdForEvent([a1], new WeakMap([[a1, '!a:example.org']]), '$missing')).toBeNull();
});

test('childRoomIdForEvent returns null for an item missing from itemRoomIds (should never happen, but stays safe)', () => {
  const orphan = item({ id: 'o', event_id: '$o' });
  expect(childRoomIdForEvent([orphan], new WeakMap(), '$o')).toBeNull();
});

test('childEventBefore skips other children interleaved in between', () => {
  // Ascending timestamp order (oldest first), mixed rooms, mirroring
  // MergedTimeline.items' own real ordering.
  const a1 = item({ id: 'a1', event_id: '$a1' });
  const b1 = item({ id: 'b1', event_id: '$b1' });
  const a2 = item({ id: 'a2', event_id: '$a2' });
  const itemRoomIds = new WeakMap([
    [a1, '!a:example.org'],
    [b1, '!b:example.org'],
    [a2, '!a:example.org'],
  ]);

  expect(childEventBefore([a1, b1, a2], itemRoomIds, '$a2')).toEqual({
    roomId: '!a:example.org',
    eventId: '$a1',
  });
});

test('childEventBefore returns a null eventId for a child room’s own first message', () => {
  const a1 = item({ id: 'a1', event_id: '$a1' });
  const b1 = item({ id: 'b1', event_id: '$b1' });
  const itemRoomIds = new WeakMap([
    [a1, '!a:example.org'],
    [b1, '!b:example.org'],
  ]);

  expect(childEventBefore([a1, b1], itemRoomIds, '$a1')).toEqual({
    roomId: '!a:example.org',
    eventId: null,
  });
});

test('childEventBefore returns null when the boundary event is not present at all', () => {
  const a1 = item({ id: 'a1', event_id: '$a1' });
  expect(childEventBefore([a1], new WeakMap([[a1, '!a:example.org']]), '$missing')).toBeNull();
});

test('childEventBefore skips a local echo with no event id of its own', () => {
  const a1 = item({ id: 'a1', event_id: '$a1' });
  const pending = item({ id: 'p', event_id: null, transaction_id: 'tx-1' });
  const a2 = item({ id: 'a2', event_id: '$a2' });
  const itemRoomIds = new WeakMap<TimelineItemView, string>([
    [a1, '!a:example.org'],
    [pending, '!a:example.org'],
    [a2, '!a:example.org'],
  ]);

  expect(childEventBefore([a1, pending, a2], itemRoomIds, '$a2')).toEqual({
    roomId: '!a:example.org',
    eventId: '$a1',
  });
});
