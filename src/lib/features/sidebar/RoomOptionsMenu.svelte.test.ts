// @vitest-environment happy-dom

import { mount, tick, unmount } from 'svelte';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import type { NotificationModeView, RoomSummary } from '#src/generated/protocol';
import type { MergeUnreadSource } from '#lib/rooms/merge-unread.js';
import type { MergedRoom } from '#lib/rooms/merged-rooms.svelte.js';
import type { UnreadCount } from '#lib/rooms/spaces.js';

const roomsFixture = vi.hoisted(() => {
  const fixture = {
    rooms: [] as RoomSummary[],
    modes: {} as Record<string, NotificationModeView>,
    unreadForMerge: (_merge: MergeUnreadSource): UnreadCount => ({ unread: 0, highlight: 0 }),
    byId: (roomId: string | null | undefined): RoomSummary | undefined =>
      fixture.rooms.find((room) => room.room_id === roomId),
    labelFor: (roomId: string): string => {
      const room = fixture.byId(roomId);
      return room ? (room.name ?? room.canonical_alias ?? room.room_id) : roomId;
    },
  };
  return fixture;
});

const coreStub = vi.hoisted(() => {
  const stub = {
    roomPermissions: vi.fn(() => new Promise<never>(() => {})),
    notificationSettings: vi.fn(() => new Promise<never>(() => {})),
    setRoomTag: vi.fn(() => Promise.resolve()),
    setDirect: vi.fn(() => Promise.resolve()),
    addToSpace: vi.fn(() => Promise.resolve()),
    markRead: vi.fn(() => Promise.resolve()),
    markUnread: vi.fn(() => Promise.resolve()),
  };

  return Object.assign(stub, { commands: stub });
});

