// @vitest-environment happy-dom

import { fireEvent, render, screen } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import { beforeEach, expect, test, vi } from 'vitest';

import type { NotificationModeView, RoomListItemView } from '#src/generated/protocol';

// A shallow goto stores its state on the page, as SvelteKit does, so a
// DialogFrame's back guard sees its own history entry and stays open.
const pageStub = vi.hoisted(() => ({
  url: { pathname: '/' },
  params: {} as Record<string, string>,
  state: {} as Record<string, unknown>,
}));

const roomsFixture = vi.hoisted(() => ({
  rooms: [] as RoomListItemView[],
  modes: {} as Record<string, NotificationModeView>,
}));

const coreStub = vi.hoisted(() => ({
  rpc: {
    timeline: {
      markRead: vi.fn(() => Promise.resolve(null)),
      markUnread: vi.fn(() => Promise.resolve(null)),
    },
    notifications: {
      settings: vi.fn(() => new Promise<never>(() => {})),
      setRoomNotificationMode: vi.fn(() => Promise.resolve(null)),
      setRoomsNotificationMode: vi.fn(() => Promise.resolve(null)),
    },
    members: { permissions: vi.fn(() => new Promise<never>(() => {})) },
    spaces: { unjoinedSpaceParents: vi.fn(() => new Promise<never>(() => {})) },
    rooms: { preview: vi.fn(() => new Promise<never>(() => {})) },
  },
}));

vi.mock('$app/state', () => ({ page: pageStub }));
vi.mock('$app/navigation', () => ({
  goto: vi.fn(() => Promise.resolve()),
}));
vi.mock('$app/paths', () => ({
  resolve: (path: string, params: Record<string, string> = {}) => {
    const resolved = (path.startsWith('/') ? path : `/${path}`).replace(
      /\[([^\]]+)\]/g,
      (_, key: string) => params[key] ?? key
    );
    return resolved.startsWith('/(app)') ? resolved.slice('/(app)'.length) : resolved;
  },
}));

vi.mock('#lib/core/context.js', () => ({ useCoreClient: () => coreStub }));
vi.mock('#lib/i18n.js', () => ({ i18n: { t: (key: string) => key } }));
const toastStub = vi.hoisted(() => ({ error: vi.fn(), undoable: vi.fn() }));
vi.mock('#lib/ui/toasts.svelte.js', () => ({ toasts: toastStub }));

// A look-alike of the real RoomList, backed by the fixture's rooms: the
// merged rows decide their read/unread state through `unreadForMerge`, so that
// one is rebuilt from the same helpers the real class uses.
vi.mock('#lib/rooms/room-list.svelte.js', async (importOriginal) => {
  const { mergeUnread } = await import('#lib/rooms/merge-unread.js');
  const { roomUnread } = await import('#lib/rooms/unread.js');
  return {
    ...(await importOriginal<object>()),
    useRoomList: () => ({
      rooms: roomsFixture.rooms,
      byId: (roomId: string | null | undefined) =>
        roomsFixture.rooms.find((room) => room.room_id === roomId),
      labelFor: (roomId: string) => {
        const room = roomsFixture.rooms.find((room) => room.room_id === roomId);
        return room ? (room.name ?? room.room_id) : roomId;
      },
      quietRoomIds: new Set<string>(),
      unreadForMerge: (merge: { children: MergeChild[] }) =>
        mergeUnread(
          merge,
          (roomId) => roomsFixture.rooms.find((room) => room.room_id === roomId),
          (room) => roomUnread(room)
        ),
      badgeUnreadForMerge: (merge: { children: MergeChild[] }) =>
        mergeUnread(
          merge,
          (roomId) => roomsFixture.rooms.find((room) => room.room_id === roomId),
          (room) => roomUnread(room)
        ),
    }),
  };
});

import { mergedRooms, type MergedRoom } from '#lib/rooms/merged-rooms.svelte.js';
import type { MergeChild } from '#lib/rooms/merged-rooms.svelte.js';
import { withCounts } from '#lib/rooms/summary-fixtures.js';

import {
  adoptQuietRooms,
  adoptShownRooms,
  setUnreadDot,
  unreadDot,
} from '#lib/rooms/quiet-rooms.svelte.js';
import RoomOptionsMenu from './RoomOptionsMenu.svelte';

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

