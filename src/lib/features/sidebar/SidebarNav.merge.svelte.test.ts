// @vitest-environment happy-dom

import { render, screen } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, beforeEach, expect, onTestFinished, test, vi } from 'vitest';

import type {
  CoreEvent,
  RoomListItemView,
  RoomSectionView,
  RoomUnreadView,
} from '#src/generated/protocol';

// The rail builds its hrefs with `resolve`, so the mock has to substitute the
// `[roomId]` segment the way the router does.
vi.mock('$app/paths', () => ({
  resolve: (path: string, params: Record<string, string> = {}) => {
    const resolved = (path.startsWith('/') ? path : `/${path}`).replace(
      /\[([^\]]+)\]/g,
      (_, key: string) => params[key] ?? key
    );
    return resolved.startsWith('/(app)') ? resolved.slice('/(app)'.length) : resolved;
  },
  asset: (path: string) => path,
}));

vi.mock('$app/state', () => import('#lib/test-support/app-state.js'));
vi.mock('$app/navigation', () => import('#lib/test-support/app-navigation.js'));

import { visit } from '#lib/test-support/app-state.js';

vi.mock('#lib/i18n.js', () => import('#lib/test-support/i18n.js'));

const fixture = vi.hoisted(() => ({ roomList: null as RoomList | null }));

vi.mock('#lib/rooms/room-list.svelte.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useRoomList: () => fixture.roomList,
}));

vi.mock('#lib/core/context.js');

vi.mock('#lib/features/call/call-session.svelte.js', () => ({
  useCallSession: () => ({ active: false, roomId: null }),
}));

const sidebarFixture = vi.hoisted(() => ({
  items: [] as { kind: 'space'; room_id: string }[],
}));

vi.mock('#lib/spaces/sidebar-layout.svelte.js', () => ({
  useSpaceSidebar: () => ({ items: sidebarFixture.items, openFolders: new Set() }),
}));

vi.mock('#lib/rooms/presence.svelte.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  usePresenceStore: () => ({ get: () => null, peek: () => null }),
}));

import { setPreference } from '#lib/settings/preferences.svelte.js';

import SidebarNav from './SidebarNavHarness.test.svelte';

import { RoomList } from '#lib/rooms/room-list.svelte.js';
import type { CoreClient } from '#lib/core/client.svelte.js';
import { withCounts } from '#lib/rooms/summary-fixtures.js';
import { badgeView, sectionsUpdate, sectionView } from '#lib/test-support/room-sections.js';
import { mergedRooms } from '#lib/rooms/merged-rooms.svelte.js';

beforeEach(() => {
  visit('/direct');
});

afterEach(() => {
  mergedRooms.replace({});
  localStorage.clear();
  sidebarFixture.items = [];
  setPreference('showHome', false);
  setPreference('showUnreadCounts', false);
  setPreference('directSort', 'recent');
});

const MUTED: RoomListItemView['notification'] = { room: 'mute', default: 'all' };

function dm(
  roomId: string,
  name: string,
  unread: number,
  timestamp: number,
  notification?: RoomListItemView['notification']
): RoomListItemView {
  return withCounts({
    ...(notification ? { notification } : {}),
    room_id: roomId,
    canonical_alias: null,
    name,
    topic: null,
    topic_html: null,
    avatar_url: null,
    is_direct: true,
    direct_targets: [`@${roomId.slice(1, 2)}:example.org`],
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
    unread,
    notifying: unread,
    highlight: 0,
    marked_unread: false,
    latest_event: {
      sender: null,
      own: false,
      sender_label: null,
      kind: 'text',
      body: 'hi',
      emotes: [],
      timestamp,
      sending: false,
      event_id: null,
    },
  });
}

