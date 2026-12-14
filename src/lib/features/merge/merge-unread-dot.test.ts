import { expect, test } from 'vitest';

import type { RoomListItemView } from '#src/generated/protocol';

import { roomView } from '#lib/test-support/room-views.js';
import type { UnreadDot } from '#lib/rooms/quiet-rooms.svelte.js';

import {
  mergeDotHidden,
  mergeUnreadDot,
  setMergeUnreadDot,
  type MergeUnreadDot,
} from './merge-unread-dot';

/** A merge over the given children, plus the dot each child keeps on file. */
function setup(
  rooms: readonly RoomListItemView[],
  dots: Record<string, UnreadDot> = {}
): {
  merge: { children: { roomId: string; icon: null }[] };
  byId: (roomId: string) => RoomListItemView | undefined;
  dotOf: (roomId: string) => UnreadDot;
} {
  return {
    merge: { children: rooms.map((room) => ({ roomId: room.room_id, icon: null })) },
    byId: (roomId: string) => rooms.find((room) => room.room_id === roomId),
    dotOf: (roomId: string) => dots[roomId] ?? 'default',
  };
}

test('a merge shows the dot state its children all share', () => {
  const rooms = [roomView({ room_id: '!a' }), roomView({ room_id: '!b' })];

  const hidden = setup(rooms, { '!a': 'hide', '!b': 'hide' });
  expect(mergeUnreadDot(hidden.merge, hidden.byId, hidden.dotOf)).toBe('hide');

  const shown = setup(rooms, { '!a': 'show', '!b': 'show' });
  expect(mergeUnreadDot(shown.merge, shown.byId, shown.dotOf)).toBe('show');
});

test('a merge shows no dot state while its children disagree', () => {
  const rooms = [roomView({ room_id: '!a' }), roomView({ room_id: '!b' })];

  const disagree = setup(rooms, { '!a': 'hide', '!b': 'default' });
  expect(mergeUnreadDot(disagree.merge, disagree.byId, disagree.dotOf)).toBe('mixed');
});

test('a merge with no joined child shows no dot state', () => {
  const rooms = [roomView({ room_id: '!a', state: 'left' })];

  const empty = setup(rooms, { '!a': 'hide' });
  expect(mergeUnreadDot(empty.merge, empty.byId, empty.dotOf)).toBe('mixed');

  const missing = setup([], { '!a': 'hide' });
  expect(mergeUnreadDot(missing.merge, missing.byId, missing.dotOf)).toBe('mixed');

  expect(mergeDotHidden(empty.merge, empty.byId, empty.dotOf)).toBe(false);
});

test('a child that is not a joined room decides nothing, joined or listed', () => {
  const rooms = [roomView({ room_id: '!a' }), roomView({ room_id: '!b', state: 'left' })];

  const agree = setup(rooms, { '!a': 'hide', '!b': 'show' });
  expect(mergeUnreadDot(agree.merge, agree.byId, agree.dotOf)).toBe('hide');
  expect(mergeDotHidden(agree.merge, agree.byId, agree.dotOf)).toBe(true);

  const oneChild = setup(rooms.slice(0, 1));
  expect(mergeDotHidden(oneChild.merge, oneChild.byId, oneChild.dotOf)).toBe(false);
});

test('setting a merge dot writes every listed child', () => {
  const rooms = [roomView({ room_id: '!a' }), roomView({ room_id: '!b', state: 'left' })];
  const written: [string, MergeUnreadDot][] = [];

  setMergeUnreadDot(
    rooms.map((room) => room.room_id),
    'hide',
    (roomId, dot) => {
      written.push([roomId, dot]);
    }
  );

  expect(written).toEqual([
    ['!a', 'hide'],
    ['!b', 'hide'],
  ]);
});
