import { expect, test } from 'vitest';

import type { RoomListItemView } from '#src/generated/protocol';

import { mergeUnread } from '#lib/rooms/merge-unread.js';
import type { MergedRoom } from '#lib/rooms/merged-rooms.svelte.js';
import { roomUnread } from '#lib/rooms/unread.js';

import {
  filterRoomsByQuery,
  parentSpaceNames,
  parseJumpQuery,
  unreadConversationAtOffset,
  unreadConversationsByPriority,
  unreadRoomAtOffset,
} from './room-jump';
import { roomView } from '#lib/test-support/room-views.js';

function room(overrides: Partial<RoomListItemView> & { room_id: string }): RoomListItemView {
  return roomView(overrides);
}

function latest(timestamp: number): RoomListItemView['latest_event'] {
  return {
    sender: null,
    own: false,
    sender_label: null,
    kind: 'text',
    body: '',
    emotes: [],
    timestamp,
    sending: false,
    event_id: null,
  };
}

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

function merge(id: string, children: string[]) {
  return {
    id,
    name: id,
    primary: children[0],
    children: children.map((roomId) => ({ roomId, icon: null })),
    autoFollow: true,
    lastManualTarget: children[0],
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

test('a merge whose children are all muted is skipped as an unread stop', () => {
  const rooms = [
    room({ room_id: '!a:example.org', unread: 2, notification: { room: 'mute', default: 'all' } }),
    room({ room_id: '!b:example.org', unread: 1, notification: { room: 'mute', default: 'all' } }),
  ];
  const merges = [merge('merge1', ['!a:example.org', '!b:example.org'])];

  expect(
    unreadConversationsByPriority(rooms, null, roomUnread, merges, mergeUnreadIn(rooms))
  ).toEqual([]);
});

test('unread navigation skips read rooms and wraps in both directions', () => {
  const rooms = [
    room({ room_id: '!a:example.org', unread: 1 }),
    room({ room_id: '!b:example.org' }),
    room({ room_id: '!c:example.org', unread: 2 }),
  ];

  expect(unreadRoomAtOffset(rooms, '!a:example.org', 1, roomUnread)?.room_id).toBe(
    '!c:example.org'
  );
  expect(unreadRoomAtOffset(rooms, '!c:example.org', 1, roomUnread)?.room_id).toBe(
    '!a:example.org'
  );
  expect(unreadRoomAtOffset(rooms, '!c:example.org', -1, roomUnread)?.room_id).toBe(
    '!a:example.org'
  );
  expect(unreadRoomAtOffset(rooms, '!a:example.org', -1, roomUnread)?.room_id).toBe(
    '!c:example.org'
  );
});

test('unread navigation starts from the current room after it becomes read', () => {
  const rooms = [
    room({ room_id: '!a:example.org', unread: 1 }),
    room({ room_id: '!b:example.org', unread: 1 }),
    room({ room_id: '!c:example.org', unread: 1 }),
  ];
  expect(unreadRoomAtOffset(rooms, '!a:example.org', 1, roomUnread)?.room_id).toBe(
    '!b:example.org'
  );
  rooms[1] = room({ room_id: '!b:example.org' });

  expect(unreadRoomAtOffset(rooms, '!b:example.org', 1, roomUnread)?.room_id).toBe(
    '!c:example.org'
  );
  expect(unreadRoomAtOffset(rooms, '!b:example.org', -1, roomUnread)?.room_id).toBe(
    '!a:example.org'
  );
});

test('unread navigation includes rooms marked unread and direct messages', () => {
  const rooms = [
    room({ room_id: '!a:example.org' }),
    room({ room_id: '!b:example.org', marked_unread: true, is_direct: true }),
  ];

  expect(unreadRoomAtOffset(rooms, '!a:example.org', 1, roomUnread)?.room_id).toBe(
    '!b:example.org'
  );
});

test('unread navigation skips spaces and rooms that are not joined', () => {
  const rooms = [
    room({ room_id: '!space:example.org', room_kind: 'space', unread: 3 }),
    room({ room_id: '!invite:example.org', state: 'invited', unread: 2 }),
    room({ room_id: '!left:example.org', state: 'left', unread: 1 }),
    room({ room_id: '!joined:example.org', unread: 1 }),
  ];

  expect(unreadRoomAtOffset(rooms, null, 1, roomUnread)?.room_id).toBe('!joined:example.org');
});

test('unread navigation starts at either end when no room is open', () => {
  const rooms = [
    room({ room_id: '!a:example.org', unread: 1 }),
    room({ room_id: '!b:example.org', unread: 1 }),
  ];

  expect(unreadRoomAtOffset(rooms, null, 1, roomUnread)?.room_id).toBe('!a:example.org');
  expect(unreadRoomAtOffset(rooms, null, -1, roomUnread)?.room_id).toBe('!b:example.org');
});

test('unread navigation stays put when no other room is unread', () => {
  const rooms = [room({ room_id: '!a:example.org', unread: 1 })];

  expect(unreadRoomAtOffset(rooms, '!a:example.org', 1, roomUnread)).toBeNull();
  expect(unreadRoomAtOffset([], null, -1, roomUnread)).toBeNull();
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

test('an empty query keeps the room list order, without spaces', () => {
  const rooms = [
    room({ room_id: '!b:example.org' }),
    room({ room_id: '!c:example.org', room_kind: 'space' }),
    room({ room_id: '!d:example.org', latest_event: latest(20) }),
    room({ room_id: '!a:example.org', latest_event: latest(30) }),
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

test('an empty spaces query lists spaces by their most recent room', () => {
  const child = (room_id: string) => ({
    room_id,
    via: [],
    order: null,
    suggested: false,
    origin_server_ts: 0,
    private: false,
  });
  const rooms = [
    room({ room_id: '!recent:example.org' }),
    room({ room_id: '!old:example.org' }),
    room({
      room_id: '!alpha:example.org',
      name: 'Alpha',
      room_kind: 'space',
      space_children: [child('!old:example.org')],
    }),
    room({
      room_id: '!beta:example.org',
      name: 'Beta',
      room_kind: 'space',
      space_children: [child('!sub:example.org')],
    }),
    room({
      room_id: '!sub:example.org',
      name: 'Sub',
      room_kind: 'space',
      space_children: [child('!recent:example.org'), child('!beta:example.org')],
    }),
  ];

  expect(filterRoomsByQuery(rooms, '*').map((r) => r.room_id)).toEqual([
    '!beta:example.org',
    '!sub:example.org',
    '!alpha:example.org',
  ]);
});

test('parentSpaceNames names a room after the first space that lists it', () => {
  const rooms = [
    room({
      room_id: '!space:example.org',
      name: 'Engineering',
      room_kind: 'space',
      space_children: [
        {
          room_id: '!a:example.org',
          via: [],
          order: null,
          suggested: false,
          origin_server_ts: 0,
          private: false,
        },
      ],
    }),
    room({ room_id: '!a:example.org', name: 'Backend' }),
  ];

  expect(parentSpaceNames(rooms).get('!a:example.org')).toBe('Engineering');
});

const A = '!a:example.org';
const B = '!b:example.org';
const C = '!c:example.org';

test('unread conversation navigation wraps in both directions and skips read ones', () => {
  const rooms = [
    room({ room_id: A, unread: 1 }),
    room({ room_id: B }),
    room({ room_id: C, unread: 2 }),
  ];
  const order = [A, B, C];

  expect(unreadConversationAtOffset(order, A, 1, rooms)).toBe(C);
  expect(unreadConversationAtOffset(order, C, 1, rooms)).toBe(A);
  expect(unreadConversationAtOffset(order, C, -1, rooms)).toBe(A);
  expect(unreadConversationAtOffset(order, A, -1, rooms)).toBe(C);
});

test('unread conversation navigation skips the current conversation and returns null when nothing else is unread', () => {
  const rooms = [room({ room_id: A, unread: 1 }), room({ room_id: B })];

  expect(unreadConversationAtOffset([A, B], A, 1, rooms)).toBeNull();
  expect(unreadConversationAtOffset([A, B], B, 1, rooms)).toBe(A);
});

test('unread conversation navigation starts at either end when nothing is open', () => {
  const rooms = [
    room({ room_id: A, unread: 1 }),
    room({ room_id: B }),
    room({ room_id: C, unread: 1 }),
  ];

  expect(unreadConversationAtOffset([A, B, C], null, 1, rooms)).toBe(A);
  expect(unreadConversationAtOffset([A, B, C], null, -1, rooms)).toBe(C);
});

test('unread conversation navigation skips spaces and rooms that are not joined', () => {
  const rooms = [
    room({ room_id: '!space:example.org', room_kind: 'space', unread: 3 }),
    room({ room_id: '!invite:example.org', state: 'invited', unread: 2 }),
    room({ room_id: A, unread: 1 }),
  ];
  const order = ['!space:example.org', '!invite:example.org', A];

  expect(unreadConversationAtOffset(order, null, 1, rooms)).toBe(A);
});

test('unread conversation navigation treats a merge as one stop addressed by its merge id', () => {
  const rooms = [
    room({ room_id: A, unread: 2 }),
    room({ room_id: B, unread: 1 }),
    room({ room_id: C, unread: 1 }),
  ];
  const merges = [merge('merge1', [A, B])];
  const order = ['merge1', C];
  const args = [rooms, merges, roomUnread, mergeUnreadIn(rooms)] as const;

  expect(unreadConversationAtOffset(order, null, 1, ...args)).toBe('merge1');
  expect(unreadConversationAtOffset(order, 'merge1', 1, ...args)).toBe(C);
  expect(unreadConversationAtOffset(order, C, 1, ...args)).toBe('merge1');
  expect(unreadConversationAtOffset(order, 'merge1', -1, ...args)).toBe(C);
});

test('unread conversation navigation skips a merge whose children are all muted', () => {
  const rooms = [
    room({ room_id: A, unread: 2, notification: { room: 'mute', default: 'all' } }),
    room({ room_id: C, unread: 1 }),
  ];
  const merges = [merge('merge1', [A])];

  expect(
    unreadConversationAtOffset(['merge1', C], C, 1, rooms, merges, roomUnread, mergeUnreadIn(rooms))
  ).toBeNull();
});