// The menu renders into a portal, so its rows are looked up by text rather
// than by role. A submenu's items live in a second surface and, on a narrow
// viewport (happy-dom's default width), both fall back to a bottom sheet.
function anyItem(text: string): HTMLElement | undefined {
  return Array.from(
    document.querySelectorAll<HTMLElement>('[role="menu"] .menu-item, .action-menu-rows .menu-item')
  ).find((item) => item.textContent.trim().endsWith(text));
}

function must<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error('expected element is missing');
  return value;
}

function requireItem(text: string): HTMLElement {
  const item = anyItem(text);
  if (!item) throw new Error(`menu item not found: ${text}`);
  return item;
}

// The merge's own store entry, which the menu dissolves through that store.
function makeMerge(name: string, childRoomIds: string[], primaryRoomId: string): MergedRoom {
  const mergeId = mergedRooms.createMerge(name, childRoomIds, primaryRoomId);
  const merge = mergedRooms.list.find((entry) => entry.id === mergeId);
  if (!merge) throw new Error('merge fixture missing after creation');
  return merge;
}

async function openMenu(
  props: Record<string, unknown>
): Promise<ReturnType<typeof userEvent.setup>> {
  const user = userEvent.setup();
  render(RoomOptionsMenu, props);

  await user.click(await screen.findByRole('button', { name: 'room.menuLabel' }));
  await vi.waitFor(() => {
    expect(document.querySelector('[role="menu"]')).not.toBeNull();
  });

  return user;
}

beforeEach(() => {
  roomsFixture.rooms = [];
  adoptQuietRooms([]);
  adoptShownRooms([]);
  coreStub.rpc.notifications.setRoomsNotificationMode.mockClear();
  toastStub.undoable.mockClear();
  mergedRooms.replace({});
  pageStub.params = {};
  pageStub.state = {};
  vi.unstubAllGlobals();
});

test('a merged row hides the room-only entries and offers its own', async () => {
  const rooms = [room({ room_id: '!a:example.org' }), room({ room_id: '!b:example.org' })];
  roomsFixture.rooms = rooms;
  const merge = makeMerge('Team Chat', ['!a:example.org', '!b:example.org'], '!a:example.org');

  await openMenu({ merge });

  expect(anyItem('room.menuFavourite')).toBeUndefined();
  expect(anyItem('room.menuConvertToGroup')).toBeUndefined();
  expect(anyItem('room.menuInvite')).toBeUndefined();
  expect(anyItem('room.menuCopyLink')).toBeUndefined();
  expect(anyItem('room.menuSettings')).toBeUndefined();
  expect(anyItem('room.menuMergeSettings')).toBeDefined();
  expect(anyItem('mergeInfo.dissolve')).toBeDefined();
});

function notifyItems(): HTMLElement[] {
  return ['room.notifyAll', 'room.notifyMentions', 'room.notifyMute'].map((label) =>
    requireItem(label)
  );
}

function checkedLabels(): string[] {
  return notifyItems()
    .filter((item) => item.querySelector('.menu-check')?.textContent === '✓')
    .map((item) => item.textContent.replace('✓', '').trim());
}

async function openNotificationSubmenu(merge: MergedRoom) {
  const user = await openMenu({ merge });
  await user.click(requireItem('room.menuNotifications'));
  await vi.waitFor(() => {
    expect(anyItem('room.notifyAll')).toBeDefined();
    expect(anyItem('room.notifyMentions')).toBeDefined();
    expect(anyItem('room.notifyMute')).toBeDefined();
  });
  return user;
}

const MUTED: RoomListItemView['notification'] = { room: 'mute', default: 'all' };

test('a merged row offers a notification submenu with nothing checked while its children disagree', async () => {
  roomsFixture.rooms = [
    room({ room_id: '!a:example.org', notification: MUTED }),
    room({ room_id: '!b:example.org' }),
  ];
  const merge = makeMerge('Team Chat', ['!a:example.org', '!b:example.org'], '!a:example.org');

  await openNotificationSubmenu(merge);

  expect(checkedLabels()).toEqual([]);
});

test('a merged row checks the one mode its children agree on', async () => {
  roomsFixture.rooms = [
    room({ room_id: '!a:example.org', notification: MUTED }),
    room({ room_id: '!b:example.org', notification: MUTED }),
  ];
  const merge = makeMerge('Team Chat', ['!a:example.org', '!b:example.org'], '!a:example.org');

  await openNotificationSubmenu(merge);

  expect(checkedLabels()).toEqual(['room.notifyMute']);
});

