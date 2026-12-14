import { expect, test, vi } from 'vitest';

import type { NotificationModeView, RoomListItemView } from '#src/generated/protocol';
import type { CoreClient } from '#lib/core/client.svelte.js';
import { withCounts } from '#lib/rooms/summary-fixtures.js';

import {
  effectiveRoomMode,
  matchNewChildMode,
  mergeNotificationMode,
  restoreRoomModes,
  setChildNotificationMode,
  setMergeNotificationMode,
} from './merge-notifications';

function room(
  room_id: string,
  rule: NotificationModeView | null,
  defaultMode: NotificationModeView = 'all',
  state: RoomListItemView['state'] = 'joined'
): RoomListItemView {
  return withCounts({
    room_id,
    canonical_alias: null,
    name: null,
    topic: null,
    topic_html: null,
    avatar_url: null,
    is_direct: false,
    direct_targets: [],
    group_members: [],
    join_rule: 'invite',
    tags: [],
    state,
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
    notifying: 0,
    highlight: 0,
    marked_unread: false,
    latest_event: null,
    notification: { room: rule, default: defaultMode },
  });
}

function fakeCore() {
  const setRoomsNotificationMode = vi.fn(() => Promise.resolve());
  const setRoomNotificationMode = vi.fn(() => Promise.resolve());
  const core = {
    rpc: { notifications: { setRoomsNotificationMode, setRoomNotificationMode } },
  } as unknown as CoreClient;
  return { core, setRoomsNotificationMode, setRoomNotificationMode };
}

function setup(...rooms: RoomListItemView[]) {
  const byId = (roomId: string) => rooms.find((candidate) => candidate.room_id === roomId);
  const merge = { children: rooms.map((candidate) => ({ roomId: candidate.room_id, icon: null })) };
  return { byId, merge };
}

test('a room behaves under its own rule, or the account default while it has none', () => {
  expect(effectiveRoomMode(room('!a', 'mute', 'all'))).toBe('mute');
  expect(effectiveRoomMode(room('!a', null, 'mentions'))).toBe('mentions');
});

test('a merge shows the mode its joined children agree on', () => {
  const { byId, merge } = setup(room('!a', 'mute'), room('!b', null, 'mute'));

  expect(mergeNotificationMode(merge, byId)).toBe('mute');
});

test('a merge whose joined children disagree is mixed', () => {
  const { byId, merge } = setup(room('!a', 'mute'), room('!b', null, 'all'));

  expect(mergeNotificationMode(merge, byId)).toBe('mixed');
});

test('a merge with no joined child reads as all', () => {
  const { byId, merge } = setup(room('!a', 'mute', 'all', 'left'));

  expect(mergeNotificationMode(merge, byId)).toBe('all');
  expect(mergeNotificationMode({ children: [{ roomId: '!gone', icon: null }] }, byId)).toBe('all');
});

test('a merge ignores children that are not joined', () => {
  const { byId, merge } = setup(
    room('!a', 'mentions'),
    room('!b', 'mute', 'all', 'left'),
    room('!c', 'mentions')
  );

  expect(mergeNotificationMode(merge, byId)).toBe('mentions');
});

test('setting a merge mode writes once to the joined children and snapshots their own rules', async () => {
  const { core, setRoomsNotificationMode } = fakeCore();
  const { byId, merge } = setup(
    room('!a', 'mute'),
    room('!b', null),
    room('!c', 'mentions', 'all', 'left')
  );

  const snapshot = await setMergeNotificationMode(core, merge, byId, 'all');

  expect(setRoomsNotificationMode).toHaveBeenCalledTimes(1);
  expect(setRoomsNotificationMode).toHaveBeenCalledWith({ room_ids: ['!a', '!b'], mode: 'all' });
  expect(snapshot.roomIds).toEqual(['!a', '!b']);
  expect(snapshot.previous.get('!a')).toBe('mute');
  expect(snapshot.previous.get('!b')).toBeNull();
  expect(snapshot.previous.has('!c')).toBe(false);
});

