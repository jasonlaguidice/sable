import { expect, test } from 'vitest';

import type { MemberView, TimelineItemView } from '#src/generated/protocol';

import { dialogTarget } from './merge-dialog-target.js';
import { timelineItem } from '#lib/features/room/timeline/test-items.js';
import { memberView } from '#lib/test-support/room-views.js';

const childA = '!child-a:example.org';
const childB = '!child-b:example.org';

const aliceA = memberView({ user_id: '@alice:example.org', display_name: 'Alice A' });
const bobB = memberView({ user_id: '@bob:example.org', display_name: 'Bob B' });

const itemA = timelineItem('a', 'alpha', { eventId: '$a' });
const itemB = timelineItem('b', 'beta', { eventId: '$b' });

/** The resolver a merged feed hands its dialogs: each event lives in one child room. */
function childRoomOf(item: TimelineItemView): string | undefined {
  if (item.event_id === '$a') return childA;
  if (item.event_id === '$b') return childB;
  return undefined;
}

function childMembers(roomId: string): readonly MemberView[] {
  if (roomId === childA) return [aliceA];
  return roomId === childB ? [bobB] : [];
}

test('each item resolves to its own child room with that room’s members', () => {
  const resolve = {
    roomId: '',
    members: [],
    roomOf: childRoomOf,
    membersFor: childMembers,
  };

  expect(dialogTarget(itemA, resolve)).toEqual({
    roomId: childA,
    members: [aliceA],
    blocked: false,
  });
  expect(dialogTarget(itemB, resolve)).toEqual({
    roomId: childB,
    members: [bobB],
    blocked: false,
  });
});

test('without a per-item resolver the container room and members are used', () => {
  const container = [memberView({ user_id: '@carol:example.org' })];

  expect(dialogTarget(itemA, { roomId: childA, members: container })).toEqual({
    roomId: childA,
    members: container,
    blocked: false,
  });
});

test('an unmerged timeline with no container room still acts in the empty room', () => {
  // The harness hosts pass no room at all: an empty container id is the
  // acting room, not a blocked one.
  expect(dialogTarget(itemA, { roomId: '', members: [] })).toEqual({
    roomId: '',
    members: [],
    blocked: false,
  });
});

test('a message without any resolvable room is blocked from acting', () => {
  // An event the merged feed cannot place in a child room, with no container
  // room either: a dialog must not aim its core call at the empty string.
  const orphan = timelineItem('orphan', 'lost', { eventId: '$orphan' });
  const resolve = { roomId: '', members: [], roomOf: childRoomOf, membersFor: childMembers };

  expect(dialogTarget(orphan, resolve)).toEqual({ roomId: '', members: [], blocked: true });
});

test('a merged resolver that falls back to the container room is never blocked', () => {
  const clone = timelineItem('clone', 'copied', { eventId: '$clone' });
  const resolve = {
    roomId: childB,
    members: [bobB],
    roomOf: childRoomOf,
    membersFor: childMembers,
  };

  expect(dialogTarget(clone, resolve)).toEqual({
    roomId: childB,
    members: [bobB],
    blocked: false,
  });
});

test('a resolved room without a member list falls back to the container list', () => {
  const container = [memberView({ user_id: '@carol:example.org' })];

  expect(dialogTarget(itemA, { roomId: '', members: container, roomOf: childRoomOf })).toEqual({
    roomId: childA,
    members: container,
    blocked: false,
  });
});
