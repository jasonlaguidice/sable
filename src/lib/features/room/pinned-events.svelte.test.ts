import { expect, test, vi } from 'vitest';

import { PinnedEvents } from './pinned-events.svelte.js';

function fakeCore(
  pinnedEvents: (roomId: string) => Promise<string[]> = () => Promise.resolve([]),
  setPinned: (roomId: string, eventId: string, pinned: boolean) => Promise<string[]> = () =>
    Promise.resolve([])
) {
  return { pinnedEvents, setPinned };
}

test('one load answers for every event in the room', async () => {
  const pinnedEvents = vi.fn(() => Promise.resolve(['$a', '$b']));
  const pins = new PinnedEvents(fakeCore(pinnedEvents));

  await pins.load('!room:example.org');

  expect(pinnedEvents).toHaveBeenCalledTimes(1);
  expect(pins.has('$a')).toBe(true);
  expect(pins.has('$b')).toBe(true);
  expect(pins.has('$c')).toBe(false);
  expect(pins.has(null)).toBe(false);
});

test('toggling updates the shared set without another fetch', async () => {
  const pinnedEvents = vi.fn(() => Promise.resolve(['$a']));
  const setPinned = vi.fn(() => Promise.resolve(['$a', '$b']));
  const pins = new PinnedEvents(fakeCore(pinnedEvents, setPinned));

  await pins.load('!room:example.org');
  await pins.toggle('!room:example.org', '$b');

  expect(setPinned).toHaveBeenCalledWith('!room:example.org', '$b', true);
  expect(pins.has('$b')).toBe(true);
  expect(pinnedEvents).toHaveBeenCalledTimes(1);
});

test('unpinning passes the current state through', async () => {
  const setPinned = vi.fn(() => Promise.resolve<string[]>([]));
  const pins = new PinnedEvents(
    fakeCore(
      vi.fn(() => Promise.resolve(['$a'])),
      setPinned
    )
  );

  await pins.load('!room:example.org');
  await pins.toggle('!room:example.org', '$a');

  expect(setPinned).toHaveBeenCalledWith('!room:example.org', '$a', false);
  expect(pins.has('$a')).toBe(false);
});

test('a slow load for the previous room cannot overwrite the current one', async () => {
  let release: (ids: string[]) => void = () => {};
  const pinnedEvents = vi
    .fn()
    .mockImplementationOnce(() => new Promise<string[]>((resolve) => (release = resolve)))
    .mockImplementationOnce(() => Promise.resolve(['$new']));
  const pins = new PinnedEvents(fakeCore(pinnedEvents));

  const stale = pins.load('!old:example.org');
  await pins.load('!new:example.org');
  release(['$old']);
  await stale;

  expect(pins.has('$new')).toBe(true);
  expect(pins.has('$old')).toBe(false);
});

test('a slow toggle for the previous room cannot overwrite the current one', async () => {
  let release: (ids: string[]) => void = () => {};
  const setPinned = vi.fn(() => new Promise<string[]>((resolve) => (release = resolve)));
  const pins = new PinnedEvents(
    fakeCore(
      vi.fn(() => Promise.resolve(['$new'])),
      setPinned
    )
  );

  const stale = pins.toggle('!old:example.org', '$old');
  await pins.load('!new:example.org');
  release(['$old']);
  await stale;

  expect(pins.has('$new')).toBe(true);
  expect(pins.has('$old')).toBe(false);
});

test('a failed load leaves the set intact rather than clearing it', async () => {
  const pinnedEvents = vi
    .fn()
    .mockImplementationOnce(() => Promise.resolve(['$a']))
    .mockImplementationOnce(() => Promise.reject(new Error('offline')));
  const pins = new PinnedEvents(fakeCore(pinnedEvents));

  await pins.load('!room:example.org');
  await pins.load('!room:example.org');

  expect(pins.has('$a')).toBe(true);
});

test('loadMany unions pinned ids across every given room', async () => {
  const pinnedEvents = vi.fn((roomId: string) =>
    Promise.resolve(roomId === '!a:example.org' ? ['$a1', '$a2'] : ['$b1'])
  );
  const pins = new PinnedEvents(fakeCore(pinnedEvents));

  await pins.loadMany(['!a:example.org', '!b:example.org']);

  expect(pinnedEvents).toHaveBeenCalledTimes(2);
  expect(pins.has('$a1')).toBe(true);
  expect(pins.has('$a2')).toBe(true);
  expect(pins.has('$b1')).toBe(true);
});

test('one room failing to load does not drop the others already loaded', async () => {
  const pinnedEvents = vi.fn((roomId: string) =>
    roomId === '!a:example.org' ? Promise.resolve(['$a1']) : Promise.reject(new Error('offline'))
  );
  const pins = new PinnedEvents(fakeCore(pinnedEvents));

  await pins.loadMany(['!a:example.org', '!b:example.org']);

  expect(pins.has('$a1')).toBe(true);
});

test('toggling one loaded room does not clobber another loaded room', async () => {
  const pinnedEvents = vi.fn((roomId: string) =>
    Promise.resolve(roomId === '!a:example.org' ? ['$a1'] : ['$b1'])
  );
  const setPinned = vi.fn(() => Promise.resolve(['$a1', '$a2']));
  const pins = new PinnedEvents(fakeCore(pinnedEvents, setPinned));

  await pins.loadMany(['!a:example.org', '!b:example.org']);
  await pins.toggle('!a:example.org', '$a2');

  expect(pins.has('$a1')).toBe(true);
  expect(pins.has('$a2')).toBe(true);
  // The room this toggle didn't touch keeps its own contribution.
  expect(pins.has('$b1')).toBe(true);
});

test('toggling a room that is not currently loaded is a no-op on the shared set', async () => {
  const pinnedEvents = vi.fn(() => Promise.resolve(['$a1']));
  const setPinned = vi.fn(() => Promise.resolve(['$x']));
  const pins = new PinnedEvents(fakeCore(pinnedEvents, setPinned));

  await pins.loadMany(['!a:example.org']);
  await pins.toggle('!not-loaded:example.org', '$x');

  expect(pins.has('$x')).toBe(false);
  expect(pins.has('$a1')).toBe(true);
});

test('shrinking the loaded set drops the removed room immediately, before refetching', async () => {
  const pinnedEvents = vi.fn((roomId: string) =>
    Promise.resolve(roomId === '!a:example.org' ? ['$a1'] : ['$b1'])
  );
  const pins = new PinnedEvents(fakeCore(pinnedEvents));

  await pins.loadMany(['!a:example.org', '!b:example.org']);
  expect(pins.has('$b1')).toBe(true);

  await pins.loadMany(['!a:example.org']);

  expect(pins.has('$a1')).toBe(true);
  expect(pins.has('$b1')).toBe(false);
});

test('reloading the same room set (different order) refreshes without dropping state', async () => {
  const pinnedEvents = vi.fn(() => Promise.resolve(['$a1']));
  const pins = new PinnedEvents(fakeCore(pinnedEvents));

  await pins.loadMany(['!a:example.org', '!b:example.org']);
  await pins.loadMany(['!b:example.org', '!a:example.org']);

  expect(pinnedEvents).toHaveBeenCalledTimes(4);
  expect(pins.has('$a1')).toBe(true);
});
