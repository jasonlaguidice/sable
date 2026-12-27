import { createContext } from 'svelte';

import type { RoomAttachmentKind } from '#src/generated/protocol';

import type { CoreClient } from '#lib/core/client.svelte.js';
import type { RoomAttachmentsPager } from '#lib/features/room/media/room-attachments-pager.svelte.js';

import { MergeAttachmentsPager, type MergedAttachment } from './merge-attachments-pager.svelte.js';

// The paging surface a feed component drives on one newest-first attachment list,
// shared by a single room's own pager (`sync` takes that room) and a merged pager
// (`sync` takes the child rooms the feed pages across).
export type AttachmentsPagerLike<K extends RoomAttachmentKind> = Pick<
  RoomAttachmentsPager<K>,
  'kind' | 'items' | 'loading' | 'failed' | 'exhausted' | 'sync' | 'loadMore' | 'retry' | 'dispose'
>;

// The attachment lists of one merged panel and the child room each listed
// attachment came from. A jump reads this after its own list is gone with the
// closed panel, so the recorded child rooms of a listing outlive the pagers
// holding it; the next panel session starts from a new listing.
export class MergedAttachmentsFeed {
  // Event id to child room id, for every listing this feed has held.
  #rooms = new Map<string, string>();

  // The live child rooms of the merge this feed lists across.
  childRoomIds: () => readonly string[];

  constructor(childRoomIds: () => readonly string[]) {
    this.childRoomIds = childRoomIds;
  }

  // Notes the child rooms of a new version of one of the lists. Events that
  // re-enter a listing keep the room that first listed them.
  record(items: readonly MergedAttachment<RoomAttachmentKind>[]): void {
    for (const item of items) this.#rooms.set(item.event_id, item.roomId);
  }

  // The child room an attachment was listed in, or undefined where this feed
  // has never listed it.
  roomOf(eventId: string): string | undefined {
    return this.#rooms.get(eventId);
  }
}

// The merged panel's attachment feed, and nothing outside one.
const [useMergedAttachments, setMergedAttachments, hasMergedAttachments] =
  createContext<MergedAttachmentsFeed>();

// Starts the feed of one merged panel on the context and returns it, so the
// page can still ask it which child room listed an event after the panel is
// closed and its pagers are disposed.
export function provideMergedAttachments(
  childRoomIds: () => readonly string[]
): MergedAttachmentsFeed {
  const feed = new MergedAttachmentsFeed(childRoomIds);
  setMergedAttachments(feed);
  return feed;
}

// The paging source for one attachment kind: outside a merged panel this is
// undefined and the feed builds its own single-room pager; inside one, a new
// `MergeAttachmentsPager` whose getters delegate to the merged list, whose
// `sync` ignores the one-room argument and re-reads the child rooms instead so
// a feed's pagination effect re-runs when the children change, and whose list
// passes through to the panel's feed as it grows and rebuilds, keeping the
// feed's event-to-room record current while the feed can still list. Every
// call gets its own pager because the receiving view disposes the one it holds.
export function mergedAttachmentsPager<K extends RoomAttachmentKind>(
  core: CoreClient,
  kind: K
): AttachmentsPagerLike<K> | undefined {
  if (!hasMergedAttachments()) return undefined;
  const feed = useMergedAttachments();
  const merged = new MergeAttachmentsPager(core, kind);
  let listed: readonly MergedAttachment<K>[] = [];
  return {
    kind,
    get items() {
      const items = merged.items;
      if (items !== listed) {
        listed = items;
        feed.record(items);
      }
      return items;
    },
    get loading() {
      return merged.loading;
    },
    get failed() {
      return merged.failed;
    },
    get exhausted() {
      return merged.exhausted;
    },
    sync(_roomId: string): void {
      merged.sync(feed.childRoomIds());
    },
    loadMore(): void {
      merged.loadMore();
    },
    retry(): void {
      merged.retry();
    },
    dispose(): void {
      merged.dispose();
    },
  };
}
