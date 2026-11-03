import { expect, test } from 'vitest';

import type { RoomListItemView } from '#src/generated/protocol';

import { mentionCount } from './merge-mention-count.js';
import type { Merge } from './merged-rooms.svelte.js';
import { withCounts } from './summary-fixtures.js';
import { roomNotifications } from './unread.js';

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

function merges(notifications: Merge['notifications']): Record<string, Merge> {
  return {
    merge1: {
      name: 'Jane Doe',
      primary: '!a:example.org',
      children: [
        { roomId: '!a:example.org', icon: null },
        { roomId: '!b:example.org', icon: null },
      ],
      autoFollow: true,
      lastManualTarget: '!a:example.org',
      notifications,
    },
  };
}

const rooms = [
  room({ room_id: '!open:example.org', highlight: 3, unread: 3 }),
  room({ room_id: '!a:example.org', highlight: 5, unread: 5 }),
  room({ room_id: '!b:example.org', highlight: 7, unread: 7 }),
];

test('counts mentions from every joined room outside a merge', () => {
  expect(mentionCount(rooms, roomNotifications, {})).toBe(15);
});

test('a muted merge leaves out the mentions of its children', () => {
  expect(mentionCount(rooms, roomNotifications, merges('mute'))).toBe(3);
});

test('a merge that is not muted still counts its children', () => {
  expect(mentionCount(rooms, roomNotifications, merges('mentions'))).toBe(15);
  expect(mentionCount(rooms, roomNotifications, merges('all'))).toBe(15);
});

test('spaces and rooms that are not joined add nothing', () => {
  const extra = [
    ...rooms,
    room({ room_id: '!space:example.org', room_kind: 'space', highlight: 9, unread: 9 }),
    room({ room_id: '!left:example.org', state: 'left', highlight: 9, unread: 9 }),
  ];
  expect(mentionCount(extra, roomNotifications, {})).toBe(15);
});
