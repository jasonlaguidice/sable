import { expect, test } from 'vitest';

import type { RoomListItemView } from '#src/generated/protocol';

import { resolveMergeChildIcon } from './merge-child-icon.js';

import { withCounts } from '#lib/rooms/summary-fixtures.js';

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
    is_tombstoned: false,
    room_kind: 'text',
    call_participants: [],
    screen_sharers: [],
    supports_knock: true,
    supports_restricted: true,
    supports_knock_restricted: true,
    space_children: [],
    bridge: null,
    unread: 0,
    notifying: 0,
    highlight: 0,
    marked_unread: false,
    latest_event: null,
    ...overrides,
  });
}

function space(overrides: Partial<RoomListItemView>): RoomListItemView {
  return room({ room_kind: 'space', ...overrides });
}

test('a manual override wins outright, even with no room list to fall back on', () => {
  const icon = resolveMergeChildIcon(
    { roomId: '!child:example.org', icon: 'mxc://example.org/manual' },
    []
  );

  expect(icon).toBe('mxc://example.org/manual');
});

test('a manual override wins over a resolvable parent space', () => {
  const rooms = [
    space({
      room_id: '!space:example.org',
      avatar_url: 'mxc://example.org/space-icon',
      space_children: [
        {
          room_id: '!child:example.org',
          via: [],
          order: null,
          origin_server_ts: 0,
          suggested: false,
        },
      ],
    }),
  ];

  const icon = resolveMergeChildIcon(
    { roomId: '!child:example.org', icon: 'mxc://example.org/manual' },
    rooms
  );

  expect(icon).toBe('mxc://example.org/manual');
});

test('falls through to the parent space icon when there is no manual override', () => {
  const rooms = [
    room({ room_id: '!child:example.org' }),
    space({
      room_id: '!space:example.org',
      avatar_url: 'mxc://example.org/space-icon',
      space_children: [
        {
          room_id: '!child:example.org',
          via: [],
          order: null,
          origin_server_ts: 0,
          suggested: false,
        },
      ],
    }),
  ];

  const icon = resolveMergeChildIcon({ roomId: '!child:example.org', icon: null }, rooms);

  expect(icon).toBe('mxc://example.org/space-icon');
});

test('resolves to null when no space claims the child room, so the caller shows its own glyph', () => {
  const rooms = [
    room({ room_id: '!child:example.org' }),
    space({
      room_id: '!unrelated-space:example.org',
      avatar_url: 'mxc://example.org/unrelated',
      space_children: [
        {
          room_id: '!other:example.org',
          via: [],
          order: null,
          origin_server_ts: 0,
          suggested: false,
        },
      ],
    }),
  ];

  const icon = resolveMergeChildIcon({ roomId: '!child:example.org', icon: null }, rooms);

  expect(icon).toBeNull();
});

test('resolves to null when the child room is not in the room list at all', () => {
  const rooms = [room({ room_id: '!someone-else:example.org' })];

  const icon = resolveMergeChildIcon({ roomId: '!child:example.org', icon: null }, rooms);

  expect(icon).toBeNull();
});

test('resolves to null with an entirely empty room list', () => {
  const icon = resolveMergeChildIcon({ roomId: '!child:example.org', icon: null }, []);

  expect(icon).toBeNull();
});

test('a parent space that itself has no avatar still resolves to null', () => {
  const rooms = [
    space({
      room_id: '!space:example.org',
      avatar_url: null,
      space_children: [
        {
          room_id: '!child:example.org',
          via: [],
          order: null,
          origin_server_ts: 0,
          suggested: false,
        },
      ],
    }),
  ];

  const icon = resolveMergeChildIcon({ roomId: '!child:example.org', icon: null }, rooms);

  expect(icon).toBeNull();
});

test('an invited (not yet joined) space does not count as a resolvable parent', () => {
  const rooms = [
    space({
      room_id: '!space:example.org',
      state: 'invited',
      avatar_url: 'mxc://example.org/space-icon',
      space_children: [
        {
          room_id: '!child:example.org',
          via: [],
          order: null,
          origin_server_ts: 0,
          suggested: false,
        },
      ],
    }),
  ];

  const icon = resolveMergeChildIcon({ roomId: '!child:example.org', icon: null }, rooms);

  expect(icon).toBeNull();
});

test('a tombstoned space does not count as a resolvable parent', () => {
  const rooms = [
    space({
      room_id: '!space:example.org',
      is_tombstoned: true,
      avatar_url: 'mxc://example.org/space-icon',
      space_children: [
        {
          room_id: '!child:example.org',
          via: [],
          order: null,
          origin_server_ts: 0,
          suggested: false,
        },
      ],
    }),
  ];

  const icon = resolveMergeChildIcon({ roomId: '!child:example.org', icon: null }, rooms);

  expect(icon).toBeNull();
});

test('an empty-string icon override is treated the same as no override', () => {
  const rooms = [
    space({
      room_id: '!space:example.org',
      avatar_url: 'mxc://example.org/space-icon',
      space_children: [
        {
          room_id: '!child:example.org',
          via: [],
          order: null,
          origin_server_ts: 0,
          suggested: false,
        },
      ],
    }),
  ];

  const icon = resolveMergeChildIcon({ roomId: '!child:example.org', icon: '' }, rooms);

  expect(icon).toBe('mxc://example.org/space-icon');
});
