import { expect, test } from 'vitest';

import type { RoomListItemView } from '#src/generated/protocol';

import { mentionCount } from './merge-mention-count.js';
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

const rooms = [
  room({ room_id: '!open:example.org', highlight: 3, unread: 3 }),
  room({ room_id: '!a:example.org', highlight: 5, unread: 5 }),
  room({ room_id: '!b:example.org', highlight: 7, unread: 7 }),
];

test('counts every joined room that is not muted', () => {
  expect(mentionCount(rooms, roomNotifications)).toBe(15);
});

test('a muted room adds nothing while every other joined room adds its mentions', () => {
  const narrowed = [
    room({
      room_id: '!a:example.org',
      highlight: 5,
      unread: 5,
      notifying: 0,
      notification: { room: 'mute', default: 'all' },
    }),
    room({
      room_id: '!b:example.org',
      highlight: 7,
      unread: 7,
      notification: { room: 'mentions', default: 'all' },
    }),
  ];

  expect(mentionCount(narrowed, roomNotifications)).toBe(7);
});

test('spaces and rooms that are not joined add nothing', () => {
  const extra = [
    ...rooms,
    room({ room_id: '!space:example.org', room_kind: 'space', highlight: 9, unread: 9 }),
    room({ room_id: '!left:example.org', state: 'left', highlight: 9, unread: 9 }),
  ];
  expect(mentionCount(extra, roomNotifications)).toBe(15);
});
