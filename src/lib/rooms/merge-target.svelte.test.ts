import { expect, test } from 'vitest';

import type { RoomListItemView, TimelineItemView } from '#src/generated/protocol';
import type { Merge } from './merged-rooms.svelte.js';

import { MergeTargetController } from './merge-target.svelte.js';
import { withCounts } from './summary-fixtures.js';
import { withRowFields } from '#lib/features/room/timeline/row-fixtures.js';

function room(overrides: Partial<RoomListItemView> = {}): RoomListItemView {
  return withCounts({
    room_id: '!r:example.org',
    canonical_alias: null,
    name: null,
    topic: null,
    topic_html: null,
    avatar_url: null,
    is_direct: true,
    direct_targets: [],
    group_members: [],
    join_rule: 'invite',
    tags: [],
    state: 'joined',
    encrypted: null,
    is_tombstoned: false,
    room_kind: 'text',
    call_participants: [],
    screen_sharers: [],
    supports_knock: true,
    supports_restricted: true,
    supports_knock_restricted: true,
    space_children: [],
    can_manage_children: false,
    bridge: null,
    media_previews: null,
    unread: 0,
    notifying: 0,
    highlight: 0,
    marked_unread: false,
    latest_event: null,
    ...overrides,
  });
}

function latest(timestamp: number, eventId: string): RoomListItemView['latest_event'] {
  return {
    sender: null,
    own: false,
    sender_label: null,
    kind: 'text',
    body: '',
    emotes: [],
    timestamp,
    sending: false,
    event_id: eventId,
  };
}

function merge(
  overrides: Partial<Pick<Merge, 'autoFollow' | 'lastManualTarget' | 'children'>> = {}
): Pick<Merge, 'autoFollow' | 'lastManualTarget' | 'children'> {
  return {
    autoFollow: true,
    lastManualTarget: '!a:example.org',
    children: [
      { roomId: '!a:example.org', icon: null },
      { roomId: '!b:example.org', icon: null },
    ],
    ...overrides,
  };
}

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

test('open() with auto-follow on resolves the most-recent-activity child', () => {
  const controller = new MergeTargetController();
  const rooms = [
    room({
      room_id: '!a:example.org',
      latest_event: latest(10, '$a'),
    }),
    room({
      room_id: '!b:example.org',
      latest_event: latest(999, '$b'),
    }),
  ];
  controller.open(merge(), rooms);
  expect(controller.target).toBe('!b:example.org');
});

test('open() with auto-follow on but no child activity falls back to lastManualTarget', () => {
  const controller = new MergeTargetController();
  controller.open(merge({ lastManualTarget: '!a:example.org' }), []);
  expect(controller.target).toBe('!a:example.org');
});

test('open() with auto-follow off is frozen at lastManualTarget regardless of activity', () => {
  const controller = new MergeTargetController();
  const rooms = [
    room({
      room_id: '!b:example.org',
      latest_event: latest(999, '$b'),
    }),
  ];
  controller.open(merge({ autoFollow: false, lastManualTarget: '!a:example.org' }), rooms);
  expect(controller.target).toBe('!a:example.org');
});

test('pick() becomes the active target immediately', () => {
  const controller = new MergeTargetController();
  controller.open(merge(), []);
  controller.pick('!b:example.org');
  expect(controller.target).toBe('!b:example.org');
});

test('the initial snapshot after open() never itself triggers a move (not a live arrival)', () => {
  const controller = new MergeTargetController();
  controller.open(merge({ lastManualTarget: '!a:example.org' }), []);
  expect(controller.target).toBe('!a:example.org');

  const inbound = item({ event_id: '$1', timestamp: 500, is_own: false });
  controller.observeItems(true, true, [inbound], new Map([[inbound, '!b:example.org']]));

  // First call after open() only primes the baseline. It must not jump.
  expect(controller.target).toBe('!a:example.org');
});

test('a genuinely new inbound message after priming moves the target while auto-follow is on', () => {
  const controller = new MergeTargetController();
  controller.open(merge({ lastManualTarget: '!a:example.org' }), []);

  const first = item({ event_id: '$1', timestamp: 100, is_own: false });
  controller.observeItems(true, true, [first], new Map([[first, '!a:example.org']]));
  expect(controller.target).toBe('!a:example.org'); // priming call, no move yet

  const second = item({ event_id: '$2', timestamp: 200, is_own: false });
  controller.observeItems(
    true,
    true,
    [first, second],
    new Map([
      [first, '!a:example.org'],
      [second, '!b:example.org'],
    ])
  );
  expect(controller.target).toBe('!b:example.org');
});

test('a new inbound message never moves the target while auto-follow is off', () => {
  const controller = new MergeTargetController();
  controller.open(merge({ autoFollow: false, lastManualTarget: '!a:example.org' }), []);

  controller.observeItems(false, true, [], new Map());
  const inbound = item({ event_id: '$1', timestamp: 100, is_own: false });
  controller.observeItems(false, true, [inbound], new Map([[inbound, '!b:example.org']]));

  expect(controller.target).toBe('!a:example.org');
});

test('your own send never moves the target between triggers', () => {
  const controller = new MergeTargetController();
  controller.open(merge({ lastManualTarget: '!a:example.org' }), []);
  controller.observeItems(true, true, [], new Map()); // prime with nothing loaded yet

  const mine = item({ event_id: '$1', timestamp: 100, is_own: true });
  controller.observeItems(true, true, [mine], new Map([[mine, '!b:example.org']]));

  expect(controller.target).toBe('!a:example.org');
});

test('re-opening resets the inbound baseline so old items are not replayed as arrivals', () => {
  const controller = new MergeTargetController();
  controller.open(merge({ lastManualTarget: '!a:example.org' }), []);
  const older = item({ event_id: '$1', timestamp: 100, is_own: false });
  controller.observeItems(true, true, [older], new Map([[older, '!a:example.org']])); // primed

  // Re-open (e.g. leaving and coming back) with the same already-seen item
  // still present in the timeline snapshot. It must not be replayed.
  controller.open(merge({ lastManualTarget: '!a:example.org' }), []);
  controller.observeItems(true, true, [older], new Map([[older, '!a:example.org']]));
  expect(controller.target).toBe('!a:example.org');
});

test('a manual pick sticks across an unrelated observeItems call with nothing new', () => {
  const controller = new MergeTargetController();
  controller.open(merge({ lastManualTarget: '!a:example.org' }), []);
  const seen = item({ event_id: '$1', timestamp: 100, is_own: false });
  controller.observeItems(true, true, [seen], new Map([[seen, '!a:example.org']])); // prime

  controller.pick('!b:example.org');
  controller.observeItems(true, true, [seen], new Map([[seen, '!a:example.org']])); // no new items
  expect(controller.target).toBe('!b:example.org');
});
