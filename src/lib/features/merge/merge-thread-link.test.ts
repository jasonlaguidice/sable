import { expect, test, vi } from 'vitest';

vi.mock('$app/navigation', () => ({ goto: vi.fn(() => Promise.resolve()) }));
vi.mock('$app/state', () => ({ page: { params: {}, url: { pathname: '/' }, state: {} } }));

import {
  THREAD_PARAM,
  THREAD_ROOM_PARAM,
  clearMergeThreadParams,
  mergeThreadHref,
  parseMergeThreadTarget,
} from './merge-thread-link.js';

const CHILD_ROOMS = ['!a:example.org', '!c/d:example.org'];

function paramsOf(href: string): URLSearchParams {
  return new URL(href, 'http://localhost').searchParams;
}

test('mergeThreadHref encodes the root event and room ids', () => {
  const href = mergeThreadHref('merge1', {
    rootEventId: '$4t3$r00t!x:example.org',
    roomId: '!c/d:example.org',
  });

  expect(href).toBe(
    '/direct/merge1?thread=%244t3%24r00t!x%3Aexample.org&threadRoom=!c%2Fd%3Aexample.org'
  );
});

test('an href round-trips through parseMergeThreadTarget', () => {
  const target = { rootEventId: '$4t3$r00t!x:example.org', roomId: '!c/d:example.org' };

  const parsed = parseMergeThreadTarget(paramsOf(mergeThreadHref('merge1', target)), CHILD_ROOMS);

  expect(parsed).toEqual(target);
});

test('a thread param without threadRoom is ignored', () => {
  const params = new URLSearchParams({ [THREAD_PARAM]: '$root:example.org' });

  expect(parseMergeThreadTarget(params, CHILD_ROOMS)).toBeNull();
});

test('a threadRoom that is not a child room is ignored', () => {
  const params = new URLSearchParams({
    [THREAD_PARAM]: '$root:example.org',
    [THREAD_ROOM_PARAM]: '!z:example.org',
  });

  expect(parseMergeThreadTarget(params, CHILD_ROOMS)).toBeNull();
});

test('empty thread params are ignored', () => {
  const emptyRoom = new URLSearchParams({
    [THREAD_PARAM]: '$root:example.org',
    [THREAD_ROOM_PARAM]: '',
  });
  const emptyRoot = new URLSearchParams({
    [THREAD_PARAM]: '',
    [THREAD_ROOM_PARAM]: '!a:example.org',
  });

  expect(parseMergeThreadTarget(emptyRoom, CHILD_ROOMS)).toBeNull();
  expect(parseMergeThreadTarget(emptyRoot, CHILD_ROOMS)).toBeNull();
});

test('clearMergeThreadParams removes only the thread params', () => {
  const url = new URL(
    'http://localhost/direct/merge1?thread=$root&threadRoom=!a:example.org&child=!b&event=$e&m=1'
  );

  clearMergeThreadParams(url);

  const remaining = url.searchParams;
  expect(remaining.has(THREAD_PARAM)).toBe(false);
  expect(remaining.has(THREAD_ROOM_PARAM)).toBe(false);
  expect(remaining.get('child')).toBe('!b');
  expect(remaining.get('event')).toBe('$e');
  expect(remaining.get('m')).toBe('1');
});

test('clearMergeThreadParams on a URL without the params changes nothing', () => {
  const url = new URL('http://localhost/direct/merge1?child=!a&event=$e');
  const before = url.searchParams.toString();

  clearMergeThreadParams(url);

  expect(url.searchParams.toString()).toBe(before);
});
