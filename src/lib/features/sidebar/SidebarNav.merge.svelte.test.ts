// @vitest-environment happy-dom

import { render, screen } from '@testing-library/svelte';
import { tick, unmount } from 'svelte';
import { afterEach, beforeEach, expect, onTestFinished, test, vi } from 'vitest';

import type { CoreEvent, RoomListItemView } from '#src/generated/protocol';

// A merged conversation is one entry in the rail, so the rail's own hrefs
// (built through `resolve`) have to substitute their `[roomId]` segment.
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
import { navigated } from '#lib/test-support/app-navigation.js';

vi.mock('#lib/i18n.js', () => import('#lib/test-support/i18n.js'));

const fixture = vi.hoisted(() => ({ roomList: null as RoomList | null }));

vi.mock('#lib/rooms/room-list.svelte.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useRoomList: () => fixture.roomList,
  roomLabel: (room: RoomListItemView) => room.name ?? room.canonical_alias ?? room.room_id,
  roomAvatarUrl: (room: RoomListItemView) => room.avatar_url,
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

import { core } from '#lib/core/__mocks__/context.js';
import { RoomList } from '#lib/rooms/room-list.svelte.js';
import type { CoreClient } from '#lib/core/client.svelte.js';
import { withCounts } from '#lib/rooms/summary-fixtures.js';
import { mergedRooms } from '#lib/rooms/merged-rooms.svelte.js';

import SidebarNav from './SidebarNavHarness.test.svelte';

beforeEach(() => {
  visit('/direct');
});

afterEach(() => {
  mergedRooms.replace({});
  localStorage.clear();
  sidebarFixture.items = [];
});

function dm(
  roomId: string,
  name: string,
  unread: number,
  timestamp: number
): RoomListItemView {
  return withCounts({
    room_id: roomId,
    canonical_alias: null,
    name,
    topic: null,
    avatar_url: null,
    is_direct: true,
    direct_targets: [`@${roomId.slice(1, 2)}:example.org`],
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
    unread,
    notifying: unread,
    highlight: 0,
    marked_unread: false,
    latest_event: { sender: null, body: 'hi', timestamp, sending: false, event_id: null },
  });
}

function roomListWith(rooms: RoomListItemView[]): Promise<RoomList> {
  const client = {
    session: null,
    subscribeEvents: () => () => {},
    rpc: {
      timeline: {
        subscribeRoomList: () => Promise.resolve({ subscription: 1, rooms }),
        unsubscribe: () => Promise.resolve(),
      },
    },
  } as unknown as CoreClient;
  const roomList = new RoomList(client);
  fixture.roomList = roomList;
  onTestFinished(() => {
    roomList.stop();
    fixture.roomList = null;
  });
  return roomList.start().then(() => roomList);
}

function railHrefs(): (string | null)[] {
  return [...document.querySelectorAll('.rail a[href^="/direct/"]')].map((link) =>
    link.getAttribute('href')
  );
}

async function renderAt(path: string, rooms: RoomListItemView[], mobile = true) {
  await roomListWith(rooms);
  visit(path);
  const instance = render(SidebarNav, { props: { mobile } });
  await tick();
  return instance;
}

function railHrefs(): (string | null)[] {
  return [...document.querySelectorAll('.rail a[href^="/direct/"]')].map((link) =>
    link.getAttribute('href')
  );
}

function railNames(): (string | null)[] {
  return screen
    .getAllByRole('link')
    .map((link) => link.getAttribute('aria-label'))
    .filter((name) => name !== null && name !== 'nav.unspaced' && name !== 'common.directMessages');
}

test('a merged conversation takes one rail entry, hidden behind its children', async () => {
  const mergeId = mergedRooms.createMerge(
    'Bob',
    ['!a:example.org', '!b:example.org'],
    '!a:example.org'
  );
  const instance = await renderAt('/direct', [
    dm('!a:example.org', 'WhatsApp Bob', 3, 10),
    dm('!b:example.org', 'Signal Bob', 4, 20),
  ]);

  try {
    expect(railHrefs()).toEqual([`/direct/${encodeURIComponent(mergeId)}`]);
    const merge = screen.getByRole('link', { name: 'Bob' });
    expect(merge).toHaveAccessibleDescription('nav.unreadMessages:7');
    expect(railNames()).toEqual(['Bob']);
  } finally {
    instance.unmount();
  }
});