test('setting a merge mode with nothing joined sends nothing and snapshots nothing', async () => {
  const { core, setRoomsNotificationMode } = fakeCore();
  const { byId, merge } = setup(room('!a', 'mute', 'all', 'left'));

  const snapshot = await setMergeNotificationMode(core, merge, byId, 'mentions');

  expect(setRoomsNotificationMode).not.toHaveBeenCalled();
  expect(snapshot.roomIds).toEqual([]);
  expect(snapshot.previous.size).toBe(0);
});

test('setting a child mode makes one call and snapshots its previous rule', async () => {
  const { core, setRoomNotificationMode, setRoomsNotificationMode } = fakeCore();

  const muted = await setChildNotificationMode(core, room('!a', 'mute'), 'mentions');
  const ruleless = await setChildNotificationMode(core, room('!b', null), 'mute');

  expect(setRoomNotificationMode).toHaveBeenCalledTimes(2);
  expect(setRoomNotificationMode).toHaveBeenNthCalledWith(1, { room_id: '!a', mode: 'mentions' });
  expect(setRoomsNotificationMode).not.toHaveBeenCalled();
  expect(muted.roomIds).toEqual(['!a']);
  expect(muted.previous.get('!a')).toBe('mute');
  expect(ruleless.previous.get('!b')).toBeNull();
});

test('restoring a snapshot makes one bulk call per distinct previous rule, null included', async () => {
  const { core, setRoomsNotificationMode } = fakeCore();
  const snapshot = {
    roomIds: ['!a', '!b', '!c', '!d'],
    previous: new Map<string, NotificationModeView | null>([
      ['!a', 'mute'],
      ['!b', null],
      ['!c', 'mute'],
      ['!d', null],
    ]),
  };

  await restoreRoomModes(core, snapshot);

  expect(setRoomsNotificationMode).toHaveBeenCalledTimes(2);
  expect(setRoomsNotificationMode).toHaveBeenCalledWith({ room_ids: ['!a', '!c'], mode: 'mute' });
  expect(setRoomsNotificationMode).toHaveBeenCalledWith({ room_ids: ['!b', '!d'], mode: null });
});

test('a newcomer adopts the mode its siblings agree on', async () => {
  const { core, setRoomNotificationMode } = fakeCore();
  const newcomer = room('!n', null, 'all');
  const { byId, merge } = setup(room('!a', 'mute'), room('!b', 'mute'), newcomer);

  const snapshot = await matchNewChildMode(core, merge, byId, newcomer);

  expect(setRoomNotificationMode).toHaveBeenCalledTimes(1);
  expect(setRoomNotificationMode).toHaveBeenCalledWith({ room_id: '!n', mode: 'mute' });
  expect(snapshot?.roomIds).toEqual(['!n']);
  expect(snapshot?.previous.get('!n')).toBeNull();
});

test('a newcomer writes nothing when its siblings disagree', async () => {
  const { core, setRoomNotificationMode } = fakeCore();
  const newcomer = room('!n', null, 'all');
  const { byId, merge } = setup(room('!a', 'mute'), room('!b', 'mentions'), newcomer);

  expect(await matchNewChildMode(core, merge, byId, newcomer)).toBeNull();
  expect(setRoomNotificationMode).not.toHaveBeenCalled();
});

test('a newcomer that already matches, or has no joined sibling, writes nothing', async () => {
  const { core, setRoomNotificationMode } = fakeCore();
  const matching = room('!n', 'mute');
  const agreed = setup(room('!a', 'mute'), matching);
  const alone = room('!m', null);
  const lonely = setup(alone, room('!x', 'mute', 'all', 'left'));

  expect(await matchNewChildMode(core, agreed.merge, agreed.byId, matching)).toBeNull();
  expect(await matchNewChildMode(core, lonely.merge, lonely.byId, alone)).toBeNull();
  expect(setRoomNotificationMode).not.toHaveBeenCalled();
});
