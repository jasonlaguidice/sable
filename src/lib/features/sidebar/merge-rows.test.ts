import { expect, test } from 'vitest';

import type { NotificationModeView, RoomListItemView } from '#src/generated/protocol';
import type { Merge, MergedRoom } from '#lib/rooms/merged-rooms.svelte.js';

import { mergeUnread } from '#lib/rooms/merge-unread.js';
import { withCounts } from '#lib/rooms/summary-fixtures.js';
import { roomUnread } from '#lib/rooms/unread.js';

import {
  buildMergeRow,
  buildMergeRows,
  mergedChildRoomIds,
  mergeRailRoom,
  placeMergeRows,
  type MergeRow,
} from './merge-rows.js';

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
    bridge: null,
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

test('the row reports the mode its joined children agree on', () => {
  const under = (id: string, mode: NotificationModeView, unread: number): RoomListItemView =>
    room({ room_id: id, unread, notification: { room: mode, default: 'all' } });

  expect(
    build(merge('m1'), [under('!a:example.org', 'mute', 2), under('!b:example.org', 'mute', 1)])
      .notifications
  ).toBe('mute');
  expect(
    build(merge('m1'), [under('!a:example.org', 'mentions', 2), under('!b:example.org', 'mute', 1)])
      .notifications
  ).toBe('mixed');
  // Two children with no rule of their own follow the account default.
  expect(
    build(merge('m1'), [room({ room_id: '!a:example.org' }), room({ room_id: '!b:example.org' })])
      .notifications
  ).toBe('all');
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
  expect(railRoom?.display_name).toBe('Jane Doe');
  expect(railRoom?.canonical_alias).toBeNull();
  expect(railRoom?.avatar_url).toBe('mxc://a');
});

test('mergeRailRoom is null while the primary child is not joined', () => {
  expect(mergeRailRoom(build(merge('m1'), [room({ room_id: '!b:example.org' })]))).toBeNull();
});

interface Entry {
  id: string;
  name: string;
  timestamp: number;
}

function entry(id: string, name: string, timestamp: number): Entry {
  return { id, name, timestamp };
}

function placement(id: string, name: string, timestamp: number) {
  const row = { id, name, timestamp } as MergeRow;
  return { row, item: entry(id, name, timestamp) };
}

function place(
  sort: Parameters<typeof placeMergeRows>[2],
  ordered: Entry[],
  ...merges: ReturnType<typeof placement>[]
): string[] {
  return placeMergeRows(ordered, merges, sort, (item) => item).map((item) => item.id);
}

test('a merge slots into the recency order before the first older entry', () => {
  const ordered = [entry('new', 'New', 100), entry('mid', 'Mid', 40), entry('old', 'Old', 5)];

  expect(place('recent', ordered, placement('m', 'Merged', 50))).toEqual([
    'new',
    'm',
    'mid',
    'old',
  ]);
});

test('an entry tying with a merge on timestamp keeps its place ahead of it', () => {
  const ordered = [entry('a', 'A', 50), entry('b', 'B', 10)];

  expect(place('recent', ordered, placement('m', 'Merged', 50))).toEqual(['a', 'm', 'b']);
});

test('a merge with no resolved child sorts after every entry that has a timestamp', () => {
  const ordered = [entry('a', 'A', 50), entry('b', 'B', 10)];

  expect(place('recent', ordered, placement('m', 'Merged', 0))).toEqual(['a', 'b', 'm']);
});

test('a merge newer than every entry leads the list', () => {
  expect(place('recent', [entry('a', 'A', 5)], placement('m', 'Merged', 9))).toEqual(['m', 'a']);
});

test('several merges keep their own order relative to each other', () => {
  const ordered = [entry('a', 'A', 100), entry('b', 'B', 1)];

  expect(place('recent', ordered, placement('m1', 'One', 10), placement('m2', 'Two', 20))).toEqual([
    'a',
    'm2',
    'm1',
    'b',
  ]);
});

test('the name sorts place a merge by its own name, case and accents aside', () => {
  const ascending = [entry('a', 'Alice', 0), entry('c', 'Cleo', 0), entry('z', 'Zed', 0)];
  const descending = ascending.toReversed();

  expect(place('name-asc', ascending, placement('m', 'Émile', 0))).toEqual(['a', 'c', 'm', 'z']);
  expect(place('name-desc', descending, placement('m', 'Émile', 0))).toEqual(['z', 'm', 'c', 'a']);
});

test('placing no merges leaves the order untouched', () => {
  const ordered = [entry('a', 'A', 2), entry('b', 'B', 1)];

  expect(place('recent', ordered)).toEqual(['a', 'b']);
});
