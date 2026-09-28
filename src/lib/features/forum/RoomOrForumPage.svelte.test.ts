// @vitest-environment happy-dom

import { mount, tick, unmount } from 'svelte';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import type { RoomSummary } from '#src/generated/protocol';

const pageState = vi.hoisted(() => ({
  params: {} as Record<string, string>,
  url: { pathname: '/direct' },
}));
const roomsFixture = vi.hoisted(() => ({ rooms: [] as RoomSummary[] }));
const coreStub = vi.hoisted(() => ({
  commands: { roomStateEvent: vi.fn(() => Promise.reject(new Error('no state'))) },
}));
const gotoSpy = vi.hoisted(() =>
  vi.fn((_url: string, _opts?: Record<string, unknown>) => Promise.resolve())
);

const roomPageSpy = vi.hoisted(() => vi.fn());
const forumPageSpy = vi.hoisted(() => vi.fn());
const mergedRoomPageSpy = vi.hoisted(() => vi.fn());

vi.mock('$app/state', () => ({ page: pageState }));
vi.mock('$app/navigation', () => ({ goto: gotoSpy }));
// Mirrors MergedRoomPage.svelte.test.ts/RoomNav.svelte.test.ts's own
// `resolve` stub, extended to actually substitute `[param]` segments (rather
// than ignoring the params object)
vi.mock('$app/paths', () => ({
  resolve: (path: string, params?: Record<string, string>) => {
    let result = path.startsWith('/(app)') ? path.slice('/(app)'.length) : path;
    for (const [key, value] of Object.entries(params ?? {})) {
      result = result.replace(`[${key}]`, value);
    }
    return result;
  },
  asset: (path: string) => path,
}));
vi.mock('#lib/core/context.js', () => ({ useCoreClient: () => coreStub }));
vi.mock('#lib/rooms/room-list.svelte.js', () => ({
  useRoomList: () => roomsFixture,
  findRoomByPathId: (rooms: readonly RoomSummary[], pathId: string | undefined) =>
    rooms.find((room) => room.room_id === pathId || room.canonical_alias === pathId),
  roomPathParamFromId: (roomId: string) => encodeURIComponent(roomId),
  roomPathParam: (room: RoomSummary) => encodeURIComponent(room.room_id),
}));
vi.mock('#lib/features/room/RoomPage.svelte', () => ({
  default: (...args: unknown[]) => {
    roomPageSpy(...args);
    return null;
  },
}));
vi.mock('#lib/features/room/MergedRoomPage.svelte', () => ({
  default: (...args: unknown[]) => {
    mergedRoomPageSpy(...args);
    return null;
  },
}));
vi.mock('./ForumPage.svelte', () => ({
  default: (...args: unknown[]) => {
    forumPageSpy(...args);
    return null;
  },
}));

import { mergedRooms } from '#lib/rooms/merged-rooms.svelte.js';

import RoomOrForumPage from './RoomOrForumPage.svelte';

