// @vitest-environment happy-dom

import { render } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import type { RoomListItemView } from '#src/generated/protocol';

const state = vi.hoisted(() => ({ rooms: [] as RoomListItemView[] }));
const rendered = vi.hoisted(() => [] as string[]);

// `resolve` has to substitute the `[roomId]` segment the way the router
// does, so the redirects under test compare as plain hrefs.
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

import { page, visit } from '#lib/test-support/app-state.js';
import { goto } from '#lib/test-support/app-navigation.js';

vi.mock('#lib/i18n.js', () => import('#lib/test-support/i18n.js'));

vi.mock('#lib/core/context.js');

vi.mock('#lib/rooms/room-list.svelte.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useRoomList: () => state,
}));

// RoomOrForumPage only ever branches on these, so record which one renders.
vi.mock('#lib/features/room/MergedRoomPage.svelte', () => ({
  default: () => rendered.push('merged'),
}));
vi.mock('#lib/features/room/RoomPage.svelte', () => ({
  default: () => rendered.push('room'),
}));
vi.mock('./ForumPage.svelte', () => ({
  default: () => rendered.push('forum'),
}));
vi.mock('#lib/features/calendar/CalendarPage.svelte', () => ({
  default: () => rendered.push('calendar'),
}));

import { mergedRooms } from '#lib/rooms/merged-rooms.svelte.js';
import { withCounts } from '#lib/rooms/summary-fixtures.js';

import RoomOrForumPage from './RoomOrForumPage.svelte';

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
    latest_event: { timestamp: 1 } as RoomListItemView['latest_event'],
    ...overrides,
  });
}

async function settle(): Promise<void> {
  for (let index = 0; index < 5; index += 1) {
    await Promise.resolve();
    await tick();
  }
}

beforeEach(() => {
  state.rooms = [];
  rendered.length = 0;
  mergedRooms.replace({});
});

afterEach(() => {
  rendered.length = 0;
  goto.mockClear();
});

// A merge route has no real room behind it, so only the merge branch can
// render it; the room branches must never see a merge id.
test('a merge id opens the merged conversation instead of a one-room page', async () => {
  const mergeId = mergedRooms.createMerge(
    'Jane Doe',
    ['!a:example.org', '!b:example.org'],
    '!a:example.org'
  );

  visit(`/direct/${mergeId}`, { roomId: mergeId });
  const instance = render(RoomOrForumPage);
  await settle();

  expect(rendered).toEqual(['merged']);
  instance.unmount();
});

// A merge keeps its child rooms, only hiding them; navigating (or deep
// linking) to one has to land back on the merge, naming the child.
test('a hidden child room is redirected to its merge, naming the child', async () => {
  const mergeId = mergedRooms.createMerge(
    'Jane Doe',
    ['!a:example.org', '!b:example.org'],
    '!a:example.org'
  );

  visit('/direct/!b:example.org', { roomId: '!b:example.org' });
  const instance = render(RoomOrForumPage);
  await settle();

  expect(goto).toHaveBeenCalledOnce();
  expect(goto).toHaveBeenCalledWith(`/direct/${mergeId}?child=%21b%3Aexample.org`, {
    replace: true,
  });
  // Nothing renders while that redirect is pending: the child never flashes.
  expect(rendered).toEqual([]);
  instance.unmount();
});

// A thread link addressed to a hidden child keeps its thread across the
// redirect: the merge route reopens the thread through the thread params.
test('a hidden child with a thread redirects with the thread params', async () => {
  const mergeId = mergedRooms.createMerge(
    'Jane Doe',
    ['!a:example.org', '!b:example.org'],
    '!a:example.org'
  );

  visit('/direct/!b:example.org?thread=%24root%3Aexample.org', { roomId: '!b:example.org' });
  const instance = render(RoomOrForumPage);
  await settle();

  expect(goto).toHaveBeenCalledOnce();
  const [href] = goto.mock.calls[0];
  const url = new URL(href, 'http://localhost');
  expect(url.pathname).toBe(`/direct/${mergeId}`);
  const params = url.searchParams;
  expect(params.get('child')).toBe('!b:example.org');
  expect(params.get('thread')).toBe('$root:example.org');
  expect(params.get('threadRoom')).toBe('!b:example.org');
  // Nothing renders while that redirect is pending: the child never flashes.
  expect(rendered).toEqual([]);
  instance.unmount();
});

