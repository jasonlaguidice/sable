import { beforeEach, expect, test, vi } from 'vitest';

import { createCoreClient } from '#lib/core/client.svelte.js';

import { MergeThreadUnread } from './merge-thread-unread.svelte';

// Stands in for the real `ThreadRoots`: `start` registers the instance under
// its room id so tests can seed `activity` the way a loaded room would, and
// `stop` records the room id it stopped serving.
const threadRoots = vi.hoisted(() => {
  const activity = new Map<string, Map<string, { fresh: boolean; replies: number }>>();
  const stopped: string[] = [];
  class ThreadRootsStub {
    activity = new Map<string, { fresh: boolean; replies: number }>();
    private roomId: string | null = null;
    start(roomId: string): void {
      this.roomId = roomId;
      activity.set(roomId, this.activity);
    }
    stop(): void {
      if (this.roomId !== null) stopped.push(this.roomId);
    }
  }
  return { ThreadRoots: ThreadRootsStub, activity, stopped };
});

vi.mock('#lib/rooms/thread-roots.svelte.js', () => ({ ThreadRoots: threadRoots.ThreadRoots }));

const roomA = '!a:example.org';
const roomB = '!b:example.org';

beforeEach(() => {
  threadRoots.activity.clear();
  threadRoots.stopped.length = 0;
});

function seed(roomId: string, rootIds: string[]): void {
  const activity = threadRoots.activity.get(roomId);
  if (activity === undefined) throw new Error(`no thread tracker started for ${roomId}`);
  for (const rootId of rootIds) activity.set(rootId, { fresh: true, replies: 1 });
}

test('the count sums the unread threads of every child room', () => {
  const unread = new MergeThreadUnread(createCoreClient());
  unread.sync([roomA, roomB]);
  seed(roomA, ['$root-a']);
  seed(roomB, ['$root-b1', '$root-b2']);
  expect(unread.count).toBe(3);
  unread.sync([roomB]);
  expect(threadRoots.stopped).toEqual([roomA]);
  expect(unread.count).toBe(2);
});

test('a child room that leaves the merge stops its tracker and leaves the count', () => {
  const unread = new MergeThreadUnread(createCoreClient());
  unread.sync([roomA, roomB]);
  seed(roomA, ['$root-a', '$root-a2']);
  seed(roomB, ['$root-b']);
  expect(unread.count).toBe(3);
  unread.sync([roomA]);
  expect(threadRoots.stopped).toEqual([roomB]);
  expect(unread.count).toBe(2);
});