test('choosing a notification mode writes it to every joined child in one call, with an undo toast', async () => {
  roomsFixture.rooms = [
    room({ room_id: '!a:example.org' }),
    room({ room_id: '!b:example.org', notification: MUTED }),
    room({ room_id: '!left:example.org', state: 'left' }),
  ];
  const merge = makeMerge(
    'Team Chat',
    ['!a:example.org', '!b:example.org', '!left:example.org'],
    '!a:example.org'
  );

  const user = await openNotificationSubmenu(merge);
  await user.click(requireItem('room.notifyMentions'));

  await vi.waitFor(() => {
    expect(coreStub.rpc.notifications.setRoomsNotificationMode).toHaveBeenCalledTimes(1);
  });
  expect(coreStub.rpc.notifications.setRoomsNotificationMode).toHaveBeenCalledWith({
    room_ids: ['!a:example.org', '!b:example.org'],
    mode: 'mentions',
  });
  await vi.waitFor(() => {
    expect(toastStub.undoable).toHaveBeenCalledWith(
      'room.mergeModeApplied',
      expect.objectContaining({ label: 'common.undo' })
    );
  });
});

test('a merged row marks itself read through each of its child rooms', async () => {
  const rooms = [
    room({ room_id: '!a:example.org', unread: 2 }),
    room({ room_id: '!b:example.org', unread: 3 }),
  ];
  roomsFixture.rooms = rooms;
  const merge = makeMerge('Team Chat', ['!a:example.org', '!b:example.org'], '!a:example.org');

  const user = await openMenu({ merge });

  const markAsRead = anyItem('common.markAsRead');
  expect(markAsRead).toBeDefined();

  await user.click(must(markAsRead));
  await vi.waitFor(
    () => {
      expect(coreStub.rpc.timeline.markRead).toHaveBeenCalledWith(
        expect.objectContaining({ room_id: '!a:example.org' })
      );
      expect(coreStub.rpc.timeline.markRead).toHaveBeenCalledWith(
        expect.objectContaining({ room_id: '!b:example.org' })
      );
    },
    { timeout: 3000 }
  );
});

test('a merged row without unread marks its newest child unread', async () => {
  const rooms = [
    room({
      room_id: '!a:example.org',
      latest_event: { timestamp: 1 } as RoomListItemView['latest_event'],
    }),
    room({
      room_id: '!b:example.org',
      latest_event: { timestamp: 9 } as RoomListItemView['latest_event'],
    }),
  ];
  roomsFixture.rooms = rooms;
  const merge = makeMerge('Team Chat', ['!a:example.org', '!b:example.org'], '!a:example.org');

  const user = await openMenu({ merge });

  await user.click(requireItem('room.menuMarkUnread'));

  await vi.waitFor(
    () => {
      expect(coreStub.rpc.timeline.markUnread).toHaveBeenCalledWith({
        room_id: '!b:example.org',
        read_marker: null,
      });
    },
    { timeout: 3000 }
  );
});

// TODO: opening a dialog through the menu needs the shallow-history harness; the dialogs
// themselves are covered by MergeCreateDialog/MergeInfoDialog tests.
test.skip('a DM row merges it with the rooms picked in the create dialog', async () => {
  const direct = room({ room_id: '!from:example.org', name: 'From Room' });
  roomsFixture.rooms = [direct, room({ room_id: '!a:example.org', name: 'Alice' })];

  const user = await openMenu({ room: direct });

  const mergeWith = anyItem('room.menuMergeWith');
  expect(mergeWith).toBeDefined();

  await fireEvent.click(must(mergeWith));

  await vi.waitFor(
    () => {
      expect(document.querySelector('.merge-create')).not.toBeNull();
    },
    { timeout: 2000 }
  );

  const pickAlice = screen.getByRole('checkbox', { name: 'Alice' });
  await user.click(pickAlice);
  await user.click(screen.getByRole('button', { name: 'room.mergeCreateApply' }));

  await vi.waitFor(
    () => {
      expect(mergedRooms.list[0]?.children.map((child) => child.roomId)).toEqual([
        '!from:example.org',
        '!a:example.org',
      ]);
    },
    { timeout: 3000 }
  );
});