// An empty thread param redirects to exactly the same url as a child link
// without one: only a non-empty thread travels to the merge.
test('a hidden child with an empty thread param redirects to the plain merge url', async () => {
  const mergeId = mergedRooms.createMerge(
    'Jane Doe',
    ['!a:example.org', '!b:example.org'],
    '!a:example.org'
  );

  visit('/direct/!b:example.org?thread=', { roomId: '!b:example.org' });
  const instance = render(RoomOrForumPage);
  await settle();

  expect(goto).toHaveBeenCalledOnce();
  const [href] = goto.mock.calls[0];
  const params = new URL(href, 'http://localhost').searchParams;
  expect(params.get('child')).toBe('!b:example.org');
  expect(params.get('thread')).toBeNull();
  expect(params.get('threadRoom')).toBeNull();
  expect(href).toBe(`/direct/${mergeId}?child=%21b%3Aexample.org`);
  instance.unmount();
});

// A notification tap names the event it landed on through page state, and
// the redirect has to hand that id to the merged page.
test('a redirect from a notified child keeps carrying the notified event', async () => {
  const mergeId = mergedRooms.createMerge(
    'Jane Doe',
    ['!a:example.org', '!b:example.org'],
    '!a:example.org'
  );

  page.state.notified = '$ev1';
  visit('/direct/!b:example.org', { roomId: '!b:example.org' });
  const instance = render(RoomOrForumPage);
  await settle();

  expect(goto).toHaveBeenCalledOnce();
  expect(goto).toHaveBeenCalledWith(`/direct/${mergeId}?child=%21b%3Aexample.org`, {
    replace: true,
    state: { notified: '$ev1' },
  });
  instance.unmount();
});

// Only the notified event id travels with the redirect: an unnotified one
// hands over no page state at all.
test('a redirect without a notified event carries no event state', async () => {
  const mergeId = mergedRooms.createMerge(
    'Jane Doe',
    ['!a:example.org', '!b:example.org'],
    '!a:example.org'
  );

  page.state.overlay = 0;
  visit('/direct/!b:example.org', { roomId: '!b:example.org' });
  const instance = render(RoomOrForumPage);
  await settle();

  expect(goto).toHaveBeenCalledOnce();
  expect(goto).toHaveBeenCalledWith(`/direct/${mergeId}?child=%21b%3Aexample.org`, {
    replace: true,
  });
  instance.unmount();
});

// Spaces keep their own browsing routes: the merge only hides its children
// from the direct-message surfaces, so a /space/ route still opens the room.
test('a child room reached through a space route is not redirected', async () => {
  mergedRooms.createMerge('Jane Doe', ['!a:example.org', '!b:example.org'], '!a:example.org');
  state.rooms = [room({ room_id: '!b:example.org' })];

  visit('/space/!space:example.org/!b:example.org', {
    spaceId: '!space:example.org',
    roomId: '!b:example.org',
  });
  const instance = render(RoomOrForumPage);
  await settle();

  expect(goto).not.toHaveBeenCalled();
  expect(rendered).toEqual(['room']);
  instance.unmount();
});

// A dissolved merge hands its conversation to the child that stays behind,
// so a route still addressed by the merge id moves on to that room.
test('a route left on a dissolved merge moves to the child that took over', async () => {
  state.rooms = [room({ room_id: '!a:example.org' }), room({ room_id: '!b:example.org' })];
  const mergeId = mergedRooms.createMerge(
    'Jane Doe',
    ['!a:example.org', '!b:example.org'],
    '!a:example.org'
  );

  visit(`/direct/${mergeId}`, { roomId: mergeId });
  const instance = render(RoomOrForumPage);
  await settle();
  rendered.length = 0;
  goto.mockClear();

  mergedRooms.removeChild(mergeId, '!a:example.org');
  await settle();

  expect(goto).toHaveBeenCalledExactlyOnceWith('/direct/!b%3Aexample.org', { replace: true });
  expect(rendered).toEqual([]);
  instance.unmount();
});
