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
import type { SidebarThread, ThreadSidebar } from './thread-sidebar.svelte.js';

import { mergeThreadHref } from '#lib/features/merge/merge-thread-link.js';
import { mergeUnread, type MergeUnreadSource } from '#lib/rooms/merge-unread.js';
import { roomNotifications, roomUnread } from '#lib/rooms/unread.js';
import { adoptQuietRooms, adoptShownRooms, setUnreadDot } from '#lib/rooms/quiet-rooms.svelte.js';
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
    // Rows warm their room through this hook while their row stays visible.
    warm: () => {},
  };
  return fixture;
});

vi.mock('$app/state', () => import('#lib/test-support/app-state.js'));
vi.mock('$app/navigation', () => import('#lib/test-support/app-navigation.js'));

import { visit } from '#lib/test-support/app-state.js';
import { spaceChild } from '#lib/test-support/room-views.js';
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

// `useThreadSidebar()` reads a Svelte context that this harness does not
// provide, so the stub below answers with the per-room thread lists and its
// spies record the discovery and menu actions that RoomNav asks for.
type ThreadSidebarStub = Pick<
  ThreadSidebar,
  'ready' | 'rows' | 'discover' | 'hasPin' | 'togglePin' | 'setDismissed'
>;

const threadSidebarFixture = vi.hoisted(() => {
  const rowsFor = new Map<string, SidebarThread[]>();
  const sidebar = {
    ready: true,
    rows: (roomId: string) => rowsFor.get(roomId) ?? [],
    discover: vi.fn<ThreadSidebarStub['discover']>(),
    hasPin: (_roomId: string, _rootId: string) => false,
    togglePin: vi.fn(),
    setDismissed: vi.fn(),
  } satisfies ThreadSidebarStub;
  return { rowsFor, sidebar };
});

vi.mock('./thread-sidebar.svelte.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useThreadSidebar: () => threadSidebarFixture.sidebar,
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
    group_members: [],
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
    can_manage_children: false,
    bridge: null,
    media_previews: null,
    unread: 0,
    notifying: 0,
    highlight: 0,
    marked_unread: false,
    latest_event: null,
    ...overrides,
  });
}

function latestAt(timestamp: number, body = 'hi'): RoomListItemView['latest_event'] {
  return {
    sender: null,
    own: false,
    sender_label: null,
    kind: 'text',
    body,
    emotes: [],
    timestamp,
    sending: false,
    event_id: null,
  };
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
  adoptQuietRooms([]);
  adoptShownRooms([]);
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
  threadSidebarFixture.rowsFor.clear();
  threadSidebarFixture.sidebar.discover.mockReset();
  threadSidebarFixture.sidebar.togglePin.mockReset();
  threadSidebarFixture.sidebar.setDismissed.mockReset();
});

