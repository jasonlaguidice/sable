import { expect, test } from 'vitest';

import type { NotificationModeView, RoomListItemView } from '#src/generated/protocol';

import { joinedMergeChildren, mergeUnread } from './merge-unread.js';
import type { Merge } from './merged-rooms.svelte.js';
import { withCounts } from './summary-fixtures.js';
import { roomUnread, type RoomUnread, type UnreadCount } from './unread.js';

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
    group_members: [],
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
    can_manage_children: false,
    bridge: null,
    media_previews: null,
    unread: 0,
    highlight: 0,
    marked_unread: false,
    latest_event: null,
    ...overrides,
    notifying: overrides.notifying ?? overrides.unread ?? 0,
  });
}

function merge(): Pick<Merge, 'children'> {
  return {
    children: [
      { roomId: '!a:example.org', icon: null },
      { roomId: '!b:example.org', icon: null },
    ],
  };
}

function lookup(rooms: readonly RoomListItemView[]) {
  return (roomId: string) => rooms.find((candidate) => candidate.room_id === roomId);
}

// Resolves a room's counts the way the core does, so a test can hand
// `mergeUnread` a child that is already narrowed by its own rule.
function narrowed(modes: Record<string, NotificationModeView>): RoomUnread {
  return (entry: RoomListItemView): UnreadCount => {
    const counts = roomUnread(entry);
    switch (modes[entry.room_id] ?? entry.notification.default) {
      case 'mute':
        return { unread: 0, highlight: 0, marked: counts.marked ?? false, notifying: 0 };
      case 'mentions':
        return { ...counts, notifying: counts.highlight };
      default:
        return counts;
    }
  };
}

const rooms = [
  room({ room_id: '!a:example.org', unread: 2, highlight: 1 }),
  room({ room_id: '!b:example.org', unread: 5, marked_unread: true }),
];

test('sums each child through unreadFor, notifying included', () => {
  expect(mergeUnread(merge(), lookup(rooms), narrowed({}))).toEqual({
    unread: 7,
    highlight: 1,
    marked: true,
    notifying: 7,
  });
});

test("each child's own notification mode applies before summing", () => {
  expect(mergeUnread(merge(), lookup(rooms), narrowed({ '!a:example.org': 'mute' }))).toEqual({
    unread: 5,
    highlight: 0,
    marked: true,
    notifying: 5,
  });
});

test('the sum is plain: no merge-level narrowing on top of the children', () => {
  expect(mergeUnread(merge(), lookup(rooms), narrowed({ '!a:example.org': 'mentions' }))).toEqual({
    unread: 7,
    highlight: 1,
    marked: true,
    notifying: 6,
  });
});

test('a child under the account default is summed exactly as itself', () => {
  const single = room({ room_id: '!a:example.org', unread: 4, highlight: 2, marked_unread: true });

  expect(
    mergeUnread(
      { children: [{ roomId: '!a:example.org', icon: null }] },
      lookup([single]),
      roomUnread
    )
  ).toEqual(roomUnread(single));
});

test('missing and non-joined children contribute nothing', () => {
  const present = [
    room({ room_id: '!a:example.org', unread: 3 }),
    room({ room_id: '!b:example.org', unread: 9, state: 'left' }),
  ];

  expect(joinedMergeChildren(merge(), lookup(present)).map((entry) => entry.room_id)).toEqual([
    '!a:example.org',
  ]);
  expect(mergeUnread(merge(), lookup(present), narrowed({})).unread).toBe(3);
  expect(mergeUnread(merge(), lookup([]), narrowed({}))).toEqual({
    unread: 0,
    highlight: 0,
    marked: false,
    notifying: 0,
  });
});
