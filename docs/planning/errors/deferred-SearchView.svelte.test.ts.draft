// @vitest-environment happy-dom

import { mount, tick, unmount } from 'svelte';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import type { CoreCommands } from '#lib/core/commands.svelte.js';
import type { RoomSummary, SearchHitView } from '#src/generated/protocol';

const roomsFixture = vi.hoisted(() => {
  const fixture = {
    rooms: [] as RoomSummary[],
    byId: (roomId: string | null | undefined): RoomSummary | undefined =>
      fixture.rooms.find((room) => room.room_id === roomId),
    labelFor: (roomId: string): string => {
      const room = fixture.byId(roomId);
      return room ? (room.name ?? room.canonical_alias ?? room.room_id) : roomId;
    },
  };
  return fixture;
});

const pageUrl = vi.hoisted(() => ({ url: new URL('http://localhost/search') }));

const coreStub = vi.hoisted(() => {
  // Explicitly typed against the real command signature (mirrors
  // message-search.svelte.test.ts's `coreReturning` helper) so the mock's
  // call-argument types stay narrow enough for `toHaveBeenLastCalledWith`
  // below, instead of widening to `any`.
  const searchMessages = vi.fn<CoreCommands['searchMessages']>(() =>
    Promise.resolve<SearchHitView[]>([])
  );
  const stub = {
    commands: { searchMessages },
    searchCoverage: null,
    searchCoverageUnavailable: false,
    refreshSearchCoverage: vi.fn(() => Promise.resolve()),
    userProfile: vi.fn(() => Promise.reject(new Error('no profile'))),
    session: null,
  };
  return stub;
});

vi.mock('$app/navigation', () => ({ goto: vi.fn(() => Promise.resolve()) }));
vi.mock('$app/state', () => ({
  page: {
    get url() {
      return pageUrl.url;
    },
    params: {},
    state: {},
  },
}));
vi.mock('#lib/core/context.js', () => ({ useCoreClient: () => coreStub }));
vi.mock('#lib/i18n.js', () => ({
  currentLocale: () => 'en',
  i18n: {
    subscribe(
      run: (value: { t: (key: string, options?: Record<string, unknown>) => string }) => void
    ) {
      run({
        t: (key, options) => {
          if (!options) return key;
          if ('count' in options) return `${key}:${String(options.count)}`;
          if ('name' in options) return `${key}:${String(options.name)}`;
          return key;
        },
      });
      return () => {};
    },
  },
}));
vi.mock('#lib/rooms/room-list.svelte.js', () => ({
  useRoomList: () => roomsFixture,
  findRoomByPathId: (rooms: readonly RoomSummary[], pathId: string | undefined) =>
    rooms.find((room) => room.room_id === pathId || room.canonical_alias === pathId),
  roomPathParam: (room: RoomSummary) => encodeURIComponent(room.canonical_alias ?? room.room_id),
  roomPathParamFromId: (roomId: string) => encodeURIComponent(roomId),
}));

import { mergedRooms } from '#lib/rooms/merged-rooms.svelte.js';

import SearchView from './SearchView.svelte';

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

function hit(overrides: Partial<SearchHitView>): SearchHitView {
  return {
    room_id: '!a:example.org',
    event_id: '$a',
    body: 'the deploy pipeline is broken',
    sender: '@erwan:example.org',
    origin_server_ts: 1_700_000_000_000,
    score: 1,
    ...overrides,
  };
}

async function mountView() {
  const instance = mount(SearchView, { target: document.body, props: {} });
  await tick();
  return instance;
}

beforeEach(() => {
  vi.useFakeTimers();
  roomsFixture.rooms = [];
  mergedRooms.replace({});
  pageUrl.url = new URL('http://localhost/search');
  coreStub.commands.searchMessages.mockReset();
  coreStub.commands.searchMessages.mockResolvedValue([]);
});

afterEach(() => {
  document.body.replaceChildren();
  vi.useRealTimers();
});

test('a plain query still groups results by room with a per-room heading', async () => {
  roomsFixture.rooms = [
    makeRoom({ room_id: '!a:example.org', name: 'Room A' }),
    makeRoom({ room_id: '!b:example.org', name: 'Room B' }),
  ];
  coreStub.commands.searchMessages.mockResolvedValue([
    hit({ room_id: '!a:example.org', event_id: '$1' }),
    hit({ room_id: '!b:example.org', event_id: '$2' }),
  ]);
  pageUrl.url = new URL('http://localhost/search?q=deploy');

  const instance = await mountView();
  await vi.advanceTimersByTimeAsync(500);
  await tick();

  const headings = Array.from(document.querySelectorAll('.group h2')).map(
    (node) => node.textContent
  );
  expect(headings).toEqual(['Room A', 'Room B']);
  expect(document.querySelectorAll('.results > .hit-list').length).toBe(0);
  expect(document.querySelectorAll('.message-source').length).toBe(0);

  await unmount(instance);
});

