import { expect, test } from 'vitest';

import type { NotificationModeView, RoomSummary } from '#src/generated/protocol';

import { applyMergeMode, joinedMergeChildren, mergeUnread } from './merge-unread.js';
import type { Merge } from './merged-rooms.svelte.js';
import { roomUnread } from './unread.js';

function room(overrides: Partial<RoomSummary>): RoomSummary {
  return {
    room_id: '!r:example.org',
    canonical_alias: null,
    name: null,
    topic: null,
    avatar_url: null,
    is_direct: true,
    direct_targets: [],
    join_rule: 'invite',
    tags: [],
    state: 'joined',
    encrypted: null,
    is_space: false,
    is_tombstoned: false,
    room_type: null,
    is_voice: false,
    call_participants: [],
    supports_knock: true,
    supports_restricted: true,
    supports_knock_restricted: true,
    space_children: [],
    unread: 0,
    highlight: 0,
    marked_unread: false,
    latest_event: null,
    ...overrides,
  };
}

function merge(
  notifications: NotificationModeView = 'all'
): Pick<Merge, 'children' | 'notifications'> {
  return {
    children: [
      { roomId: '!a:example.org', icon: null },
      { roomId: '!b:example.org', icon: null },
    ],
    notifications,
  };
}

function lookup(rooms: readonly RoomSummary[]) {
  return (roomId: string) => rooms.find((candidate) => candidate.room_id === roomId);
}

function modes(byRoom: Record<string, NotificationModeView>) {
  return (entry: RoomSummary) => roomUnread(entry, byRoom[entry.room_id] ?? 'all');
}

const rooms = [
  room({ room_id: '!a:example.org', unread: 2, highlight: 1 }),
  room({ room_id: '!b:example.org', unread: 5, marked_unread: true }),
];

test('sums each child through unreadFor, notifying included', () => {
  expect(mergeUnread(merge(), lookup(rooms), modes({}))).toEqual({
    unread: 7,
    highlight: 1,
    marked: true,
    notifying: 7,
  });
});

test("each child's own notification mode applies before summing", () => {
  expect(mergeUnread(merge(), lookup(rooms), modes({ '!a:example.org': 'mute' }))).toEqual({
    unread: 5,
    highlight: 0,
    marked: true,
    notifying: 5,
  });
});

test("the merge's mentions mode notifies only for mentions, like a mentions-only room", () => {
  expect(mergeUnread(merge('mentions'), lookup(rooms), modes({}))).toEqual({
    unread: 7,
    highlight: 1,
    marked: true,
    notifying: 1,
  });
});

test("the merge's mute mode clears counts but keeps a manual unread mark, like a muted room", () => {
  expect(mergeUnread(merge('mute'), lookup(rooms), modes({}))).toEqual({
    unread: 0,
    highlight: 0,
    marked: true,
    notifying: 0,
  });
});

test('missing and non-joined children contribute nothing', () => {
  const present = [
    room({ room_id: '!a:example.org', unread: 3 }),
    room({ room_id: '!b:example.org', unread: 9, state: 'left' }),
  ];

  expect(joinedMergeChildren(merge(), lookup(present)).map((entry) => entry.room_id)).toEqual([
    '!a:example.org',
  ]);
  expect(mergeUnread(merge(), lookup(present), modes({})).unread).toBe(3);
  expect(mergeUnread(merge(), lookup([]), modes({}))).toEqual({
    unread: 0,
    highlight: 0,
    marked: false,
    notifying: 0,
  });
});

test('applyMergeMode matches roomUnread for a single room under each mode', () => {
  const single = room({ unread: 4, highlight: 2, marked_unread: true });
  for (const mode of ['all', 'mentions', 'mute'] as const) {
    expect(applyMergeMode(roomUnread(single), mode)).toEqual(roomUnread(single, mode));
  }
});
