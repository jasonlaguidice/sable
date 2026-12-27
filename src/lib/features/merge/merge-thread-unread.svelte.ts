import { SvelteMap } from 'svelte/reactivity';

import type { CoreClient } from '#lib/core/client.svelte.js';
import { ThreadRoots } from '#lib/rooms/thread-roots.svelte.js';

/**
 * One `ThreadRoots` per child room of a merge. `sync` follows the merge's
 * current child set: a room that joins gets its own tracker, a room that
 * leaves loses it, so the merged page's threads button carries the unread
 * thread total for the whole conversation, not one room at a time.
 */
export class MergeThreadUnread {
  private readonly trackers = new SvelteMap<string, ThreadRoots>();

  constructor(private readonly core: CoreClient) {}

  sync(roomIds: readonly string[]): void {
    const removed = [...this.trackers.keys()].filter((roomId) => !roomIds.includes(roomId));
    for (const roomId of removed) {
      this.trackers.get(roomId)?.stop();
      this.trackers.delete(roomId);
    }
    for (const roomId of roomIds) {
      if (this.trackers.has(roomId)) continue;
      const tracker = new ThreadRoots(this.core, { lazyPreviews: true });
      this.trackers.set(roomId, tracker);
      void tracker.start(roomId);
    }
  }

  get count(): number {
    let total = 0;
    for (const tracker of this.trackers.values()) total += tracker.activity.size;
    return total;
  }

  stop(): void {
    for (const tracker of this.trackers.values()) tracker.stop();
    this.trackers.clear();
  }
}
