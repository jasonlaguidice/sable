import { expect, test } from 'vitest';

import type { LatestEventView, RoomListItemView } from '#src/generated/protocol';
import type { SidebarThread } from '#lib/features/sidebar/thread-sidebar.svelte.js';

import { roomView } from '#lib/test-support/room-views.js';

import { joinedChildRoomIds, mergeThreadRevision, mergeThreadRows } from './merge-thread-rows';

function latest(eventId: string | null): LatestEventView {
  return {
    sender: null,
    own: false,
    sender_label: null,
    kind: 'text',
    body: 'hi',
    emotes: [],
    timestamp: 1,
    sending: false,
    event_id: eventId,
  };
}

function merge(roomIds: readonly string[]) {
  return { children: roomIds.map((roomId) => ({ roomId, icon: null })) };
}

function lookup(
  rooms: readonly RoomListItemView[]
): (roomId: string) => RoomListItemView | undefined {
  return (roomId) => rooms.find((room) => room.room_id === roomId);
}

test('mergeThreadRows puts pinned rows first, then newest activity first', () => {
  const rowsOf = (roomId: string): readonly SidebarThread[] =>
    roomId === '!a:example.org'
      ? [
          { id: '$a-old', title: 'A quiet', timestamp: 100, pinned: false, unread: true },
          { id: '$a-pin', title: 'A pinned', timestamp: 50, pinned: true, unread: false },
        ]
      : [{ id: '$b-new', title: 'B new', timestamp: 200, pinned: false, unread: false }];

  const rows = mergeThreadRows(['!a:example.org', '!b:example.org'], rowsOf);

  expect(rows.map((row) => [row.id, row.roomId])).toEqual([
    ['$a-pin', '!a:example.org'],
    ['$b-new', '!b:example.org'],
    ['$a-old', '!a:example.org'],
  ]);
});

test('mergeThreadRows keeps child order and row order for equal sort keys', () => {
  const rowsOf = (roomId: string): readonly SidebarThread[] => [
    { id: `${roomId}-first`, title: 'First', timestamp: 100, pinned: false, unread: false },
    { id: `${roomId}-second`, title: 'Second', timestamp: 100, pinned: false, unread: false },
  ];

  const rows = mergeThreadRows(['!a:example.org', '!b:example.org'], rowsOf);

  expect(rows.map((row) => row.id)).toEqual([
    '!a:example.org-first',
    '!a:example.org-second',
    '!b:example.org-first',
    '!b:example.org-second',
  ]);
});

test('mergeThreadRows skips children without rows and copies every row', () => {
  const empty: readonly SidebarThread[] = [];
  const rows = [{ id: '$a', title: 'A', timestamp: 1, pinned: false, unread: false }];
  const rowsOf = (roomId: string): readonly SidebarThread[] =>
    roomId === '!a:example.org' ? rows : empty;

  const combined = mergeThreadRows(['!a:example.org', '!b:example.org'], rowsOf);

  expect(combined).toEqual([
    { id: '$a', title: 'A', timestamp: 1, pinned: false, unread: false, roomId: '!a:example.org' },
  ]);
  expect(combined[0]).not.toBe(rows[0]);
});

test('mergeThreadRows never mutates the child order or the rows it was given', () => {
  const rowsA: SidebarThread[] = [
    { id: '$a', title: 'A', timestamp: 10, pinned: true, unread: false },
  ];
  const rowsB: SidebarThread[] = [
    { id: '$b', title: 'B', timestamp: 20, pinned: false, unread: true },
  ];
  const childRoomIds = ['!a:example.org', '!b:example.org'];
  const rowsOf = (roomId: string): readonly SidebarThread[] =>
    roomId === '!a:example.org' ? rowsA : rowsB;

  const combined = mergeThreadRows(childRoomIds, rowsOf);

  expect(childRoomIds).toEqual(['!a:example.org', '!b:example.org']);
  expect(rowsA).toEqual([{ id: '$a', title: 'A', timestamp: 10, pinned: true, unread: false }]);
  expect(rowsB).toEqual([{ id: '$b', title: 'B', timestamp: 20, pinned: false, unread: true }]);
  expect(combined.every((row) => ![...rowsA, ...rowsB].includes(row))).toBe(true);
});

test('mergeThreadRevision follows the latest event id of each joined child', () => {
  const rooms = [
    roomView({ room_id: '!one:example.org', latest_event: latest('$one') }),
    roomView({ room_id: '!two:example.org', latest_event: latest('$two') }),
  ];
  const source = merge(['!one:example.org', '!two:example.org']);

  expect(mergeThreadRevision(source, lookup(rooms))).toBe('$one\n$two');
  expect(mergeThreadRevision(source, lookup(rooms))).toBe('$one\n$two');

  const changedRooms = rooms.map((room) => ({
    ...room,
    latest_event: latest(`${room.latest_event?.event_id}x`),
  }));

  expect(mergeThreadRevision(source, lookup(changedRooms))).toBe('$onex\n$twox');
});

test('mergeThreadRevision ignores children that are not joined rooms', () => {
  const joined = roomView({ room_id: '!a:example.org', latest_event: latest('$a') });
  const left = roomView({ room_id: '!b:example.org', state: 'left', latest_event: latest('$b') });
  const byId = lookup([joined, left]);

  expect(mergeThreadRevision(merge(['!a:example.org', '!b:example.org']), byId)).toBe('$a');
  expect(mergeThreadRevision(merge([]), byId)).toBe('');
  expect(mergeThreadRevision(merge(['!gone:example.org']), byId)).toBe('');
});

test('mergeThreadRevision of a joined child without a latest event is an empty slot', () => {
  const rooms = [
    roomView({ room_id: '!a:example.org' }),
    roomView({ room_id: '!b:example.org', latest_event: latest('$b') }),
  ];
  const byId = lookup(rooms);

  expect(mergeThreadRevision(merge(['!a:example.org', '!b:example.org']), byId)).toBe('\n$b');
});

test('joinedChildRoomIds skips non-joined children and keeps child order', () => {
  const rooms = [
    roomView({ room_id: '!a:example.org' }),
    roomView({ room_id: '!b:example.org', state: 'left' }),
    roomView({ room_id: '!c:example.org', state: 'invited' }),
  ];
  const byId = lookup(rooms);

  const ids = joinedChildRoomIds(
    merge(['!b:example.org', '!a:example.org', '!gone:example.org']),
    byId
  );

  expect(ids).toEqual(['!a:example.org']);
});
