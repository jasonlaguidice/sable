import { expect, test, vi } from 'vitest';

import type { RoomListItemView, RpcParams, Rpc } from '#src/generated/protocol';

vi.mock('$app/navigation', () => ({ goto: vi.fn(() => Promise.resolve()) }));
vi.mock('$app/state', () => ({ page: { params: {}, url: { pathname: '/' }, state: {} } }));

import { conversationPath, markConversationRead, openConversationId } from './merge-navigation.js';
import type { Merge } from '#lib/rooms/merged-rooms.svelte.js';
import { withCounts } from '#lib/rooms/summary-fixtures.js';

function room(overrides: Partial<RoomListItemView> & { room_id: string }): RoomListItemView {
  return withCounts({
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
    is_tombstoned: false,
    room_kind: 'text',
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
    notifying: 0,
    highlight: 0,
    marked_unread: false,
    latest_event: { timestamp: 1 } as RoomListItemView['latest_event'],
    ...overrides,
  });
}

const merges: Record<string, Merge> = {
  merge1: {
    name: 'Jane Doe',
    primary: '!a:example.org',
    children: [
      { roomId: '!a:example.org', icon: null },
      { roomId: '!b:example.org', icon: null },
    ],
    autoFollow: true,
    lastManualTarget: '!a:example.org',
  },
};

const rooms = [
  room({ room_id: '!a:example.org', unread: 2 }),
  room({ room_id: '!b:example.org', unread: 1 }),
  room({ room_id: '!c:example.org', unread: 4 }),
];

test('an open merge route is the current conversation, addressed by its merge id', () => {
  expect(openConversationId(rooms, merges, 'merge1')).toBe('merge1');
  expect(openConversationId(rooms, merges, '!c:example.org')).toBe('!c:example.org');
  expect(openConversationId(rooms, merges, undefined)).toBeNull();
});

test('a merge opens at its own direct route and a room at its section route', () => {
  expect(conversationPath(rooms, merges, 'merge1')).toBe('/direct/merge1');
  expect(conversationPath(rooms, merges, '!c:example.org')).toBe('/direct/!c%3Aexample.org');
});

test('marking an open merge read marks every child read', () => {
  const markRead = vi.fn<(params: RpcParams<Rpc['timeline']['markRead']>) => Promise<null>>(() =>
    Promise.resolve(null)
  );

  markConversationRead('merge1', rooms, merges, { markRead });

  expect(markRead.mock.calls.map(([params]) => params.room_id)).toEqual([
    '!a:example.org',
    '!b:example.org',
  ]);
});

test('marking an open room read marks only that room', () => {
  const markRead = vi.fn<(params: RpcParams<Rpc['timeline']['markRead']>) => Promise<null>>(() =>
    Promise.resolve(null)
  );

  markConversationRead('!c:example.org', rooms, merges, { markRead });

  expect(markRead.mock.calls.map(([params]) => params.room_id)).toEqual(['!c:example.org']);
});