// TODO: opening a dialog through the menu needs the shallow-history harness; the dialogs
// themselves are covered by MergeCreateDialog/MergeInfoDialog tests.
test.skip('a merged row dissolves itself from its own settings dialog', async () => {
  const rooms = [room({ room_id: '!a:example.org' }), room({ room_id: '!b:example.org' })];
  roomsFixture.rooms = rooms;
  const merge = makeMerge('Team Chat', ['!a:example.org', '!b:example.org'], '!a:example.org');

  const user = await openMenu({ merge });

  const settings = anyItem('room.menuMergeSettings');
  expect(settings).toBeDefined();

  await fireEvent.click(must(settings));

  await vi.waitFor(
    () => {
      expect(document.querySelector('.merge-info')).not.toBeNull();
    },
    { timeout: 2000 }
  );

  const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
  if (!dialog) throw new Error('the merge settings did not open');
  const dissolve = Array.from(dialog.querySelectorAll<HTMLButtonElement>('button')).find(
    (button) => button.textContent.trim() === 'mergeInfo.dissolve'
  );
  expect(dissolve).toBeDefined();

  await user.click(must(dissolve));

  await vi.waitFor(
    () => {
      expect(document.querySelector('.dissolve')).not.toBeNull();
    },
    { timeout: 2000 }
  );

  const confirm = Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find(
    (button) => button.textContent.trim() === 'mergeInfo.dissolveConfirm'
  );
  expect(confirm).toBeDefined();

  await user.click(must(confirm));

  await vi.waitFor(
    () => {
      expect(mergedRooms.merges[merge.id]).toBeUndefined();
    },
    { timeout: 3000 }
  );
});

async function openDotSubmenu(merge: MergedRoom) {
  const user = await openMenu({ merge });
  await user.click(requireItem('room.menuUnreadDot'));
  await vi.waitFor(() => {
    expect(anyItem('room.unreadDotDefault')).toBeDefined();
    expect(anyItem('room.unreadDotShow')).toBeDefined();
    expect(anyItem('room.unreadDotHide')).toBeDefined();
  });
  return user;
}

function dotLabels(): HTMLElement[] {
  return ['room.unreadDotDefault', 'room.unreadDotShow', 'room.unreadDotHide'].map((label) =>
    requireItem(label)
  );
}

function checkedDotLabels(): string[] {
  return dotLabels()
    .filter((item) => item.querySelector('.menu-check')?.textContent === '✓')
    .map((item) => item.textContent.replace('✓', '').trim());
}

test('a merged row’s dot submenu checks nothing while its children disagree', async () => {
  roomsFixture.rooms = [room({ room_id: '!a:example.org' }), room({ room_id: '!b:example.org' })];
  const merge = makeMerge('Team Chat', ['!a:example.org', '!b:example.org'], '!a:example.org');
  setUnreadDot('!a:example.org', 'hide');

  await openDotSubmenu(merge);

  expect(checkedDotLabels()).toEqual([]);
});

test('a merged row’s dot submenu checks the dot state its children agree on', async () => {
  roomsFixture.rooms = [room({ room_id: '!a:example.org' }), room({ room_id: '!b:example.org' })];
  const merge = makeMerge('Team Chat', ['!a:example.org', '!b:example.org'], '!a:example.org');
  setUnreadDot('!a:example.org', 'hide');
  setUnreadDot('!b:example.org', 'hide');

  await openDotSubmenu(merge);

  expect(checkedDotLabels()).toEqual(['room.unreadDotHide']);
});

test('choosing Hide in the merged dot submenu writes it to every child', async () => {
  roomsFixture.rooms = [
    room({ room_id: '!a:example.org' }),
    room({ room_id: '!b:example.org' }),
    room({ room_id: '!left:example.org', state: 'left' }),
  ];
  const merge = makeMerge(
    'Team Chat',
    ['!a:example.org', '!b:example.org', '!left:example.org'],
    '!a:example.org'
  );

  const user = await openDotSubmenu(merge);
  await user.click(requireItem('room.unreadDotHide'));

  expect(unreadDot('!a:example.org')).toBe('hide');
  expect(unreadDot('!b:example.org')).toBe('hide');
  expect(unreadDot('!left:example.org')).toBe('hide');
});
