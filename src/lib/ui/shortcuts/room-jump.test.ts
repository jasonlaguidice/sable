import { expect, test } from 'vitest';

import type { RoomListItemView } from '#src/generated/protocol';

import { mergeUnread } from '#lib/rooms/merge-unread.js';
import type { MergedRoom } from '#lib/rooms/merged-rooms.svelte.js';
import { withCounts } from '#lib/rooms/summary-fixtures.js';
import { roomUnread } from '#lib/rooms/unread.js';

import {
  filterRoomsByQuery,
  parentSpaceNames,
  parseJumpQuery,
  roomDisplayName,
  unreadConversationsByPriority,
} from './room-jump';

function room(overrides: Partial<RoomListItemView> & { room_id: string }): RoomListItemView {
  return withCounts({
    canonical_alias: null,
    name: null,
    topic: null,
    topic_html: null,
    avatar_url: null,
    is_direct: false,
    direct_targets: [],
    join_rule: 'invite',
    tags: [],
    state: 'joined',
    encrypted: null,
    is_tombstoned: false,
    call_participants: [],
    screen_sharers: [],
    room_kind: 'text',
    supports_knock: false,
    supports_restricted: false,
    supports_knock_restricted: false,
    space_children: [],
    unread: 0,
    notifying: 0,
    highlight: 0,
    marked_unread: false,
    latest_event: null,
    ...overrides,
  });
}

function latest(timestamp: number): RoomListItemView['latest_event'] {
  return { sender: null, body: '', timestamp, sending: false, event_id: null };
}

test('roomDisplayName prefers the name, then the alias, then the id', () => {
  expect(roomDisplayName(room({ room_id: '!a:example.org', name: 'Engineering' }))).toBe(
    'Engineering'
  );
  expect(
    roomDisplayName(room({ room_id: '!a:example.org', canonical_alias: '#eng:example.org' }))
  ).toBe('#eng:example.org');
  expect(roomDisplayName(room({ room_id: '!a:example.org' }))).toBe('!a:example.org');
});

test('filterRoomsByQuery excludes rooms that are not joined', () => {
  const rooms = [
    room({ room_id: '!a:example.org', name: 'Invited', state: 'invited' }),
    room({ room_id: '!b:example.org', name: 'Joined' }),
  ];

  expect(filterRoomsByQuery(rooms, '').map((r) => r.room_id)).toEqual(['!b:example.org']);
});

test('filterRoomsByQuery ranks rooms by fuzzy match against the display name', () => {
  const rooms = [
    room({ room_id: '!a:example.org', name: 'Random chat' }),
    room({ room_id: '!b:example.org', name: 'Engineering' }),
  ];

  expect(filterRoomsByQuery(rooms, 'eng').map((r) => r.room_id)).toEqual(['!b:example.org']);
});

test('filterRoomsByQuery respects the limit', () => {
  const rooms = [
    room({ room_id: '!a:example.org', name: 'Room A' }),
    room({ room_id: '!b:example.org', name: 'Room B' }),
    room({ room_id: '!c:example.org', name: 'Room C' }),
  ];

  expect(filterRoomsByQuery(rooms, '', 2)).toHaveLength(2);
});

test('unreadConversationsByPriority drops read rooms and the excluded room', () => {
  const rooms = [
    room({ room_id: '!a:example.org', unread: 0 }),
    room({ room_id: '!b:example.org', unread: 3 }),
    room({ room_id: '!c:example.org', unread: 1 }),
  ];

  expect(unreadConversationsByPriority(rooms, '!c:example.org')).toEqual(['!b:example.org']);
});

test('unreadConversationsByPriority ranks highlights above plain unread counts', () => {
  const rooms = [
    room({ room_id: '!a:example.org', unread: 10, highlight: 0 }),
    room({ room_id: '!b:example.org', unread: 1, highlight: 1 }),
  ];

  expect(unreadConversationsByPriority(rooms, null)).toEqual(['!b:example.org', '!a:example.org']);
});

test('unreadConversationsByPriority breaks a highlight tie on unread count', () => {
  const rooms = [
    room({ room_id: '!a:example.org', unread: 2, highlight: 1 }),
    room({ room_id: '!b:example.org', unread: 5, highlight: 1 }),
  ];

  expect(unreadConversationsByPriority(rooms, null)).toEqual(['!b:example.org', '!a:example.org']);
});

function merge(id: string, children: string[], notifications: MergedRoom['notifications'] = 'all') {
  return {
    id,
    name: id,
    primary: children[0],
    children: children.map((roomId) => ({ roomId, icon: null })),
    autoFollow: true,
    lastManualTarget: children[0],
    notifications,
  } satisfies MergedRoom;
}