// The sections the core would build from `rooms`: recency order, with the
// rooms that have unread listed in `unread_rooms` and summed into `unread`.
function coreSections(rooms: readonly RoomListItemView[]) {
  const ordered = rooms.toSorted(
    (left, right) => (right.latest_event?.timestamp ?? 0) - (left.latest_event?.timestamp ?? 0)
  );
  const unreadRooms = (list: readonly RoomListItemView[]) =>
    list.filter(({ counts }) => counts.unread > 0 || counts.highlight > 0 || counts.marked);
  const section = (key: string, list: readonly RoomListItemView[]): RoomSectionView =>
    sectionView(key, {
      rooms: list.map((room) => room.room_id),
      unread_rooms: unreadRooms(list).map((room) => room.room_id),
      unread: list.reduce<RoomUnreadView>(
        (total, { counts }) => ({
          unread: total.unread + counts.unread,
          notifying: total.notifying + counts.notifying,
          highlight: total.highlight + counts.highlight,
          marked: total.marked || counts.marked,
        }),
        { unread: 0, notifying: 0, highlight: 0, marked: false }
      ),
    });
  return sectionsUpdate(
    [
      section('home', ordered),
      section(
        'unspaced',
        ordered.filter((room) => !room.is_direct)
      ),
      section(
        'direct',
        ordered.filter((room) => room.is_direct)
      ),
    ],
    { badges: unreadRooms(rooms).map((room) => badgeView(room.room_id, room.counts)) }
  );
}