function room(overrides: Partial<RoomSummary>): RoomSummary {
  return {
    room_id: '!r:example.org',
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

beforeEach(() => {
  pageState.params = {};
  pageState.url.pathname = '/direct';
  roomsFixture.rooms = [];
  mergedRooms.replace({});
  roomPageSpy.mockClear();
  forumPageSpy.mockClear();
  mergedRoomPageSpy.mockClear();
  coreStub.commands.roomStateEvent.mockClear();
  gotoSpy.mockClear();
});

afterEach(() => {
  document.body.replaceChildren();
});

test('a known merge id routes to MergedRoomPage, with no fallback to RoomPage', async () => {
  const mergeId = mergedRooms.createMerge(
    'Jane Doe',
    ['!a:example.org', '!b:example.org'],
    '!a:example.org'
  );
  pageState.params = { roomId: mergeId };

  const instance = mount(RoomOrForumPage, { target: document.body });
  await tick();

  expect(mergedRoomPageSpy).toHaveBeenCalledTimes(1);
  const [, props] = mergedRoomPageSpy.mock.calls[0] as [unknown, { mergeId: string }];
  expect(props.mergeId).toBe(mergeId);
  expect(roomPageSpy).not.toHaveBeenCalled();
  expect(forumPageSpy).not.toHaveBeenCalled();

  await unmount(instance);
});

test('an unrecognized id falls through to the real-room path', async () => {
  pageState.params = { roomId: '!not-a-merge:example.org' };

  const instance = mount(RoomOrForumPage, { target: document.body });
  await tick();

  expect(mergedRoomPageSpy).not.toHaveBeenCalled();
  expect(roomPageSpy).toHaveBeenCalledTimes(1);

  await unmount(instance);
});

test('a joined real room (never a merge) still reaches the normal room path', async () => {
  roomsFixture.rooms = [room({ room_id: '!joined:example.org' })];
  pageState.params = { roomId: '!joined:example.org' };

  const instance = mount(RoomOrForumPage, { target: document.body });
  await tick();
  await tick(); // let the roomStateEvent probe's rejection settle checkedRoomId

  expect(mergedRoomPageSpy).not.toHaveBeenCalled();
  expect(roomPageSpy).toHaveBeenCalledTimes(1);
  expect(forumPageSpy).not.toHaveBeenCalled();

  await unmount(instance);
});

test('a merge id takes priority even if it happened to also resolve as joined', async () => {
  const mergeId = mergedRooms.createMerge(
    'Jane Doe',
    ['!a:example.org', '!b:example.org'],
    '!a:example.org'
  );
  roomsFixture.rooms = [room({ room_id: mergeId })];
  pageState.params = { roomId: mergeId };

  const instance = mount(RoomOrForumPage, { target: document.body });
  await tick();

  expect(mergedRoomPageSpy).toHaveBeenCalledTimes(1);
  expect(roomPageSpy).not.toHaveBeenCalled();

  await unmount(instance);
});

// --- Any deep-link/navigation attempt that would otherwise land on a
// hidden child room redirects to its merge instead, locking the
// send-target picker to that child.

test('a hidden merge child redirects to its merge, carrying which child it was', async () => {
  const mergeId = mergedRooms.createMerge(
    'Jane Doe',
    ['!a:example.org', '!b:example.org'],
    '!a:example.org'
  );
  pageState.params = { roomId: '!b:example.org' };
  pageState.url.pathname = '/direct';

  const instance = mount(RoomOrForumPage, { target: document.body });
  await tick();

  expect(gotoSpy).toHaveBeenCalledTimes(1);
  const [target] = gotoSpy.mock.calls[0] as [string];
  const expectedQuery = new URLSearchParams({ child: '!b:example.org' }).toString();
  expect(target).toBe(`/direct/${mergeId}?${expectedQuery}`);
  // Render neither page while the redirect is pending
  expect(roomPageSpy).not.toHaveBeenCalled();
  expect(mergedRoomPageSpy).not.toHaveBeenCalled();

  await unmount(instance);
});

test('opening a hidden merge child via its own space/folder is not redirected', async () => {
  mergedRooms.createMerge('Jane Doe', ['!a:example.org', '!b:example.org'], '!a:example.org');
  roomsFixture.rooms = [room({ room_id: '!b:example.org' })];
  pageState.params = { roomId: '!b:example.org' };
  pageState.url.pathname = '/space/!some-space:example.org/!b:example.org';

  const instance = mount(RoomOrForumPage, { target: document.body });
  await tick();
  await tick();

  expect(gotoSpy).not.toHaveBeenCalled();
  expect(roomPageSpy).toHaveBeenCalledTimes(1);
  expect(mergedRoomPageSpy).not.toHaveBeenCalled();

  await unmount(instance);
});

// --- A route left on a merge that dissolves moves to the room that took
// over its conversation.

async function settle(): Promise<void> {
  for (let index = 0; index < 5; index += 1) {
    await Promise.resolve();
    await tick();
  }
}

test('removing a child so the open merge auto-dissolves moves to the remaining child', async () => {
  roomsFixture.rooms = [
    room({ room_id: '!a:example.org', is_direct: true }),
    room({ room_id: '!b:example.org', is_direct: true }),
  ];
  const mergeId = mergedRooms.createMerge(
    'Jane Doe',
    ['!a:example.org', '!b:example.org'],
    '!a:example.org'
  );
  pageState.params = { roomId: mergeId };

  const instance = mount(RoomOrForumPage, { target: document.body });
  await tick();
  mergedRoomPageSpy.mockClear();

  mergedRooms.removeChild(mergeId, '!a:example.org');
  await settle();

  expect(gotoSpy).toHaveBeenCalledExactlyOnceWith('/direct/!b%3Aexample.org', {
    replaceState: true,
  });
  expect(roomPageSpy).not.toHaveBeenCalled();

  await unmount(instance);
});

test('dissolving the open merge moves to its primary child', async () => {
  roomsFixture.rooms = [
    room({ room_id: '!a:example.org', is_direct: true }),
    room({ room_id: '!b:example.org', is_direct: true }),
  ];
  const mergeId = mergedRooms.createMerge(
    'Jane Doe',
    ['!a:example.org', '!b:example.org'],
    '!b:example.org'
  );
  pageState.params = { roomId: mergeId };

  const instance = mount(RoomOrForumPage, { target: document.body });
  await tick();

  mergedRooms.dissolveMerge(mergeId);
  await settle();

  expect(gotoSpy).toHaveBeenCalledExactlyOnceWith('/direct/!b%3Aexample.org', {
    replaceState: true,
  });
  expect(roomPageSpy).not.toHaveBeenCalled();

  await unmount(instance);
});

test('a merge dissolved while another route is open leaves that route alone', async () => {
  const mergeId = mergedRooms.createMerge(
    'Jane Doe',
    ['!a:example.org', '!b:example.org'],
    '!a:example.org'
  );
  roomsFixture.rooms = [room({ room_id: '!c:example.org' })];
  pageState.params = { roomId: '!c:example.org' };

  const instance = mount(RoomOrForumPage, { target: document.body });
  await tick();

  mergedRooms.dissolveMerge(mergeId);
  await settle();

  expect(gotoSpy).not.toHaveBeenCalled();

  await unmount(instance);
});
