import { expect, test } from 'vitest';

import type { RoomListItemView, TimelineItemView } from '#src/generated/protocol';
import type { Merge } from './merged-rooms.svelte.js';

import {
  computeAutoFollowTarget,
  detectInboundArrival,
  EMPTY_INBOUND_BASELINE,
  type InboundBaseline,
} from './merge-auto-follow.js';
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

function merge(overrides: Partial<Pick<Merge, 'children'>> = {}): Pick<Merge, 'children'> {
  return {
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

// --- computeAutoFollowTarget ---

test('picks the child with the single most recent latest_event', () => {
  const rooms = [
    room({
      room_id: '!a:example.org',
      latest_event: {
        sender: null,
        own: false,
        sender_label: null,
        kind: 'text',
        body: '',
        emotes: [],
        timestamp: 100,
        sending: false,
        event_id: '$a',
      },
    }),
    room({
      room_id: '!b:example.org',
      latest_event: {
        sender: null,
        own: false,
        sender_label: null,
        kind: 'text',
        body: '',
        emotes: [],
        timestamp: 200,
        sending: false,
        event_id: '$b',
      },
    }),
  ];
  expect(computeAutoFollowTarget(merge(), rooms)).toBe('!b:example.org');
});

test('a tie keeps whichever child was found first', () => {
  const rooms = [
    room({
      room_id: '!a:example.org',
      latest_event: {
        sender: null,
        own: false,
        sender_label: null,
        kind: 'text',
        body: '',
        emotes: [],
        timestamp: 100,
        sending: false,
        event_id: '$a',
      },
    }),
    room({
      room_id: '!b:example.org',
      latest_event: {
        sender: null,
        own: false,
        sender_label: null,
        kind: 'text',
        body: '',
        emotes: [],
        timestamp: 100,
        sending: false,
        event_id: '$b',
      },
    }),
  ];
  expect(computeAutoFollowTarget(merge(), rooms)).toBe('!a:example.org');
});

test('a freshly created merge with no activity in any child resolves to null', () => {
  const rooms = [
    room({ room_id: '!a:example.org', latest_event: null }),
    room({ room_id: '!b:example.org', latest_event: null }),
  ];
  expect(computeAutoFollowTarget(merge(), rooms)).toBeNull();
});

test('ignores a child room not currently present in rooms at all', () => {
  const rooms = [
    room({
      room_id: '!b:example.org',
      latest_event: {
        sender: null,
        own: false,
        sender_label: null,
        kind: 'text',
        body: '',
        emotes: [],
        timestamp: 50,
        sending: false,
        event_id: '$b',
      },
    }),
  ];
  expect(computeAutoFollowTarget(merge(), rooms)).toBe('!b:example.org');
});

test('ignores a child that is no longer joined', () => {
  const rooms = [
    room({
      room_id: '!a:example.org',
      state: 'left',
      latest_event: {
        sender: null,
        own: false,
        sender_label: null,
        kind: 'text',
        body: '',
        emotes: [],
        timestamp: 500,
        sending: false,
        event_id: '$a',
      },
    }),
    room({
      room_id: '!b:example.org',
      latest_event: {
        sender: null,
        own: false,
        sender_label: null,
        kind: 'text',
        body: '',
        emotes: [],
        timestamp: 10,
        sending: false,
        event_id: '$b',
      },
    }),
  ];
  expect(computeAutoFollowTarget(merge(), rooms)).toBe('!b:example.org');
});

test('a null latest_event timestamp (a still-sending local echo) is skipped, not treated as 0', () => {
  const rooms = [
    room({
      room_id: '!a:example.org',
      latest_event: {
        sender: null,
        own: false,
        sender_label: null,
        kind: 'text',
        body: '',
        emotes: [],
        timestamp: null,
        sending: true,
        event_id: null,
      },
    }),
    room({
      room_id: '!b:example.org',
      latest_event: {
        sender: null,
        own: false,
        sender_label: null,
        kind: 'text',
        body: '',
        emotes: [],
        timestamp: 5,
        sending: false,
        event_id: '$b',
      },
    }),
  ];
  expect(computeAutoFollowTarget(merge(), rooms)).toBe('!b:example.org');
});

// --- detectInboundArrival ---

test('a brand new inbound item is a genuine arrival', () => {
  const alice = item({ event_id: '$1', timestamp: 10, is_own: false });
  const roomIds = new Map([[alice, '!a:example.org']]);
  const result = detectInboundArrival([alice], roomIds, EMPTY_INBOUND_BASELINE);
  expect(result.roomId).toBe('!a:example.org');
  expect(result.baseline.knownEventIds).toEqual(['$1']);
});

test('your own new message is never an arrival', () => {
  const mine = item({ event_id: '$1', timestamp: 10, is_own: true });
  const roomIds = new Map([[mine, '!a:example.org']]);
  const result = detectInboundArrival([mine], roomIds, EMPTY_INBOUND_BASELINE);
  expect(result.roomId).toBeNull();
});

test('an item already in the baseline is not re-reported as an arrival', () => {
  const alice = item({ event_id: '$1', timestamp: 10 });
  const roomIds = new Map([[alice, '!a:example.org']]);
  const baseline: InboundBaseline = { knownEventIds: ['$1'], maxTimestamp: 10 };
  const result = detectInboundArrival([alice], roomIds, baseline);
  expect(result.roomId).toBeNull();
});

test('an edit/reaction producing a new item object at an already-known event id is not an arrival', () => {
  const original = item({ event_id: '$1', timestamp: 10 });
  const baseline = detectInboundArrival(
    [original],
    new Map([[original, '!a:example.org']]),
    EMPTY_INBOUND_BASELINE
  ).baseline;

  // A new object, same event id, e.g. after an edit lands via timeline_diff.
  const edited = item({
    event_id: '$1',
    timestamp: 10,
    content: { ...original.content, body: 'edited' } as TimelineItemView['content'],
  });
  const result = detectInboundArrival([edited], new Map([[edited, '!a:example.org']]), baseline);
  expect(result.roomId).toBeNull();
});

test('a redaction/state-event/read-marker item never counts even when new', () => {
  const divider = item({
    event_id: '$1',
    timestamp: 10,
    content: { kind: 'date_divider', label: 'Today' } as unknown as TimelineItemView['content'],
  });
  const result = detectInboundArrival(
    [divider],
    new Map([[divider, '!a:example.org']]),
    EMPTY_INBOUND_BASELINE
  );
  expect(result.roomId).toBeNull();
});

test('a local echo (no event id) is never an arrival and is not tracked', () => {
  const echo = item({ event_id: null, transaction_id: 'tx1', timestamp: 10, is_own: true });
  const result = detectInboundArrival([echo], new Map(), EMPTY_INBOUND_BASELINE);
  expect(result.roomId).toBeNull();
  expect(result.baseline.knownEventIds).toEqual([]);
});

test('backfilled older history from scrolling up is never mistaken for an arrival', () => {
  const recent = item({ event_id: '$recent', timestamp: 100 });
  const primed = detectInboundArrival(
    [recent],
    new Map([[recent, '!a:example.org']]),
    EMPTY_INBOUND_BASELINE
  ).baseline;

  const older = item({ event_id: '$older', timestamp: 10 });
  const result = detectInboundArrival(
    [older, recent],
    new Map([
      [older, '!b:example.org'],
      [recent, '!a:example.org'],
    ]),
    primed
  );
  expect(result.roomId).toBeNull();
  expect(result.baseline.knownEventIds.toSorted()).toEqual(['$older', '$recent']);
});

test('among several new inbound items in one batch, the most recent one wins', () => {
  const early = item({ event_id: '$e', timestamp: 20 });
  const late = item({ event_id: '$l', timestamp: 30 });
  const roomIds = new Map([
    [early, '!a:example.org'],
    [late, '!b:example.org'],
  ]);
  const result = detectInboundArrival([early, late], roomIds, EMPTY_INBOUND_BASELINE);
  expect(result.roomId).toBe('!b:example.org');
});

test('an item whose room cannot be resolved is skipped rather than crashing', () => {
  const orphan = item({ event_id: '$1', timestamp: 10 });
  const result = detectInboundArrival([orphan], new Map(), EMPTY_INBOUND_BASELINE);
  expect(result.roomId).toBeNull();
  expect(result.baseline.knownEventIds).toEqual(['$1']);
});