// A shallow goto stores its state on the page, as SvelteKit does, so a
// DialogFrame's back guard sees its own history entry and stays open.
const pageStub = vi.hoisted(() => ({
  url: { pathname: '/' },
  params: {} as Record<string, string>,
  state: {} as Record<string, unknown>,
}));
vi.mock('$app/state', () => ({ page: pageStub }));
vi.mock('$app/navigation', () => ({
  goto: vi.fn((_url: string, options?: { state?: Record<string, unknown> }) => {
    if (options?.state) pageStub.state = options.state;
    return Promise.resolve();
  }),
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
vi.mock('#lib/i18n.js', () => ({
  i18n: {
    subscribe(
      run: (value: { t: (key: string, options?: Record<string, unknown>) => string }) => void
    ) {
      run({
        t: (key, options) =>
          options && 'name' in options ? `${key}:${String(options.name)}` : key,
      });
      return () => {};
    },
  },
}));
vi.mock('#lib/rooms/room-list.svelte.js', async (importOriginal) => {
  const { mergeUnread } = await import('#lib/rooms/merge-unread.js');
  const { roomUnread } = await import('#lib/rooms/unread.js');
  roomsFixture.unreadForMerge = (merge) =>
    mergeUnread(merge, roomsFixture.byId, (room) =>
      roomUnread(room, roomsFixture.modes[room.room_id] ?? null)
    );
  return { ...(await importOriginal<object>()), useRoomList: () => roomsFixture };
});
vi.mock('#lib/ui/toasts.svelte.js', () => ({ toasts: { error: vi.fn() } }));

import { goto } from '$app/navigation';
import { mergedRooms } from '#lib/rooms/merged-rooms.svelte.js';

import RoomOptionsMenu from './RoomOptionsMenu.svelte';

function makeRoom(overrides: Partial<RoomSummary>): RoomSummary {
  return {
    room_id: '!room:example.org',
    canonical_alias: null,
    name: null,
    topic: null,
    avatar_url: null,
    is_direct: false,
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

async function openMenu(room: RoomSummary) {
  const instance = mount(RoomOptionsMenu, {
    target: document.body,
    props: { room, onSettings: vi.fn(), onLeave: vi.fn() },
  });
  await tick();

  document.querySelector<HTMLButtonElement>('.room-options-trigger')?.click();
  await tick();

  return instance;
}

async function openMergeMenu(merge: MergedRoom) {
  const instance = mount(RoomOptionsMenu, {
    target: document.body,
    props: { merge },
  });
  await tick();

  document.querySelector<HTMLButtonElement>('.room-options-trigger')?.click();
  await tick();

  return instance;
}

function menuItem(text: string): HTMLElement | undefined {
  return Array.from(document.querySelectorAll<HTMLElement>('.menu-surface .menu-item')).find(
    (item) => item.textContent.includes(text)
  );
}

function mergeMenuItem(): HTMLElement | undefined {
  return menuItem('room.menuMergeWith');
}

// createMerge always leaves the new merge's notifications at 'all', so
// every merge fixture starts there unless a test changes it.
function makeMerge(name: string, childRoomIds: string[], primaryRoomId: string): MergedRoom {
  const mergeId = mergedRooms.createMerge(name, childRoomIds, primaryRoomId);
  const merge = mergedRooms.list.find((entry) => entry.id === mergeId);
  if (!merge) throw new Error('merge fixture missing after creation');
  return merge;
}

beforeEach(() => {
  roomsFixture.rooms = [];
  roomsFixture.modes = {};
  mergedRooms.replace({});
  vi.mocked(goto).mockClear();
  coreStub.markRead.mockClear();
  coreStub.markUnread.mockClear();
  pageStub.params = {};
  pageStub.state = {};
});

afterEach(() => {
  document.body.replaceChildren();
});

test('a DM row with another joined DM available offers "Merge with…"', async () => {
  const room = makeRoom({ room_id: '!from:example.org', name: 'From Room', is_direct: true });
  roomsFixture.rooms = [
    room,
    makeRoom({ room_id: '!a:example.org', name: 'Alice', is_direct: true }),
  ];
  const instance = await openMenu(room);

  expect(mergeMenuItem()).toBeDefined();
  await unmount(instance);
});

test('a group room never offers "Merge with…", regardless of DM availability', async () => {
  const room = makeRoom({ room_id: '!group:example.org', name: 'Group', is_direct: false });
  roomsFixture.rooms = [
    room,
    makeRoom({ room_id: '!a:example.org', name: 'Alice', is_direct: true }),
  ];
  const instance = await openMenu(room);

  expect(mergeMenuItem()).toBeUndefined();
  await unmount(instance);
});

test('a DM row with no other joined DM does not offer "Merge with…"', async () => {
  const room = makeRoom({ room_id: '!from:example.org', name: 'From Room', is_direct: true });
  roomsFixture.rooms = [room];
  const instance = await openMenu(room);

  expect(mergeMenuItem()).toBeUndefined();
  await unmount(instance);
});

test('an invited (not yet joined) DM does not count as a merge candidate', async () => {
  const room = makeRoom({ room_id: '!from:example.org', name: 'From Room', is_direct: true });
  roomsFixture.rooms = [
    room,
    makeRoom({
      room_id: '!pending:example.org',
      name: 'Pending',
      is_direct: true,
      state: 'invited',
    }),
  ];
  const instance = await openMenu(room);

  expect(mergeMenuItem()).toBeUndefined();
  await unmount(instance);
});

test('selecting "Merge with…", picking a room and confirming creates the merge with this room as primary', async () => {
  const room = makeRoom({ room_id: '!from:example.org', name: 'From Room', is_direct: true });
  roomsFixture.rooms = [
    room,
    makeRoom({ room_id: '!a:example.org', name: 'Alice', is_direct: true }),
  ];
  const instance = await openMenu(room);

  mergeMenuItem()?.click();
  await tick();

  const rows = Array.from(document.querySelectorAll<HTMLButtonElement>('.targets button'));
  rows.find((row) => row.textContent.includes('Alice'))?.click();
  await tick();

  const apply = Array.from(document.querySelectorAll<HTMLButtonElement>('.actions button')).find(
    (button) => button.textContent.includes('room.mergeCreateApply')
  );
  apply?.click();
  await tick();

  const merges = Object.values(mergedRooms.merges);
  expect(merges).toHaveLength(1);
  expect(merges[0]).toMatchObject({
    name: 'From Room',
    primary: '!from:example.org',
  });
  expect(merges[0].children.map((child) => child.roomId).sort()).toEqual(
    ['!a:example.org', '!from:example.org'].sort()
  );

  // Navigates to the freshly created merge; see RoomOptionsMenu.svelte's
  // createMerge() doc comment for the navigation's purpose.
  const [mergeId] = Object.keys(mergedRooms.merges);
  expect(goto).toHaveBeenCalledWith(`/direct/${encodeURIComponent(mergeId)}`);

  await unmount(instance);
});

test('a room without a display name falls back to its own id for the merge name', async () => {
  const room = makeRoom({ room_id: '!from:example.org', name: null, is_direct: true });
  roomsFixture.rooms = [
    room,
    makeRoom({ room_id: '!a:example.org', name: 'Alice', is_direct: true }),
  ];
  const instance = await openMenu(room);

  mergeMenuItem()?.click();
  await tick();
  document.querySelectorAll<HTMLButtonElement>('.targets button')[0]?.click();
  await tick();
  Array.from(document.querySelectorAll<HTMLButtonElement>('.actions button'))
    .find((button) => button.textContent.includes('room.mergeCreateApply'))
    ?.click();
  await tick();

  const merges = Object.values(mergedRooms.merges);
  expect(merges[0].name).toBe('!from:example.org');

  await unmount(instance);
});

test('a merge row hides every room-only item and offers Merge Settings, Notifications, and Leave', async () => {
  roomsFixture.rooms = [
    makeRoom({ room_id: '!a:example.org', name: 'Alice', is_direct: true }),
    makeRoom({ room_id: '!b:example.org', name: 'Bob', is_direct: true }),
  ];
  const merge = makeMerge('Team Chat', ['!a:example.org', '!b:example.org'], '!a:example.org');
  const instance = await openMergeMenu(merge);

  expect(menuItem('room.menuFavourite')).toBeUndefined();
  expect(menuItem('room.menuLowPriority')).toBeUndefined();
  expect(menuItem('room.menuConvertToGroup')).toBeUndefined();
  expect(menuItem('room.menuMergeWith')).toBeUndefined();
  expect(menuItem('room.menuInvite')).toBeUndefined();
  expect(menuItem('room.menuCopyLink')).toBeUndefined();
  expect(menuItem('room.menuSettings')).toBeUndefined();
  expect(menuItem('room.menuAddToSpace')).toBeUndefined();

  expect(menuItem('room.menuMarkUnread')).toBeDefined();
  expect(menuItem('room.menuMergeSettings')).toBeDefined();
  expect(menuItem('room.menuNotifications')).toBeDefined();
  expect(menuItem('room.menuLeave')).toBeDefined();

  await unmount(instance);
});

test('mark read on a merge is enabled once a child is unread, and skips the children already read', async () => {
  roomsFixture.rooms = [
    makeRoom({
      room_id: '!a:example.org',
      name: 'Alice',
      is_direct: true,
      unread: 0,
      latest_event: { event_id: '$a1' } as never,
    }),
    makeRoom({
      room_id: '!b:example.org',
      name: 'Bob',
      is_direct: true,
      unread: 3,
      latest_event: { event_id: '$b1' } as never,
    }),
  ];
  const merge = makeMerge('Team Chat', ['!a:example.org', '!b:example.org'], '!a:example.org');
  const instance = await openMergeMenu(merge);

  const markRead = menuItem('room.menuMarkRead');
  expect(markRead?.getAttribute('data-disabled')).toBeNull();

  markRead?.click();
  await tick();

  expect(coreStub.markRead).toHaveBeenCalledWith('!b:example.org', null, false);
  expect(coreStub.markRead).not.toHaveBeenCalledWith(
    '!a:example.org',
    expect.anything(),
    expect.anything()
  );

  await unmount(instance);
});

test('a merge with no unread child shows Mark unread instead of Mark read', async () => {
  roomsFixture.rooms = [
    makeRoom({ room_id: '!a:example.org', name: 'Alice', is_direct: true }),
    makeRoom({ room_id: '!b:example.org', name: 'Bob', is_direct: true }),
  ];
  const merge = makeMerge('Team Chat', ['!a:example.org', '!b:example.org'], '!a:example.org');
  const instance = await openMergeMenu(merge);

  expect(menuItem('room.menuMarkRead')).toBeUndefined();
  expect(menuItem('room.menuMarkUnread')).toBeDefined();

  await unmount(instance);
});

test('a merge whose only unread child is muted by its own mode offers Mark unread, not Mark read', async () => {
  roomsFixture.rooms = [
    makeRoom({ room_id: '!a:example.org', name: 'Alice', is_direct: true }),
    makeRoom({ room_id: '!b:example.org', name: 'Bob', is_direct: true, unread: 3 }),
  ];
  roomsFixture.modes = { '!b:example.org': 'mute' };
  const merge = makeMerge('Team Chat', ['!a:example.org', '!b:example.org'], '!a:example.org');
  const instance = await openMergeMenu(merge);

  expect(menuItem('room.menuMarkRead')).toBeUndefined();
  expect(menuItem('room.menuMarkUnread')).toBeDefined();

  await unmount(instance);
});

test('a muted merge offers Mark unread even while a child has unread messages', async () => {
  roomsFixture.rooms = [
    makeRoom({ room_id: '!a:example.org', name: 'Alice', is_direct: true, unread: 2 }),
    makeRoom({ room_id: '!b:example.org', name: 'Bob', is_direct: true }),
  ];
  const merge = makeMerge('Team Chat', ['!a:example.org', '!b:example.org'], '!a:example.org');
  mergedRooms.setNotifications(merge.id, 'mute');
  const muted = mergedRooms.list.find((entry) => entry.id === merge.id);
  if (!muted) throw new Error('merge fixture missing after muting');
  const instance = await openMergeMenu(muted);

  expect(menuItem('room.menuMarkRead')).toBeUndefined();
  expect(menuItem('room.menuMarkUnread')).toBeDefined();

  await unmount(instance);
});

test("opening Merge Settings shows that merge's own info dialog", async () => {
  roomsFixture.rooms = [
    makeRoom({ room_id: '!a:example.org', name: 'Alice', is_direct: true }),
    makeRoom({ room_id: '!b:example.org', name: 'Bob', is_direct: true }),
  ];
  const merge = makeMerge('Team Chat', ['!a:example.org', '!b:example.org'], '!a:example.org');
  const instance = await openMergeMenu(merge);

  menuItem('room.menuMergeSettings')?.click();
  await tick();

  expect(document.querySelector('#merge-info-name')).not.toBeNull();

  await unmount(instance);
});

test('the merge notifications submenu shows all/mentions/mute and updates the store on selection', async () => {
  roomsFixture.rooms = [
    makeRoom({ room_id: '!a:example.org', name: 'Alice', is_direct: true }),
    makeRoom({ room_id: '!b:example.org', name: 'Bob', is_direct: true }),
  ];
  const merge = makeMerge('Team Chat', ['!a:example.org', '!b:example.org'], '!a:example.org');
  const instance = await openMergeMenu(merge);

  menuItem('room.menuNotifications')?.click();
  await tick();

  expect(menuItem('room.notifyAll')).toBeDefined();
  expect(menuItem('room.notifyMentions')).toBeDefined();
  expect(menuItem('room.notifyMute')).toBeDefined();

  menuItem('room.notifyMute')?.click();
  await tick();

  expect(mergedRooms.merges[merge.id]?.notifications).toBe('mute');

  await unmount(instance);
});

function dialogButton(text: string): HTMLButtonElement | undefined {
  return Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find(
    (button) => button.textContent.trim() === text
  );
}

function twoChildMerge(): MergedRoom {
  roomsFixture.rooms = [
    makeRoom({ room_id: '!a:example.org', name: 'Alice', is_direct: true }),
    makeRoom({ room_id: '!b:example.org', name: 'Bob', is_direct: true }),
  ];
  return makeMerge('Team Chat', ['!a:example.org', '!b:example.org'], '!b:example.org');
}

test('Leave on a merge asks for confirmation and cancelling keeps the merge', async () => {
  const merge = twoChildMerge();
  const instance = await openMergeMenu(merge);

  menuItem('room.menuLeave')?.click();
  await tick();

  expect(mergedRooms.merges[merge.id]).toBeDefined();
  expect(document.body.textContent).toContain('mergeInfo.dissolveConfirmBody');

  dialogButton('mergeInfo.dissolveCancel')?.click();
  await tick();

  expect(mergedRooms.merges[merge.id]).toBeDefined();
  expect(goto).not.toHaveBeenCalledWith(expect.stringMatching(/^\/direct\//));

  await unmount(instance);
});

test('confirming Leave on the merge being viewed dissolves it and opens its primary child', async () => {
  const merge = twoChildMerge();
  pageStub.params = { roomId: merge.id };
  const instance = await openMergeMenu(merge);

  menuItem('room.menuLeave')?.click();
  await tick();
  dialogButton('mergeInfo.dissolveConfirm')?.click();

  await vi.waitFor(() => {
    expect(goto).toHaveBeenCalledWith(`/direct/${encodeURIComponent('!b:example.org')}`);
  });
  expect(mergedRooms.merges[merge.id]).toBeUndefined();

  await unmount(instance);
});

test('confirming Leave on a merge that is not being viewed dissolves it without navigating', async () => {
  const merge = twoChildMerge();
  pageStub.params = { roomId: '!elsewhere:example.org' };
  const instance = await openMergeMenu(merge);

  menuItem('room.menuLeave')?.click();
  await tick();
  dialogButton('mergeInfo.dissolveConfirm')?.click();
  await tick();

  expect(mergedRooms.merges[merge.id]).toBeUndefined();
  expect(goto).not.toHaveBeenCalledWith(expect.stringMatching(/^\/direct\//));

  await unmount(instance);
});

test('a merge with nothing unread offers Mark unread on its most recently active child', async () => {
  roomsFixture.rooms = [
    makeRoom({
      room_id: '!a:example.org',
      is_direct: true,
      latest_event: { event_id: '$a1', timestamp: 100 } as never,
    }),
    makeRoom({
      room_id: '!b:example.org',
      is_direct: true,
      latest_event: { event_id: '$b1', timestamp: 300 } as never,
    }),
    makeRoom({
      room_id: '!c:example.org',
      is_direct: true,
      latest_event: { event_id: '$c1', timestamp: 200 } as never,
    }),
  ];
  const merge = makeMerge(
    'Team Chat',
    ['!a:example.org', '!b:example.org', '!c:example.org'],
    '!a:example.org'
  );
  const instance = await openMergeMenu(merge);

  expect(menuItem('room.menuMarkRead')).toBeUndefined();
  menuItem('room.menuMarkUnread')?.click();
  await tick();

  expect(coreStub.markUnread).toHaveBeenCalledTimes(1);
  expect(coreStub.markUnread).toHaveBeenCalledWith('!b:example.org', null);

  await unmount(instance);
});

test('mark read on a merge marks every unread child', async () => {
  roomsFixture.rooms = ['!a:example.org', '!b:example.org', '!c:example.org'].map((roomId) =>
    makeRoom({
      room_id: roomId,
      is_direct: true,
      unread: 1,
      latest_event: { event_id: `$${roomId}` } as never,
    })
  );
  const merge = makeMerge(
    'Team Chat',
    ['!a:example.org', '!b:example.org', '!c:example.org'],
    '!a:example.org'
  );
  const instance = await openMergeMenu(merge);

  menuItem('room.menuMarkRead')?.click();
  await tick();

  const marked = (coreStub.markRead.mock.calls as unknown as [string][]).map(([roomId]) => roomId);
  expect(marked.sort()).toEqual(['!a:example.org', '!b:example.org', '!c:example.org']);

  await unmount(instance);
});