afterEach(() => {
  cleanup();
  mergedRooms.replace({});
  setPreference('roomSort', 'recent');
  setPreference('directSort', 'recent');
  setPreference('messagePreviews', 'off');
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
  const edge = (roomId: string) => spaceChild({ room_id: roomId, origin_server_ts: 1 });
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

test('a merged row hides its dot only while every child hides its own', async () => {
  const seed = () => {
    roomsFixture.rooms = [
      makeRoom({ room_id: '!a:example.org', name: 'A', is_direct: true, unread: 3 }),
      makeRoom({ room_id: '!b:example.org', name: 'B', is_direct: true, unread: 4 }),
    ];
    mergedRooms.createMerge('Merged', ['!a:example.org', '!b:example.org'], '!a:example.org');
  };
  const dotChip = (row: HTMLElement | undefined): Element | null =>
    row?.querySelector('[aria-label="room.unreadDotHidden"]') ?? null;

  // Hidden: every child hides its own dot, and the merge row agrees.
  seed();
  setUnreadDot('!a:example.org', 'hide');
  setUnreadDot('!b:example.org', 'hide');

  const hidden = await mountNav();
  expect(dotChip(rowNamed('Merged'))).not.toBeNull();
  hidden.unmount();

  // One child back to `default`: the children disagree, so the merge row
  // shows its dot again.
  adoptQuietRooms([]);
  adoptShownRooms([]);
  seed();
  setUnreadDot('!a:example.org', 'hide');

  const shown = await mountNav();
  expect(dotChip(rowNamed('Merged'))).toBeNull();
  shown.unmount();
});

test('a merged row previews its newest child, and the preview preference decides whether it shows', async () => {
  roomsFixture.rooms = [
    makeRoom({
      room_id: '!a:example.org',
      name: 'A',
      is_direct: true,
      latest_event: latestAt(5, 'older message'),
    }),
    makeRoom({
      room_id: '!b:example.org',
      name: 'B',
      is_direct: true,
      latest_event: latestAt(50, 'newest message'),
    }),
  ];
  mergedRooms.createMerge('Merged', ['!a:example.org', '!b:example.org'], '!a:example.org');

  // Off by default, and the merge row keeps the line hidden like its children.
  const off = await mountNav();
  expect(rowNamed('Merged')?.querySelector('.room-topic')).toBeNull();
  off.unmount();

  // Direct chats on: the newest child's message previews, the older one stays back.
  setPreference('messagePreviews', 'direct');

  const shown = await mountNav();
  const preview = rowNamed('Merged')?.querySelector('.room-topic');
  expect(preview?.textContent).toContain('newest message');
  expect(preview?.textContent).not.toContain('older message');
  shown.unmount();
});

test('an unread merge row sorts ahead of read DMs under unread-first', async () => {
  setPreference('directSort', 'unread-first');
  roomsFixture.rooms = [
    makeRoom({
      room_id: '!r1:example.org',
      name: 'Read newer',
      is_direct: true,
      latest_event: latestAt(100),
    }),
    makeRoom({
      room_id: '!u1:example.org',
      name: 'Unread DM',
      is_direct: true,
      unread: 1,
      latest_event: latestAt(95),
    }),
    makeRoom({
      room_id: '!mu1:example.org',
      name: 'MU1',
      is_direct: true,
      unread: 1,
      latest_event: latestAt(60),
    }),
    makeRoom({
      room_id: '!mu2:example.org',
      name: 'MU2',
      is_direct: true,
      unread: 1,
      latest_event: latestAt(55),
    }),
    makeRoom({
      room_id: '!mr1:example.org',
      name: 'MR1',
      is_direct: true,
      latest_event: latestAt(90),
    }),
    makeRoom({
      room_id: '!mr2:example.org',
      name: 'MR2',
      is_direct: true,
      latest_event: latestAt(85),
    }),
  ];
  mergedRooms.createMerge(
    'Merged unread',
    ['!mu1:example.org', '!mu2:example.org'],
    '!mu1:example.org'
  );
  mergedRooms.createMerge(
    'Merged read',
    ['!mr1:example.org', '!mr2:example.org'],
    '!mr1:example.org'
  );

  const instance = await mountNav();
  // The unread merge row goes ahead of the read DM rows because its summed
  // child badges make it unread; the read merge row lands behind every
  // unread row, by the `unread-first` rule the core sorts rooms with.
  expect(roomNames()).toEqual(['Merged unread', 'Read newer', 'Unread DM', 'Merged read']);
  instance.unmount();
});

// Thread rows under a merge row

function thread(id: string, title: string, timestamp: number, pinned = false): SidebarThread {
  return { id, title, timestamp, pinned, unread: false };
}

function threadRows(): HTMLAnchorElement[] {
  return Array.from(document.querySelectorAll<HTMLAnchorElement>('a[aria-level="3"]'));
}

function threadRowFor(title: string): HTMLAnchorElement {
  const row = threadRows().find((node) => node.getAttribute('aria-label') === title);
  if (!row) throw new Error(`no thread row named ${title}`);
  return row;
}

async function openThreadMenu(title: string): Promise<void> {
  await user.pointer({ keys: '[MouseRight]', target: threadRowFor(title) });
}

test('a merge row lists threads from both child rooms, newest first, and link them through the merge', async () => {
  roomsFixture.rooms = [
    makeRoom({ room_id: '!a:example.org', name: 'A', is_direct: true }),
    makeRoom({ room_id: '!b:example.org', name: 'B', is_direct: true }),
  ];
  const mergeId = mergedRooms.createMerge(
    'Merged',
    ['!a:example.org', '!b:example.org'],
    '!a:example.org'
  );
  threadSidebarFixture.rowsFor.set('!a:example.org', [thread('$ta:example.org', 'Thread in A', 5)]);
  threadSidebarFixture.rowsFor.set('!b:example.org', [
    thread('$tb:example.org', 'Thread in B', 50),
  ]);

  const instance = await mountNav();
  // `mergeThreadRows` merges both children's thread lists and sorts by newest
  // activity, so the child B thread leads the child A one and each row links
  // through the merge route with its own child room.
  expect(threadRows().map((row) => row.getAttribute('aria-label'))).toEqual([
    'Thread in B',
    'Thread in A',
  ]);
  expect(threadRows().map((row) => row.getAttribute('href'))).toEqual([
    mergeThreadHref(mergeId, { rootEventId: '$tb:example.org', roomId: '!b:example.org' }),
    mergeThreadHref(mergeId, { rootEventId: '$ta:example.org', roomId: '!a:example.org' }),
  ]);
  instance.unmount();
});

test('a pinned thread sorts ahead of a newer unpinned one in the merge row', async () => {
  roomsFixture.rooms = [
    makeRoom({ room_id: '!a:example.org', name: 'A', is_direct: true }),
    makeRoom({ room_id: '!b:example.org', name: 'B', is_direct: true }),
  ];
  mergedRooms.createMerge('Merged', ['!a:example.org', '!b:example.org'], '!a:example.org');
  threadSidebarFixture.rowsFor.set('!a:example.org', [
    thread('$ta:example.org', 'Thread A unpinned and newer', 100),
  ]);
  threadSidebarFixture.rowsFor.set('!b:example.org', [
    thread('$tb:example.org', 'Thread B pinned and older', 50, true),
  ]);

  const instance = await mountNav();
  // The merged list sorts pinned rows first, so the older pinned child B
  // thread leads the newer unpinned child A thread.
  expect(threadRows().map((row) => row.getAttribute('aria-label'))).toEqual([
    'Thread B pinned and older',
    'Thread A unpinned and newer',
  ]);
  instance.unmount();
});

test('the merge URL selects the thread row through its child room', async () => {
  roomsFixture.rooms = [
    makeRoom({ room_id: '!a:example.org', name: 'A', is_direct: true }),
    makeRoom({ room_id: '!b:example.org', name: 'B', is_direct: true }),
  ];
  const mergeId = mergedRooms.createMerge(
    'Merged',
    ['!a:example.org', '!b:example.org'],
    '!a:example.org'
  );
  const rootId = '$thread:example.org';
  threadSidebarFixture.rowsFor.set('!a:example.org', [thread(rootId, 'Thread in A', 5)]);
  threadSidebarFixture.rowsFor.set('!b:example.org', [thread(rootId, 'Thread in B', 50)]);

  // The merge is active and both params address child B's copy of the shared
  // root event, so that row alone carries the selection state.
  visit(
    `/direct/${mergeId}?thread=${encodeURIComponent(rootId)}` +
      `&threadRoom=${encodeURIComponent('!b:example.org')}`
  );
  const addressed = await mountNav();
  expect(threadRowFor('Thread in B').getAttribute('aria-selected')).toBe('true');
  expect(threadRowFor('Thread in B').getAttribute('aria-current')).toBe('page');
  expect(threadRowFor('Thread in A').getAttribute('aria-selected')).not.toBe('true');
  expect(threadRowFor('Thread in A').getAttribute('aria-current')).toBeNull();
  addressed.unmount();

  // Without the child room, the root event alone selects nothing.
  visit(`/direct/${mergeId}?thread=${encodeURIComponent(rootId)}`);
  const unaddressed = await mountNav();
  const rows = threadRows();
  expect(rows).toHaveLength(2);
  expect(rows.every((row) => row.getAttribute('aria-selected') !== 'true')).toBe(true);
  unaddressed.unmount();
});

test("thread-row Pin and Dismiss act with the thread's child room", async () => {
  roomsFixture.rooms = [
    makeRoom({ room_id: '!a:example.org', name: 'A', is_direct: true }),
    makeRoom({ room_id: '!b:example.org', name: 'B', is_direct: true }),
  ];
  mergedRooms.createMerge('Merged', ['!a:example.org', '!b:example.org'], '!a:example.org');
  threadSidebarFixture.rowsFor.set('!b:example.org', [
    thread('$rootB:example.org', 'Thread in B', 50),
  ]);

  const instance = await mountNav();
  // The row's own menu acts on the thread through the sidebar store, with
  // the thread's child room rather than the merge id.
  await openThreadMenu('Thread in B');
  const pinMenu = (await screen.findAllByRole('menu')).at(-1);
  if (!pinMenu) throw new Error('the thread row opens no menu for pinning');
  await user.click(within(pinMenu).getByRole('menuitem', { name: /timeline\.threadPin/ }));
  await vi.waitFor(() => {
    expect(threadSidebarFixture.sidebar.togglePin).toHaveBeenCalledWith(
      '!b:example.org',
      '$rootB:example.org'
    );
  });

  await openThreadMenu('Thread in B');
  const dismissMenu = (await screen.findAllByRole('menu')).at(-1);
  if (!dismissMenu) throw new Error('the thread row opens no menu for dismissing');
  await user.click(
    within(dismissMenu).getByRole('menuitem', { name: /timeline\.threadDismissSidebar/ })
  );
  await vi.waitFor(() => {
    expect(threadSidebarFixture.sidebar.setDismissed).toHaveBeenCalledWith(
      '!b:example.org',
      '$rootB:example.org',
      true
    );
  });
  instance.unmount();
});

test('a merge row discovers threads for each joined child and skips the left one', async () => {
  // Without an `IntersectionObserver` `whenVisible` loads on attach, so the
  // merge row requests discovery at mount instead of on a scroll this
  // environment never fires.
  Reflect.deleteProperty(globalThis, 'IntersectionObserver');
  roomsFixture.rooms = [
    makeRoom({
      room_id: '!a:example.org',
      name: 'A',
      is_direct: true,
      latest_event: latestAt(10),
    }),
    makeRoom({
      room_id: '!b:example.org',
      name: 'B',
      is_direct: true,
      latest_event: latestAt(20),
    }),
    makeRoom({
      room_id: '!c:example.org',
      name: 'C',
      is_direct: true,
      state: 'left',
      latest_event: latestAt(30),
    }),
  ];
  mergedRooms.createMerge(
    'Merged',
    ['!a:example.org', '!b:example.org', '!c:example.org'],
    '!a:example.org'
  );

  const instance = await mountNav();
  // The merge's single observer lists discovery per joined child; the room
  // this account left stays out of the children list. The set of first
  // arguments is what matters: attach re-runs may re-fire the observer.
  const discovered = new Set(
    threadSidebarFixture.sidebar.discover.mock.calls.map((call) => call[0])
  );
  expect([...discovered].toSorted((a, b) => a.localeCompare(b))).toEqual([
    '!a:example.org',
    '!b:example.org',
  ]);
  instance.unmount();
});

test('a plain room links its thread rows by root event alone and selects with the thread param', async () => {
  roomsFixture.rooms = [
    makeRoom({ room_id: '!x:example.org', name: 'X', is_direct: true }),
    makeRoom({
      room_id: '!cal:example.org',
      name: 'Calendar',
      is_direct: true,
      room_kind: 'calendar',
    }),
  ];
  const rootX = '$tx:example.org';
  const rootCalendar = '$tcal:example.org';
  threadSidebarFixture.rowsFor.set('!x:example.org', [thread(rootX, 'Thread X', 5)]);
  threadSidebarFixture.rowsFor.set('!cal:example.org', [
    thread(rootCalendar, 'Thread Calendar', 50),
  ]);

  // A plain room addresses its threads by the root event alone.
  const listed = await mountNav();
  const hrefX = threadRowFor('Thread X').getAttribute('href');
  expect(hrefX).toBe(
    `/direct/${encodeURIComponent('!x:example.org')}?thread=${encodeURIComponent(rootX)}`
  );
  expect(hrefX).not.toContain('threadRoom');
  expect(threadRowFor('Thread Calendar').getAttribute('href')).toBe(
    `/direct/${encodeURIComponent('!cal:example.org')}` +
      `?thread=${encodeURIComponent(rootCalendar)}&timeline=events`
  );
  expect(threadRows().every((row) => row.getAttribute('aria-selected') !== 'true')).toBe(true);
  listed.unmount();

  // With the room active, the thread param alone selects the row.
  visit(`/direct/${encodeURIComponent('!x:example.org')}?thread=${encodeURIComponent(rootX)}`);
  const focused = await mountNav();
  const selected = threadRowFor('Thread X');
  expect(selected.getAttribute('aria-selected')).toBe('true');
  expect(selected.getAttribute('aria-current')).toBe('page');
  expect(threadRowFor('Thread Calendar').getAttribute('aria-selected')).not.toBe('true');
  focused.unmount();
});
