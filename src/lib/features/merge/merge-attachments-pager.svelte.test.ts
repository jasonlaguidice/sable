import { expect, test, vi } from 'vitest';

import type { RoomAttachmentView } from '#src/generated/protocol';

import { createCoreClient } from '#lib/core/client.svelte.js';
import { attachment, image } from '#lib/features/room/media/attachment-fixtures.js';

import { MergeAttachmentsPager } from './merge-attachments-pager.svelte';

interface Page {
  items: RoomAttachmentView[];
  next_batch: string | null;
}

async function settle(): Promise<void> {
  for (let step = 0; step < 4; step += 1) await Promise.resolve();
}

function at(eventId: string, timestamp: number): RoomAttachmentView {
  return attachment(eventId, image(eventId).content, timestamp);
}

function page(items: RoomAttachmentView[], next: string | null = null): Promise<Page> {
  return Promise.resolve({ items, next_batch: next });
}

// Answers each request by its room and cursor.
function setup(answer: (roomId: string, from: string | null) => Promise<Page>) {
  const core = createCoreClient();
  const request = vi
    .spyOn(core.rpc.rooms, 'attachments')
    .mockImplementation(({ room_id, from }) => answer(room_id, from ?? null));
  return { pager: new MergeAttachmentsPager(core, 'media'), request };
}

function ids(pager: MergeAttachmentsPager<'media'>): string[] {
  return pager.items.map((item) => item.event_id);
}

test('interleaves two children newest first and names each item room', async () => {
  const { pager } = setup((roomId) =>
    roomId === '!a' ? page([at('$a3', 30), at('$a1', 10)]) : page([at('$b4', 40), at('$b2', 20)])
  );

  expect(pager.loading).toBe(true);
  pager.sync(['!a', '!b']);
  await settle();

  expect(ids(pager)).toEqual(['$b4', '$a3', '$b2', '$a1']);
  expect(pager.items.map((item) => item.roomId)).toEqual(['!b', '!a', '!b', '!a']);
  expect(pager.loading).toBe(false);
  expect(pager.exhausted).toBe(true);
});

test('holds back older items until every child covers them, and only appends', async () => {
  const { pager, request } = setup((roomId, from) => {
    if (roomId === '!b') return page([at('$b4', 40), at('$b1', 10)]);
    return from === null ? page([at('$a5', 50), at('$a3', 30)], 'a2') : page([at('$a2', 20)]);
  });

  pager.sync(['!a', '!b']);
  await settle();
  const first = pager.items;
  expect(ids(pager)).toEqual(['$a5', '$b4', '$a3']);
  expect(pager.exhausted).toBe(false);

  request.mockClear();
  pager.loadMore();
  await settle();

  expect(request.mock.calls).toEqual([[{ room_id: '!a', kind: 'media', limit: 30, from: 'a2' }]]);
  expect(ids(pager)).toEqual(['$a5', '$b4', '$a3', '$a2', '$b1']);
  expect(pager.items.slice(0, first.length)).toEqual(first);
  expect(pager.exhausted).toBe(true);
});

test('an equal timestamp arriving later goes below the items already listed', async () => {
  const { pager } = setup((roomId, from) => {
    if (roomId === '!b') return page([at('$b', 10)]);
    return from === null ? page([at('$a2', 10)], 'a2') : page([at('$a1', 10)]);
  });

  pager.sync(['!a', '!b']);
  await settle();
  expect(ids(pager)).toEqual(['$a2', '$b']);

  pager.loadMore();
  await settle();
  expect(ids(pager)).toEqual(['$a2', '$b', '$a1']);
});

test('an exhausted child stops holding back the other one', async () => {
  const { pager } = setup((roomId, from) => {
    if (roomId === '!a') return page([at('$a', 50)]);
    return from === null ? page([at('$b2', 40)], 'b2') : page([at('$b1', 1)]);
  });

  pager.sync(['!a', '!b']);
  await settle();
  expect(ids(pager)).toEqual(['$a', '$b2']);
  expect(pager.exhausted).toBe(false);

  pager.loadMore();
  await settle();
  expect(ids(pager)).toEqual(['$a', '$b2', '$b1']);
  expect(pager.exhausted).toBe(true);
});

test('lists nothing past a child that has an empty page and more to come', async () => {
  const { pager } = setup((roomId, from) => {
    if (roomId === '!a') return page([at('$a', 10)]);
    return from === null ? page([], 'b2') : page([at('$b', 20)]);
  });

  pager.sync(['!a', '!b']);
  await settle();
  expect(ids(pager)).toEqual([]);

  pager.loadMore();
  await settle();
  expect(ids(pager)).toEqual(['$b', '$a']);
});

test('a failure keeps the list and a retry repeats only the failed request', async () => {
  let offline = true;
  const { pager, request } = setup((roomId, from) => {
    if (roomId === '!b') return page([at('$b', 40)]);
    if (from === null) return page([at('$a2', 50), at('$a1', 30)], 'a2');
    return offline ? Promise.reject(new Error('offline')) : page([at('$a0', 5)]);
  });

  pager.sync(['!a', '!b']);
  await settle();
  pager.loadMore();
  await settle();
  expect(pager.failed).toBe(true);
  expect(ids(pager)).toEqual(['$a2', '$b', '$a1']);

  offline = false;
  request.mockClear();
  pager.retry();
  await settle();

  expect(request.mock.calls).toEqual([[{ room_id: '!a', kind: 'media', limit: 30, from: 'a2' }]]);
  expect(pager.failed).toBe(false);
  expect(ids(pager)).toEqual(['$a2', '$b', '$a1', '$a0']);
});

test('a changed child list resets and ignores late responses', async () => {
  const late = Promise.withResolvers<Page>();
  const { pager, request } = setup((roomId) =>
    roomId === '!slow' ? late.promise : page([at(`$${roomId}`, 10)])
  );

  pager.sync(['!a', '!slow']);
  await settle();
  pager.sync(['!c']);
  late.resolve({ items: [at('$late', 99)], next_batch: null });
  await settle();

  expect(ids(pager)).toEqual(['$!c']);
  expect(pager.exhausted).toBe(true);

  request.mockClear();
  pager.sync(['!c']);
  expect(request).not.toHaveBeenCalled();
});
