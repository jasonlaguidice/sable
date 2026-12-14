import { expect, test } from 'vitest';

import type { RoomListItemView } from '#src/generated/protocol';

import { roomView } from '#lib/test-support/room-views.js';

import { mergePreviewRoom } from './merge-preview';

function event(body: string, timestamp: number | null): RoomListItemView['latest_event'] {
  return {
    sender: null,
    own: false,
    sender_label: null,
    kind: 'text',
    body,
    emotes: [],
    timestamp,
    sending: false,
    event_id: null,
  };
}

function setup(rooms: readonly RoomListItemView[]): {
  merge: { children: { roomId: string; icon: null }[] };
  byId: (roomId: string) => RoomListItemView | undefined;
} {
  return {
    merge: { children: rooms.map((room) => ({ roomId: room.room_id, icon: null })) },
    byId: (roomId: string) => rooms.find((room) => room.room_id === roomId),
  };
}

test('the merge previews the child with the newest latest event', () => {
  const rooms = [
    roomView({ room_id: '!a', latest_event: event('older', 1) }),
    roomView({ room_id: '!b', latest_event: event('newest', 9) }),
  ];
  const { merge, byId } = setup(rooms);

  expect(mergePreviewRoom(merge, byId)?.room_id).toBe('!b');
});

test('a tie on timestamp previews the earlier child', () => {
  const rooms = [
    roomView({ room_id: '!a', latest_event: event('first listed', 5) }),
    roomView({ room_id: '!b', latest_event: event('later listed', 5) }),
  ];
  const { merge, byId } = setup(rooms);

  expect(mergePreviewRoom(merge, byId)?.room_id).toBe('!a');
});

test('a child that is not a joined room never previews', () => {
  const rooms = [
    roomView({ room_id: '!a', latest_event: event('joined', 1) }),
    roomView({ room_id: '!left', state: 'left', latest_event: event('left', 9) }),
  ];
  const { merge, byId } = setup(rooms);

  expect(mergePreviewRoom(merge, byId)?.room_id).toBe('!a');

  const listedOnly = setup([roomView({ room_id: '!gone', state: 'left' })]);
  expect(mergePreviewRoom(listedOnly.merge, listedOnly.byId)).toBeNull();
});

test('a merge with nothing to preview has no preview room', () => {
  const rooms = [roomView({ room_id: '!a' }), roomView({ room_id: '!b', latest_event: null })];
  const { merge, byId } = setup(rooms);

  expect(mergePreviewRoom(merge, byId)).toBeNull();
});