async function showSidebar(path: string, rooms: RoomListItemView[], mobile = true) {
  const listeners = new Set<(event: CoreEvent) => void>();
  const core = {
    session: null,
    subscribeEvents: (listener: (event: CoreEvent) => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    userProfile: () => Promise.reject(new Error('no profile')),
    rpc: {
      timeline: {
        subscribeRoomList: () => Promise.resolve({ subscription: 1, rooms }),
        unsubscribe: () => Promise.resolve(),
        warmRooms: () => Promise.resolve(),
      },
    },
  } as unknown as CoreClient;
  const roomList = new RoomList(core);
  fixture.roomList = roomList;
  onTestFinished(() => {
    roomList.stop();
    fixture.roomList = null;
  });
  await roomList.start();
  for (const listener of listeners) {
    listener({
      type: 'room_list_diff',
      subscription: 1,
      diffs: [],
      sections: coreSections(rooms),
    });
  }
  visit(path);
  const instance = render(SidebarNav, { props: { mobile } });
  await tick();
  await tick();
  return instance;
}

function railHrefs(): (string | null)[] {
  return [...document.querySelectorAll('.rail a[href^="/direct/"]')].map((link) =>
    link.getAttribute('href')
  );
}

function badgeText(selector: string): string | null {
  return document.querySelector(selector)?.querySelector('.unread-badge')?.textContent ?? null;
}

test('a merge takes one rail entry, linking to the merge rather than to its children', async () => {
  const mergeId = mergedRooms.createMerge(
    'Bob',
    ['!a:example.org', '!b:example.org'],
    '!a:example.org'
  );
  const instance = await showSidebar('/direct', [
    dm('!a:example.org', 'WhatsApp Bob', 3, 10),
    dm('!b:example.org', 'Signal Bob', 4, 20),
    dm('!c:example.org', 'Cleo', 2, 30),
  ]);

  try {
    // The rail keeps only the entries with unread, newest first: Cleo (ts 30)
    // outranks the merge, whose newest child is at ts 20.
    expect(railHrefs()).toEqual([
      `/direct/${encodeURIComponent('!c:example.org')}`,
      `/direct/${mergeId}`,
    ]);
    const entry = screen.getByRole('treeitem', { name: 'Bob' });
    expect(entry).toHaveAccessibleDescription('nav.unreadMessages:7');
    expect(screen.queryByRole('treeitem', { name: 'WhatsApp Bob' })).toBeNull();
    expect(screen.queryByRole('treeitem', { name: 'Signal Bob' })).toBeNull();
  } finally {
    instance.unmount();
  }
});

test('a merge sorts itself among the real DMs by its newest child', async () => {
  const mergeId = mergedRooms.createMerge(
    'Bob',
    ['!a:example.org', '!b:example.org'],
    '!a:example.org'
  );
  const instance = await showSidebar('/direct', [
    dm('!c:example.org', 'Cleo', 1, 100),
    dm('!a:example.org', 'WhatsApp Bob', 3, 10),
    dm('!b:example.org', 'Signal Bob', 4, 50),
    dm('!d:example.org', 'Dee', 1, 10),
  ]);

  try {
    expect(railHrefs()).toEqual([
      `/direct/${encodeURIComponent('!c:example.org')}`,
      `/direct/${encodeURIComponent(mergeId)}`,
      `/direct/${encodeURIComponent('!d:example.org')}`,
    ]);
  } finally {
    instance.unmount();
  }
});

test('a merge of muted children keeps them out of the rail and adds nothing to the totals', async () => {
  setPreference('showHome', true);
  setPreference('showUnreadCounts', true);
  mergedRooms.createMerge('Muted', ['!a:example.org', '!b:example.org'], '!a:example.org');
  const instance = await showSidebar('/home', [
    dm('!a:example.org', 'WhatsApp Bob', 3, 10, MUTED),
    dm('!b:example.org', 'Signal Bob', 4, 20, MUTED),
    dm('!c:example.org', 'Cleo', 2, 30),
  ]);

  try {
    // The muted children carry no badge, and the hidden children count
    // nowhere: not even in the Home total, which only carries Cleo's two.
    expect(railHrefs()).toEqual([`/direct/${encodeURIComponent('!c:example.org')}`]);
    const direct = screen.getByRole('treeitem', { name: 'common.directMessages' });
    expect(direct.querySelector('.unread-badge')).toBeNull();
    const home = screen.getByRole('treeitem', { name: 'nav.home' });
    expect(home.querySelector('.unread-badge')).toBeNull();
  } finally {
    instance.unmount();
  }
});

test('a merge outside the top three rail entries still badges the Direct section', async () => {
  setPreference('showUnreadCounts', true);
  mergedRooms.createMerge('Merged', ['!a:example.org', '!b:example.org'], '!a:example.org');
  const instance = await showSidebar('/direct', [
    dm('!a:example.org', 'WhatsApp Bob', 3, 10, MUTED),
    dm('!b:example.org', 'Signal Bob', 4, 20, MUTED),
    dm('!f:example.org', 'Faye', 2, 5),
    dm('!c:example.org', 'Cleo', 1, 30),
    dm('!d:example.org', 'Dee', 1, 40),
    dm('!e:example.org', 'Eli', 1, 50),
  ]);

  try {
    expect(railHrefs()).toEqual([
      `/direct/${encodeURIComponent('!e:example.org')}`,
      `/direct/${encodeURIComponent('!d:example.org')}`,
      `/direct/${encodeURIComponent('!c:example.org')}`,
    ]);
    // Faye's two, once the merge's two hidden children collapse into one row.
    // The section badge is the count followed by the mocked translation, which
    // renders `key:count` (see #lib/test-support/i18n.js).
    expect(badgeText('.rail a[href="/direct"]')).toContain('2');
  } finally {
    instance.unmount();
  }
});

test('the unread-first sort places a merge by recency, not by name descending', async () => {
  setPreference('directSort', 'unread-first');
  const mergeId = mergedRooms.createMerge(
    'Zed',
    ['!a:example.org', '!b:example.org'],
    '!a:example.org'
  );
  const instance = await showSidebar('/direct', [
    dm('!c:example.org', 'Cleo', 2, 30),
    dm('!d:example.org', 'Dee', 1, 25),
    dm('!a:example.org', 'WhatsApp Zed', 3, 20),
    dm('!b:example.org', 'Signal Zed', 4, 10),
  ]);

  try {
    // Every rail entry is unread, so the unread-first grouping collapses to
    // the recency order: the merge (newest child at ts 20) trails Dee and
    // Cleo. Reading 'unread-first' as name-descending would lead with 'Zed'.
    expect(railHrefs()).toEqual([
      `/direct/${encodeURIComponent('!c:example.org')}`,
      `/direct/${encodeURIComponent('!d:example.org')}`,
      `/direct/${encodeURIComponent(mergeId)}`,
    ]);
  } finally {
    instance.unmount();
  }
});
