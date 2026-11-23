// @vitest-environment happy-dom

import { cleanup, render, screen, within } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import { tick } from 'svelte';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import type {
  NotificationSettingsView,
  RoomListItemView,
  RoomPermissionsView,
  RoomSectionView,
} from '#src/generated/protocol';

import { mergeUnread, type MergeUnreadSource } from '#lib/rooms/merge-unread.js';
import { roomNotifications, roomUnread } from '#lib/rooms/unread.js';
import { setPreference } from '#lib/settings/preferences.svelte.js';

// The sidebar renders one row per merged conversation instead of the rows of
// the rooms it hides, so the fixture below stands in for the room-list
// context: `section` hands back the rooms in the core's recency order,
// `unreadForMerge`/`badgeUnreadFor` feed the merged row's summed badge,
// `unreadFor`/`notificationsFor` the per-room counters behind them.
const roomsFixture = vi.hoisted(() => {
  const fixture = {
    rooms: [] as RoomListItemView[],
    typingUsers: new Map<string, readonly string[]>(),
    byId: (roomId: string | null) => fixture.rooms.find((room) => room.room_id === roomId),
    section: (key: string): RoomSectionView => {
      const joined = fixture.rooms.filter((room) => room.state === 'joined');
      const space = fixture.byId(key);
      const listed =
        key === 'direct'
          ? joined.filter((room) => room.is_direct)
          : joined.filter((room) =>
              space ? space.space_children.some((edge) => edge.room_id === room.room_id) : true
            );
      const rooms = listed
        .toSorted(
          (left, right) =>
            (right.latest_event?.timestamp ?? 0) - (left.latest_event?.timestamp ?? 0)
        )
        .map((room) => room.room_id);
      return {
        key,
        favourites: [],
        rooms,
        subspaces: [],
        calendars: [],
        invites: [],
        unread: { unread: 0, notifying: 0, highlight: 0, marked: false },
        unread_rooms: [],
        descendants: [],
      };
    },
    notificationOverride: () => null,
    unreadFor: (room: RoomListItemView) => roomUnread(room),
    badgeUnreadFor: (room: RoomListItemView) => roomUnread(room),
    quietRoomIds: new Set<string>(),
    unreadForMerge: (merge: MergeUnreadSource) =>
      mergeUnread(merge, fixture.byId, fixture.unreadFor),
    badgeUnreadForMerge: (merge: MergeUnreadSource) =>
      mergeUnread(merge, fixture.byId, fixture.badgeUnreadFor),
    notificationsFor: (room: RoomListItemView) => roomNotifications(room),
  };
  return fixture;
});

vi.mock('$app/state', () => import('#lib/test-support/app-state.js'));
vi.mock('$app/navigation', () => import('#lib/test-support/app-navigation.js'));

import { visit } from '#lib/test-support/app-state.js';
vi.mock('#lib/core/context.js');

import { core } from '#lib/core/__mocks__/context.js';
import { withCounts } from '#lib/rooms/summary-fixtures.js';
const notificationSettings =
  vi.fn<(params: { room_id: string }) => Promise<NotificationSettingsView>>();
Object.assign(core.rpc.notifications, { settings: notificationSettings });

vi.mock('$app/paths', () => ({
  resolve: (path: string, params: Record<string, string> = {}) => {
    const resolved = (path.startsWith('/') ? path : `/${path}`).replace(
      /\[([^\]]+)\]/g,
      (_, key: string) => params[key] ?? key
    );
    return resolved.startsWith('/(app)') ? resolved.slice('/(app)'.length) : resolved;
  },
}));
vi.mock('#lib/i18n.js', () => import('#lib/test-support/i18n.js'));
vi.mock('#lib/rooms/room-list.svelte.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useRoomList: () => roomsFixture,
}));
const presenceFixture = vi.hoisted(() => ({
  entry: null as { statusMessage: string | null } | null,
}));

