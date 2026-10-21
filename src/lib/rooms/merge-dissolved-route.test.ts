import { beforeEach, expect, test, vi } from 'vitest';

const pageStub = vi.hoisted(() => ({ params: {} as Record<string, string> }));
const gotoSpy = vi.hoisted(() => vi.fn((_url: string, _opts?: unknown) => Promise.resolve()));
const history = vi.hoisted(() => ({ settle: () => {}, settled: Promise.resolve() }));

vi.mock('$app/state', () => ({ page: pageStub }));
vi.mock('$app/navigation', () => ({ goto: gotoSpy }));
vi.mock('#lib/platform/overlay-back.svelte.js', () => ({
  overlayHistorySettled: () => history.settled,
}));

import { leaveDissolvedMerge } from './merge-dissolved-route.js';

beforeEach(() => {
  gotoSpy.mockClear();
  history.settled = new Promise((done) => {
    history.settle = done;
  });
});

test('moves off the dissolved merge only after closing overlays pop their history', async () => {
  pageStub.params = { roomId: 'merge1' };

  const leaving = leaveDissolvedMerge('merge1', '!b:example.org', () => []);
  await Promise.resolve();
  expect(gotoSpy).not.toHaveBeenCalled();

  history.settle();
  await leaving;

  expect(gotoSpy).toHaveBeenCalledExactlyOnceWith('/rooms/!b%3Aexample.org', {
    replace: true,
  });
});

test('stays put when the route already moved on while overlays closed', async () => {
  pageStub.params = { roomId: 'merge1' };

  const leaving = leaveDissolvedMerge('merge1', '!b:example.org', () => []);
  pageStub.params = { roomId: '!b:example.org' };
  history.settle();
  await leaving;

  expect(gotoSpy).not.toHaveBeenCalled();
});
