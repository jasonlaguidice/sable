// @vitest-environment happy-dom

import { render } from '@testing-library/svelte';
import { mount, tick, unmount, type Component } from 'svelte';
import { afterEach, expect, test, vi } from 'vitest';

vi.mock('#lib/core/context.js');

import type { RoomAttachmentView } from '#src/generated/protocol';

import { core } from '#lib/core/__mocks__/context.js';
import { useCoreClient } from '#lib/core/context.js';
import { attachment, image } from '#lib/features/room/media/attachment-fixtures.js';
import RoomMediaAttachments from '#lib/features/room/media/RoomMediaAttachments.svelte';
import { reactiveToggle } from '#lib/test-support/toggle.svelte.js';
import WithTooltips from '#lib/test-support/WithTooltips.test.svelte';

import InitializeHarness from './InitializeHarness.test.svelte';
import {
  mergedAttachmentsPager,
  provideMergedAttachments,
  type AttachmentsPagerLike,
  type MergedAttachmentsFeed,
} from './merge-attachments-source';

const roomAttachments = vi.fn();
Object.assign(core.rpc.rooms, { attachments: roomAttachments });

afterEach(() => {
  roomAttachments.mockReset();
});

async function settle(): Promise<void> {
  for (let step = 0; step < 4; step += 1) await Promise.resolve();
}

function at(eventId: string, timestamp: number): RoomAttachmentView {
  return attachment(eventId, image(eventId).content, timestamp);
}

// Runs `init` as a component's initialization, where context is available.
function initialize(init: () => void): void {
  const instance = mount(InitializeHarness, {
    target: document.createElement('div'),
    props: { init },
  });
  void unmount(instance);
}

test('there is no merged pager outside a merged panel', () => {
  let pager: AttachmentsPagerLike<'media'> | undefined;
  let ran = false;
  initialize(() => {
    pager = mergedAttachmentsPager(useCoreClient(), 'media');
    ran = true;
  });

  expect(ran).toBe(true);
  expect(pager).toBeUndefined();
});

test('each call returns its own pager, and disposing one leaves the other listing', async () => {
  roomAttachments.mockImplementation(({ room_id }: { room_id: string }) =>
    Promise.resolve({
      items: [room_id === '!a' ? at('$a', 10) : at('$b', 20)],
      next_batch: null,
    })
  );
  const pagers: AttachmentsPagerLike<'media'>[] = [];
  initialize(() => {
    provideMergedAttachments(() => ['!a', '!b']);
    for (let index = 0; index < 2; index += 1) {
      const pager = mergedAttachmentsPager(useCoreClient(), 'media');
      if (pager) pagers.push(pager);
    }
  });
  const [first, second] = pagers;
  expect(second).not.toBe(first);
  expect(first.kind).toBe('media');

  first.sync('!a');
  second.sync('!a');
  await settle();
  first.dispose();

  expect(first.items).toEqual([]);
  expect(second.items.map((item) => item.event_id)).toEqual(['$b', '$a']);
  expect(second.exhausted).toBe(true);
  expect(second.loading).toBe(false);
  expect(second.failed).toBe(false);
});

test('loadMore and retry reach the child rooms', async () => {
  roomAttachments
    .mockResolvedValueOnce({ items: [at('$a2', 20)], next_batch: 'older' })
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ items: [at('$a1', 10)], next_batch: null });
  let pager: AttachmentsPagerLike<'media'> | undefined;
  initialize(() => {
    provideMergedAttachments(() => ['!a']);
    pager = mergedAttachmentsPager(useCoreClient(), 'media');
  });
  if (!pager) throw new Error('no merged pager');

  pager.sync('!a');
  await settle();
  pager.loadMore();
  await settle();
  expect(pager.failed).toBe(true);

  pager.retry();
  await settle();

  expect(roomAttachments).toHaveBeenLastCalledWith({
    room_id: '!a',
    kind: 'media',
    limit: 30,
    from: 'older',
  });
  expect(pager.items.map((item) => item.event_id)).toEqual(['$a2', '$a1']);
  expect(pager.exhausted).toBe(true);
});

test('an upstream view pages every child and follows a change of children', async () => {
  roomAttachments.mockImplementation(({ room_id }: { room_id: string }) =>
    Promise.resolve({
      items: [room_id === '!a' ? at('$a', 10) : at('$b', 20)],
      next_batch: null,
    })
  );
  const bothChildren = reactiveToggle();
  const MergedMedia: typeof RoomMediaAttachments = (internals, props) => {
    provideMergedAttachments(() => (bothChildren.on ? ['!a', '!b'] : ['!a']));
    return RoomMediaAttachments(internals, props);
  };
  render(WithTooltips, {
    props: {
      component: MergedMedia as Component<never>,
      props: { roomId: '!a', members: [], onJump: vi.fn() },
    },
  });
  const rooms = () =>
    roomAttachments.mock.calls.map(([params]) => (params as { room_id: string }).room_id);
  const tiles = () => document.querySelectorAll('.media-tile').length;

  await vi.waitFor(() => {
    expect(tiles()).toBe(2);
  });
  expect(rooms()).toEqual(['!a', '!b']);

  roomAttachments.mockClear();
  bothChildren.on = false;
  await tick();

  await vi.waitFor(() => {
    expect(tiles()).toBe(1);
  });
  expect(rooms()).toEqual(['!a']);
});

test('the feed names the listing room of an event after its pagers are disposed', async () => {
  roomAttachments.mockImplementation(({ room_id }: { room_id: string }) =>
    Promise.resolve({
      items: [room_id === '!a' ? at('$a', 10) : at('$b', 20)],
      next_batch: null,
    })
  );
  let feed: MergedAttachmentsFeed | undefined;
  let pager: AttachmentsPagerLike<'media'> | undefined;
  initialize(() => {
    feed = provideMergedAttachments(() => ['!a', '!b']);
    pager = mergedAttachmentsPager(useCoreClient(), 'media');
  });
  if (!feed || !pager) throw new Error('no merged feed');

  pager.sync('!a');
  await settle();
  expect(pager.items.map((item) => item.event_id)).toEqual(['$b', '$a']);
  expect(feed.roomOf('$a')).toBe('!a');
  expect(feed.roomOf('$b')).toBe('!b');

  // A jump fired after the panel closed arrives once its pagers are disposed
  // and their lists are gone; the feed keeps answering for the page.
  pager.dispose();
  expect(pager.items).toEqual([]);
  expect(feed.roomOf('$a')).toBe('!a');
  expect(feed.roomOf('$gone')).toBeUndefined();
});