test('a merge: query renders a flat list, not grouped by room', async () => {
  roomsFixture.rooms = [
    makeRoom({ room_id: '!a:example.org', name: 'WhatsApp' }),
    makeRoom({ room_id: '!b:example.org', name: 'Signal' }),
  ];
  const mergeId = mergedRooms.createMerge(
    'Jane Doe',
    ['!a:example.org', '!b:example.org'],
    '!a:example.org'
  );
  coreStub.commands.searchMessages.mockResolvedValue([
    hit({ room_id: '!a:example.org', event_id: '$1' }),
    hit({ room_id: '!b:example.org', event_id: '$2' }),
    hit({ room_id: '!a:example.org', event_id: '$3' }),
  ]);
  pageUrl.url = new URL(
    `http://localhost/search?q=${encodeURIComponent(`merge:${mergeId} deploy`)}`
  );

  const instance = await mountView();
  await vi.advanceTimersByTimeAsync(500);
  await tick();

  // No per-room grouping headings...
  expect(document.querySelectorAll('.group').length).toBe(0);
  // ...but every hit still renders, in the order the (already globally
  // ranked) response came back in.
  expect(document.querySelectorAll('.results .hit-row').length).toBe(3);

  // The `merge:` operator resolved to both children, verified via the
  // resolved filter, not just rendering.
  expect(coreStub.commands.searchMessages).toHaveBeenLastCalledWith(
    'deploy',
    expect.objectContaining({
      filter: expect.objectContaining({
        rooms: expect.arrayContaining(['!a:example.org', '!b:example.org']) as unknown,
      }) as unknown,
    })
  );

  await unmount(instance);
});

test('a merge: chip label shows the merge name, not its raw synthetic id', async () => {
  roomsFixture.rooms = [
    makeRoom({ room_id: '!a:example.org', name: 'WhatsApp' }),
    makeRoom({ room_id: '!b:example.org', name: 'Signal' }),
  ];
  const mergeId = mergedRooms.createMerge(
    'Jane Doe',
    ['!a:example.org', '!b:example.org'],
    '!a:example.org'
  );
  pageUrl.url = new URL(`http://localhost/search?q=${encodeURIComponent(`merge:${mergeId} `)}`);

  const instance = await mountView();
  await tick();

  const chip = document.querySelector('.chip .chip-value');
  expect(chip?.textContent).toBe('Jane Doe');

  await unmount(instance);
});

test('each merge: hit shows its source child badge labelled with the child name', async () => {
  roomsFixture.rooms = [
    makeRoom({ room_id: '!a:example.org', name: 'WhatsApp', encrypted: true }),
    makeRoom({ room_id: '!b:example.org', name: 'Signal', encrypted: false }),
  ];
  const mergeId = mergedRooms.createMerge(
    'Jane Doe',
    ['!a:example.org', '!b:example.org'],
    '!a:example.org'
  );
  coreStub.commands.searchMessages.mockResolvedValue([
    hit({ room_id: '!a:example.org', event_id: '$1' }),
    hit({ room_id: '!b:example.org', event_id: '$2' }),
    hit({ room_id: '!a:example.org', event_id: '$3' }),
  ]);
  pageUrl.url = new URL(
    `http://localhost/search?q=${encodeURIComponent(`merge:${mergeId} deploy`)}`
  );

  const instance = await mountView();
  await vi.advanceTimersByTimeAsync(500);
  await tick();

  const rows = Array.from(document.querySelectorAll('.results .hit-row'));
  const badges = rows.map((row) => row.querySelector('.message-source'));
  expect(badges.map((badge) => badge?.getAttribute('title'))).toEqual([
    'WhatsApp',
    'Signal',
    'WhatsApp',
  ]);
  expect(badges.map((badge) => badge?.querySelector('.visually-hidden')?.textContent)).toEqual([
    'timeline.messageSource:WhatsApp',
    'timeline.messageSource:Signal',
    'timeline.messageSource:WhatsApp',
  ]);
  expect(rows[0].querySelector('.message-encrypted')).not.toBeNull();
  expect(rows[1].querySelector('.message-unencrypted')).not.toBeNull();

  await unmount(instance);
});
