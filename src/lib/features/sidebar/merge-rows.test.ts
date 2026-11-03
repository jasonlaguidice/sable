import { expect, test } from 'vitest';

import type { RoomListItemView } from '#src/generated/protocol';
import type { Merge, MergedRoom } from '#lib/rooms/merged-rooms.svelte.js';

import { mergeUnread } from '#lib/rooms/merge-unread.js';
import { withCounts } from '#lib/rooms/summary-fixtures.js';
import { roomUnread } from '#lib/rooms/unread.js';

import { buildMergeRow, buildMergeRows, mergedChildRoomIds, mergeRailRoom } from './merge-rows.js';

function room(overrides: Partial<RoomListItemView>): RoomListItemView {
  return withCounts({
    room_id: '!r:example.org',
    canonical_alias: null,
    name: null,
    topic: null,
    topic_html: null,
    avatar_url: null,
    is_direct: true,
    direct_targets: [],
    join_rule: 'invite',
    tags: [],
    state: 'joined',
    encrypted: null,
    room_kind: 'text',
    is_tombstoned: false,
    call_participants: [],
    screen_sharers: [],
    supports_knock: true,
    supports_restricted: true,
    supports_knock_restricted: true,
    space_children: [],
    unread: 0,
    highlight: 0,
    marked_unread: false,
    latest_event: null,
    ...overrides,
    notifying: overrides.notifying ?? overrides.unread ?? 0,
  });
}

function merge(id: string, overrides: Partial<Merge> = {}): MergedRoom {
  return {
    id,
    name: 'Jane Doe',
    primary: '!a:example.org',
    children: [
      { roomId: '!a:example.org', icon: null },
      { roomId: '!b:example.org', icon: null },
    ],
    autoFollow: true,
    lastManualTarget: '!a:example.org',
    notifications: 'all',
    ...overrides,
  };
}

function latestAt(timestamp: number): RoomListItemView['latest_event'] {
  return { sender: null, body: 'hi', timestamp, sending: false, event_id: null };
}

test('mergedChildRoomIds unions children across every merge', () => {
  const ids = mergedChildRoomIds([
    merge('m1', {
      children: [
        { roomId: '!a:example.org', icon: null },
        { roomId: '!b:example.org', icon: null },
      ],
    }),
    merge('m2', {
      primary: '!c:example.org',
      children: [
        { roomId: '!b:example.org', icon: null }, // shared with m1 (unenforced exclusivity)
        { roomId: '!c:example.org', icon: null },
      ],
    }),
  ]);

  expect([...ids].toSorted()).toEqual(['!a:example.org', '!b:example.org', '!c:example.org']);
});

test('mergedChildRoomIds is empty for no merges', () => {
  expect(mergedChildRoomIds([])).toEqual(new Set());
});

function lookup(rooms: readonly RoomListItemView[]) {
  return (roomId: string) => rooms.find((candidate) => candidate.room_id === roomId);
}

function build(target: MergedRoom, rooms: readonly RoomListItemView[]) {
  const byId = lookup(rooms);
  return buildMergeRow(target, byId, (source) =>
    mergeUnread(source, byId, (entry) => roomUnread(entry))
  );
}

test('buildMergeRow takes its counts from the merge unread aggregation', () => {
  const rooms = [
    room({ room_id: '!a:example.org', avatar_url: 'mxc://example.org/a', unread: 2, highlight: 1 }),
    room({ room_id: '!b:example.org', unread: 5, marked_unread: true }),
  ];

  const row = build(merge('m1'), rooms);

  expect(row).toEqual({
    id: 'm1',
    name: 'Jane Doe',
    avatarUrl: 'mxc://example.org/a',
    primaryRoom: rooms[0],
    counts: { unread: 7, highlight: 1, marked: true, notifying: 7 },
    notifications: 'all',
    timestamp: 0,
    childCount: 2,
  });
});

test('the primary room is null while the primary child is not joined', () => {
  const rooms = [
    room({ room_id: '!a:example.org', state: 'left' }),
    room({ room_id: '!b:example.org' }),
  ];

  expect(build(merge('m1'), rooms).primaryRoom).toBeNull();
});

test('the sort timestamp is the max latest_event across joined children', () => {
  const rooms = [
    room({ room_id: '!a:example.org', latest_event: latestAt(10) }),
    room({ room_id: '!b:example.org', latest_event: latestAt(30) }),
    room({ room_id: '!c:example.org', latest_event: latestAt(90), state: 'left' }),
  ];
  const target = merge('m1', {
    children: [
      { roomId: '!a:example.org', icon: null },
      { roomId: '!b:example.org', icon: null },
      { roomId: '!c:example.org', icon: null },
    ],
  });

  expect(build(target, rooms).timestamp).toBe(30);
});

test('the sort timestamp is 0 when no child currently resolves to a room', () => {
  expect(build(merge('m1'), []).timestamp).toBe(0);
});

test('avatar falls back to null when the primary child is not found', () => {
  const rooms = [room({ room_id: '!b:example.org' })];

  expect(build(merge('m1'), rooms).avatarUrl).toBeNull();
});

test('avatar comes from the primary specifically, not just any child', () => {
  const rooms = [
    room({ room_id: '!a:example.org', avatar_url: 'mxc://example.org/primary' }),
    room({ room_id: '!b:example.org', avatar_url: 'mxc://example.org/other' }),
  ];

  expect(build(merge('m1'), rooms).avatarUrl).toBe('mxc://example.org/primary');
});

test('buildMergeRows maps every merge independently', () => {
  const rooms = [
    room({ room_id: '!a:example.org', unread: 1 }),
    room({ room_id: '!c:example.org', unread: 4 }),
  ];
  const merges = [
    merge('m1'),
    merge('m2', {
      primary: '!c:example.org',
      children: [
        { roomId: '!c:example.org', icon: null },
        { roomId: '!d:example.org', icon: null },
      ],
    }),
  ];
  const byId = lookup(rooms);

  const rows = buildMergeRows(merges, byId, (source) =>
    mergeUnread(source, byId, (entry) => roomUnread(entry))
  );

  expect(rows.map((row) => row.id)).toEqual(['m1', 'm2']);
  expect(rows[0].counts.unread).toBe(1);
  expect(rows[1].counts.unread).toBe(4);
});

test('mergeRailRoom stands in for the merge with its id and name over the primary summary', () => {
  const rooms = [
    room({ room_id: '!a:example.org', canonical_alias: '#a:example.org', avatar_url: 'mxc://a' }),
    room({ room_id: '!b:example.org' }),
  ];

  const railRoom = mergeRailRoom(build(merge('m1'), rooms));

  expect(railRoom?.room_id).toBe('m1');
  expect(railRoom?.name).toBe('Jane Doe');
  expect(railRoom?.canonical_alias).toBeNull();
  expect(railRoom?.avatar_url).toBe('mxc://a');
});

test('mergeRailRoom is null while the primary child is not joined', () => {
  expect(mergeRailRoom(build(merge('m1'), [room({ room_id: '!b:example.org' })]))).toBeNull();
});
