import { afterEach, expect, test, vi } from 'vitest';

import { PinnedEvents, type PinnedEventCommands } from './pinned-events.svelte.js';

const A = '!a:example.org';
const B = '!b:example.org';

/** A merged conversation reads its pins from every room it merges, not just one. */
function pinsWith(
  pinnedEvents: PinnedEventCommands['pinnedEvents'] = vi.fn(() => Promise.resolve<string[]>([])),
  setPinned: PinnedEventCommands['setPinned'] = vi.fn(() => Promise.resolve<string[]>([]))
): PinnedEvents {
  const commands: PinnedEventCommands = { pinnedEvents, setPinned };
  return new PinnedEvents(commands);
}

afterEach(() => {
  vi.restoreAllMocks();
});

test('one load answers for every room the conversation merges', async () => {
  const pinnedEvents = vi.fn(({ room_id }: { room_id: string }) =>
    Promise.resolve(room_id === A ? ['$a1', '$a2'] : ['$b1'])
  );
  const pins = pinsWith(pinnedEvents);

  await pins.loadMany([A, B]);

  expect(pinnedEvents).toHaveBeenCalledTimes(2);
  expect(pins.has('$a1')).toBe(true);
  expect(pins.has('$a2')).toBe(true);
  expect(pins.has('$b1')).toBe(true);
  expect(pins.has('$c1')).toBe(false);
});

test('a room that cannot answer keeps the pins the others already had', async () => {
  const pinnedEvents = vi.fn(({ room_id }: { room_id: string }) =>
    room_id === A ? Promise.reject(new Error('offline')) : Promise.resolve<string[]>(['$b1'])
  );
  const pins = pinsWith(pinnedEvents);
  const warned = vi.spyOn(console, 'warn').mockImplementation(() => {});

  await pins.loadMany([A, B]);

  expect(pins.has('$b1')).toBe(true);
  expect(warned).toHaveBeenCalledTimes(1);
});

test('a toggle in one room leaves the other merged rooms alone', async () => {
  const pinnedEvents = vi.fn(({ room_id }: { room_id: string }) =>
    Promise.resolve(room_id === A ? ['$a1'] : ['$b1'])
  );
  const setPinned = vi.fn(() => Promise.resolve(['$a1', '$a2']));
  const pins = pinsWith(pinnedEvents, setPinned);

  await pins.loadMany([A, B]);
  await pins.toggle(A, '$a2');

  expect(pins.has('$a1')).toBe(true);
  expect(pins.has('$a2')).toBe(true);
  // The room this toggle never touched keeps its own contribution.
  expect(pins.has('$b1')).toBe(true);
});

test('a room the conversation drops stops contributing its pins', async () => {
  const pinnedEvents = vi.fn(({ room_id }: { room_id: string }) =>
    Promise.resolve(room_id === A ? ['$a1'] : ['$b1'])
  );
  const pins = pinsWith(pinnedEvents);

  await pins.loadMany([A, B]);
  expect(pins.has('$b1')).toBe(true);

  await pins.loadMany([A]);

  // B left the merged set, so its pin is gone rather than left behind stale.
  expect(pins.has('$b1')).toBe(false);
  expect(pins.has('$a1')).toBe(true);
});

test('a room refilled from a payload joins the shared set without a fetch', () => {
  const pinnedEvents = vi.fn(() => Promise.resolve(['$a1']));
  const pins = pinsWith(pinnedEvents);

  pins.set(A, ['$a1']);
  pins.set(B, ['$b1']);

  expect(pinnedEvents).not.toHaveBeenCalled();
  expect(pins.has('$a1')).toBe(true);
  expect(pins.has('$b1')).toBe(true);

  pins.set(B, []);

  expect(pins.has('$b1')).toBe(false);
  expect(pins.has('$a1')).toBe(true);
});