vi.mock('#lib/rooms/presence.svelte.js', () => ({
  usePresenceStore: () => ({ get: () => presenceFixture.entry, peek: () => presenceFixture.entry }),
}));

import { mergedRooms } from '#lib/rooms/merged-rooms.svelte.js';
import RoomNavHarness from './RoomNavHarness.test.svelte';

const realObserver = globalThis.IntersectionObserver;

function makeRoom(overrides: Partial<RoomListItemView>): RoomListItemView {
  return withCounts({
    room_id: '!room:example.org',
    canonical_alias: null,
    name: null,
    topic: null,
    topic_html: null,
    avatar_url: null,
    is_direct: false,
    direct_targets: [],
    join_rule: 'invite',
    tags: [],
    state: 'joined',
    encrypted: null,
    is_tombstoned: false,
    call_participants: [],
    screen_sharers: [],
    room_kind: 'text',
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

function latestAt(timestamp: number): RoomListItemView['latest_event'] {
  return { sender: null, body: 'hi', timestamp, sending: false, event_id: null };
}

function roomNames(): string[] {
  return Array.from(document.querySelectorAll('.room-row .room-name')).map(
    (node) => node.textContent
  );
}

function rowNamed(name: string): HTMLElement | undefined {
  return Array.from(document.querySelectorAll<HTMLElement>('.room-row')).find((node) =>
    node.textContent.includes(name)
  );
}

async function mountNav(props: Record<string, unknown> = {}) {
  const instance = render(RoomNavHarness, { props });
  await tick();
  return instance;
}

const user = userEvent.setup();

async function openMenu(name: string): Promise<void> {
  const row = Array.from(document.querySelectorAll('.room-row')).find((node) =>
    node.textContent.includes(name)
  );
  if (!row) throw new Error(`no row named ${name}`);
  await user.pointer({ keys: '[MouseRight]', target: row });
}

beforeEach(() => {
  visit('/direct');
  roomsFixture.rooms = [];
  presenceFixture.entry = null;
  mergedRooms.replace({});
  core.userProfile.mockReset();
  core.userProfile.mockRejectedValue(new Error('no profile'));
  core.rpc.members.permissions.mockReset();
  core.rpc.members.permissions.mockResolvedValue({
    can_invite: false,
    can_manage_children: false,
  } as RoomPermissionsView);
  core.rpc.timeline.markRead.mockReset();
  core.rpc.timeline.markRead.mockResolvedValue(null);
  notificationSettings.mockReset();
  notificationSettings.mockResolvedValue({ room: null, default: 'all' });
});

afterEach(() => {
  cleanup();
  mergedRooms.replace({});
  setPreference('roomSort', 'recent');
  setPreference('directSort', 'recent');
  setPreference('showRoomIcon', 'always');
  setPreference('showDmTopics', true);
  globalThis.IntersectionObserver = realObserver;
});

test('a merged conversation takes one row, standing in for its hidden child DMs', async () => {
  roomsFixture.rooms = [
    makeRoom({ room_id: '!a:example.org', name: 'WhatsApp Bob', is_direct: true }),
    makeRoom({ room_id: '!b:example.org', name: 'Signal Bob', is_direct: true }),
    makeRoom({ room_id: '!c:example.org', name: 'Unrelated', is_direct: true }),
  ];
  mergedRooms.createMerge('Bob', ['!a:example.org', '!b:example.org'], '!a:example.org');

  const instance = await mountNav();
  expect(roomNames().toSorted()).toEqual(['Bob', 'Unrelated']);
  instance.unmount();
});

test('a merge hides its children only from the direct list; the space view still lists them', async () => {
  const edge = (roomId: string) => ({
    room_id: roomId,
    via: [],
    order: null,
    origin_server_ts: 1,
    suggested: false,
  });
  const children = [
    makeRoom({ room_id: '!a:example.org', name: 'A', is_direct: true }),
    makeRoom({ room_id: '!b:example.org', name: 'B', is_direct: true }),
  ];
  const space = makeRoom({
    room_id: '!space:example.org',
    name: 'Space',
    room_kind: 'space',
    space_children: children.map((room) => edge(room.room_id)),
  });
  mergedRooms.createMerge('Merged', ['!a:example.org', '!b:example.org'], '!a:example.org');

  roomsFixture.rooms = [...children, space];
  const direct = await mountNav();
  expect(roomNames()).toEqual(['Merged']);
  direct.unmount();

  visit('/space/!space%3Aexample.org', { spaceId: '!space:example.org' });
  roomsFixture.rooms = [...children, space];
  await mountNav();
  expect(roomNames()).toEqual(['A', 'B']);
});

test('a merge row sorts itself by its newest child, beside the real DMs', async () => {
  roomsFixture.rooms = [
    makeRoom({
      room_id: '!old:example.org',
      name: 'Old DM',
      is_direct: true,
      latest_event: latestAt(5),
    }),
    makeRoom({ room_id: '!a:example.org', name: 'A', is_direct: true, latest_event: latestAt(10) }),
    makeRoom({ room_id: '!b:example.org', name: 'B', is_direct: true, latest_event: latestAt(50) }),
    makeRoom({
      room_id: '!new:example.org',
      name: 'New DM',
      is_direct: true,
      latest_event: latestAt(100),
    }),
  ];
  mergedRooms.createMerge('Merged', ['!a:example.org', '!b:example.org'], '!a:example.org');

  const instance = await mountNav();
  expect(roomNames()).toEqual(['New DM', 'Merged', 'Old DM']);
  instance.unmount();
});

test('a merge row badges the summed unread of its children', async () => {
  roomsFixture.rooms = [
    makeRoom({ room_id: '!a:example.org', name: 'A', is_direct: true, unread: 3 }),
    makeRoom({ room_id: '!b:example.org', name: 'B', is_direct: true, unread: 4 }),
  ];
  mergedRooms.createMerge('Merged', ['!a:example.org', '!b:example.org'], '!a:example.org');

  const instance = await mountNav();
  expect(rowNamed('Merged')?.querySelector('.unread-badge-count')?.textContent).toBe('7');
  instance.unmount();
});

test('a merge row whose children are all muted shows the mute chip and no badge', async () => {
  roomsFixture.rooms = [
    makeRoom({
      room_id: '!a:example.org',
      name: 'A',
      is_direct: true,
      unread: 3,
      notification: { room: 'mute', default: 'all' },
    }),
    makeRoom({
      room_id: '!b:example.org',
      name: 'B',
      is_direct: true,
      unread: 4,
      notification: { room: 'mute', default: 'all' },
    }),
  ];
  mergedRooms.createMerge('Merged', ['!a:example.org', '!b:example.org'], '!a:example.org');

  const instance = await mountNav();
  const row = rowNamed('Merged');
  expect(row?.querySelector('.unread-badge-count')).toBeNull();
  expect(row?.querySelector('.room-mode')?.getAttribute('aria-label')).toBe('room.notifyMute');
  instance.unmount();
});

test('a merge row whose children disagree on their mode shows no mode chip', async () => {
  roomsFixture.rooms = [
    makeRoom({
      room_id: '!a:example.org',
      name: 'A',
      is_direct: true,
      notification: { room: 'mute', default: 'all' },
    }),
    makeRoom({ room_id: '!b:example.org', name: 'B', is_direct: true }),
  ];
  mergedRooms.createMerge('Merged', ['!a:example.org', '!b:example.org'], '!a:example.org');

  const instance = await mountNav();
  expect(rowNamed('Merged')?.querySelector('.room-mode')).toBeNull();
  instance.unmount();
});

test("a muted child drops out of its merge row's badge, the same as its own row", async () => {
  roomsFixture.rooms = [
    makeRoom({
      room_id: '!a:example.org',
      name: 'A',
      is_direct: true,
      unread: 3,
      notification: { room: 'mute', default: 'all' },
    }),
    makeRoom({ room_id: '!b:example.org', name: 'B', is_direct: true, unread: 4 }),
  ];
  mergedRooms.createMerge('Merged', ['!a:example.org', '!b:example.org'], '!a:example.org');

  const instance = await mountNav();
  expect(rowNamed('Merged')?.querySelector('.unread-badge-count')?.textContent).toBe('4');
  instance.unmount();
});

test("a merge row takes the merge's own avatar, falling back to its initials", async () => {
  roomsFixture.rooms = [
    makeRoom({ room_id: '!a:example.org', name: 'A', is_direct: true }),
    makeRoom({ room_id: '!b:example.org', name: 'B', is_direct: true }),
  ];
  mergedRooms.createMerge('Zed Bridge', ['!a:example.org', '!b:example.org'], '!a:example.org');

  const instance = await mountNav();
  expect(rowNamed('Zed Bridge')?.querySelector('.avatar-root')?.textContent.trim()).toBe('Z');
  instance.unmount();
});

test("a merge row picks up its primary child's avatar instead of the initials", async () => {
  roomsFixture.rooms = [
    makeRoom({
      room_id: '!a:example.org',
      name: 'A',
      is_direct: true,
      avatar_url: 'mxc://example.org/primary',
    }),
    makeRoom({ room_id: '!b:example.org', name: 'B', is_direct: true }),
  ];
  mergedRooms.createMerge('Merged', ['!a:example.org', '!b:example.org'], '!a:example.org');

  const instance = await mountNav();
  const row = rowNamed('Merged');
  // Checked through the synchronous `glyph` class, driven straight off
  // `merge.avatarUrl`: `MediaImage`'s async mxc:// load never settles here.
  expect(row?.querySelector('.room-avatar-icon')?.classList.contains('glyph')).toBe(false);
  instance.unmount();
});

test('a merge row links to the merge, not to one of its hidden children', async () => {
  roomsFixture.rooms = [
    makeRoom({ room_id: '!a:example.org', name: 'A', is_direct: true }),
    makeRoom({ room_id: '!b:example.org', name: 'B', is_direct: true }),
  ];
  const mergeId = mergedRooms.createMerge(
    'Merged',
    ['!a:example.org', '!b:example.org'],
    '!a:example.org'
  );

  const instance = await mountNav();
  const href = rowNamed('Merged')?.getAttribute('href') ?? '';
  expect(href).toBe(`/direct/${encodeURIComponent(mergeId)}`);
  expect(href).not.toContain('!a%3Aexample.org');
  expect(href).not.toContain('!b%3Aexample.org');
  instance.unmount();
});

test('marking the direct section read marks every hidden child of a merge read', async () => {
  roomsFixture.rooms = [
    makeRoom({
      room_id: '!a:example.org',
      name: 'A',
      is_direct: true,
      unread: 3,
      latest_event: latestAt(10),
    }),
    makeRoom({
      room_id: '!b:example.org',
      name: 'B',
      is_direct: true,
      unread: 4,
      latest_event: latestAt(20),
    }),
    makeRoom({
      room_id: '!c:example.org',
      name: 'C',
      is_direct: true,
      unread: 1,
      latest_event: latestAt(20),
    }),
  ];
  mergedRooms.createMerge('Merged', ['!a:example.org', '!b:example.org'], '!a:example.org');

  const instance = await mountNav();
  await user.click(screen.getByRole('button', { name: 'nav.listOptions' }));
  await user.click(screen.getByRole('menuitem', { name: 'common.markAsRead' }));

  await vi.waitFor(() => {
    expect(core.rpc.timeline.markRead).toHaveBeenCalledWith(
      expect.objectContaining({ room_id: '!a:example.org' })
    );
  });
  expect(core.rpc.timeline.markRead).toHaveBeenCalledWith(
    expect.objectContaining({ room_id: '!b:example.org' })
  );
  expect(core.rpc.timeline.markRead).toHaveBeenCalledWith(
    expect.objectContaining({ room_id: '!c:example.org' })
  );
  instance.unmount();
});

test("right-clicking a merge row opens the merge's own options menu", async () => {
  roomsFixture.rooms = [
    makeRoom({ room_id: '!a:example.org', name: 'A', is_direct: true }),
    makeRoom({ room_id: '!b:example.org', name: 'B', is_direct: true }),
  ];
  mergedRooms.createMerge('Merged', ['!a:example.org', '!b:example.org'], '!a:example.org');

  const instance = await mountNav();
  await openMenu('Merged');

  const menu = await screen.findByRole('menu');
  expect(
    within(menu).getByRole('menuitem', { name: /room\.menuMergeSettings/ })
  ).toBeInTheDocument();
  instance.unmount();
});

test('the "…" trigger on a merge row opens that same options menu', async () => {
  roomsFixture.rooms = [
    makeRoom({ room_id: '!a:example.org', name: 'A', is_direct: true }),
    makeRoom({ room_id: '!b:example.org', name: 'B', is_direct: true }),
  ];
  mergedRooms.createMerge('Merged', ['!a:example.org', '!b:example.org'], '!a:example.org');

  const instance = await mountNav();
  const row = rowNamed('Merged');
  expect(row?.closest('.room-row-wrap')?.querySelector('.room-options-slot')).not.toBeNull();

  await user.click(screen.getByRole('button', { name: 'room.menuLabel' }));

  const menu = await screen.findByRole('menu');
  expect(
    within(menu).getByRole('menuitem', { name: /room\.menuMergeSettings/ })
  ).toBeInTheDocument();
  instance.unmount();
});

test('a merge row wears the animated ring, and stops animating on reduced motion', async () => {
  roomsFixture.rooms = [
    makeRoom({ room_id: '!a:example.org', name: 'A', is_direct: true }),
    makeRoom({ room_id: '!b:example.org', name: 'B', is_direct: true }),
  ];
  mergedRooms.createMerge('Merged', ['!a:example.org', '!b:example.org'], '!a:example.org');

  const instance = await mountNav();
  const wrap = rowNamed('Merged')?.closest('.room-row-wrap');
  expect(wrap).toHaveClass('merged');

  const ring = wrap?.querySelector('.merge-ring');
  const spin = ring?.querySelector('.merge-ring-spin');
  expect(ring?.tagName).toBe('DIV');
  expect(ring?.getAttribute('aria-hidden')).toBe('true');
  expect(spin).not.toBeNull();
  expect(spin?.classList.contains('merge-ring-spinning')).toBe(true);

  setPreference('reducedMotion', true);
  await tick();
  expect(
    rowNamed('Merged')
      ?.closest('.room-row-wrap')
      ?.querySelector('.merge-ring-spin')
      ?.classList.contains('merge-ring-spinning')
  ).toBe(false);

  setPreference('reducedMotion', false);
  instance.unmount();
});

test('a row that is not a merge wears no ring', async () => {
  roomsFixture.rooms = [
    makeRoom({ room_id: '!a:example.org', name: 'A', is_direct: true }),
    makeRoom({ room_id: '!b:example.org', name: 'B', is_direct: true }),
    makeRoom({ room_id: '!c:example.org', name: 'Unrelated', is_direct: true }),
  ];
  mergedRooms.createMerge('Merged', ['!a:example.org', '!b:example.org'], '!a:example.org');

  const instance = await mountNav();
  const wrap = rowNamed('Unrelated')?.closest('.room-row-wrap');
  expect(wrap).toBeDefined();
  expect(wrap?.querySelector('.merge-ring')).toBeNull();

  instance.unmount();
});