function mergeUnreadIn(rooms: RoomListItemView[]) {
  return (source: MergedRoom) =>
    mergeUnread(source, (roomId) => rooms.find((item) => item.room_id === roomId), roomUnread);
}

test('a merge is one unread stop and its children never appear on their own', () => {
  const rooms = [
    room({ room_id: '!a:example.org', unread: 2 }),
    room({ room_id: '!b:example.org', unread: 1 }),
    room({ room_id: '!c:example.org', unread: 1 }),
  ];
  const merges = [merge('merge1', ['!a:example.org', '!b:example.org'])];

  expect(
    unreadConversationsByPriority(rooms, null, roomUnread, merges, mergeUnreadIn(rooms))
  ).toEqual(['merge1', '!c:example.org']);
});

test('the open merge is never the next unread target', () => {
  const rooms = [
    room({ room_id: '!a:example.org', unread: 2 }),
    room({ room_id: '!b:example.org', unread: 1 }),
  ];
  const merges = [merge('merge1', ['!a:example.org', '!b:example.org'])];

  expect(
    unreadConversationsByPriority(rooms, 'merge1', roomUnread, merges, mergeUnreadIn(rooms))
  ).toEqual([]);
});

test('a muted merge is skipped as an unread stop', () => {
  const rooms = [
    room({ room_id: '!a:example.org', unread: 2 }),
    room({ room_id: '!b:example.org', unread: 1 }),
  ];
  const merges = [merge('merge1', ['!a:example.org', '!b:example.org'], 'mute')];

  expect(
    unreadConversationsByPriority(rooms, null, roomUnread, merges, mergeUnreadIn(rooms))
  ).toEqual([]);
});

test('parseJumpQuery reads the type prefix off the query', () => {
  expect(parseJumpQuery('#eng')).toEqual({ kind: 'room', text: 'eng' });
  expect(parseJumpQuery('*design')).toEqual({ kind: 'space', text: 'design' });
  expect(parseJumpQuery(' @bob')).toEqual({ kind: 'direct', text: 'bob' });
  expect(parseJumpQuery('eng')).toEqual({ kind: null, text: 'eng' });
  expect(parseJumpQuery('#')).toEqual({ kind: 'room', text: '' });
});

test('filterRoomsByQuery keeps only the prefixed kind', () => {
  const rooms = [
    room({ room_id: '!a:example.org', name: 'Design', room_kind: 'space' }),
    room({ room_id: '!b:example.org', name: 'Design chat' }),
    room({ room_id: '!c:example.org', name: 'Designer', is_direct: true }),
  ];

  expect(filterRoomsByQuery(rooms, '*desi').map((r) => r.room_id)).toEqual(['!a:example.org']);
  expect(filterRoomsByQuery(rooms, '#desi').map((r) => r.room_id)).toEqual(['!b:example.org']);
  expect(filterRoomsByQuery(rooms, '@desi').map((r) => r.room_id)).toEqual(['!c:example.org']);
});

test('an empty query lists recent rooms, newest first, without spaces', () => {
  const rooms = [
    room({ room_id: '!a:example.org', latest_event: latest(10) }),
    room({ room_id: '!b:example.org', latest_event: latest(30) }),
    room({ room_id: '!c:example.org', room_kind: 'space', latest_event: latest(40) }),
    room({ room_id: '!d:example.org', latest_event: latest(20) }),
  ];

  expect(filterRoomsByQuery(rooms, '').map((r) => r.room_id)).toEqual([
    '!b:example.org',
    '!d:example.org',
    '!a:example.org',
  ]);
});

test('an empty spaces query still lists spaces', () => {
  const rooms = [
    room({ room_id: '!a:example.org' }),
    room({ room_id: '!b:example.org', room_kind: 'space' }),
  ];

  expect(filterRoomsByQuery(rooms, '*').map((r) => r.room_id)).toEqual(['!b:example.org']);
});

test('parentSpaceNames names a room after the first space that lists it', () => {
  const rooms = [
    room({
      room_id: '!space:example.org',
      name: 'Engineering',
      room_kind: 'space',
      space_children: [
        { room_id: '!a:example.org', via: [], order: null, suggested: false, origin_server_ts: 0 },
      ],
    }),
    room({ room_id: '!a:example.org', name: 'Backend' }),
  ];

  expect(parentSpaceNames(rooms).get('!a:example.org')).toBe('Engineering');
});
