import type { RoomListItemView } from '#src/generated/protocol';

import {
  joinedMergeChildren,
  type MergeUnreadSource,
  type RoomLookup,
} from '#lib/rooms/merge-unread.js';

/** The child whose last message the merge row previews: the joined child with
 * the newest `latest_event`, ties going to the earlier child, so the preview
 * and the row's sort timestamp never come from different children. `null`
 * when no joined child has a latest event to preview. */
export function mergePreviewRoom(
  merge: MergeUnreadSource,
  byId: RoomLookup
): RoomListItemView | null {
  let newest: RoomListItemView | null = null;
  let newestTimestamp = Number.NEGATIVE_INFINITY;
  for (const child of joinedMergeChildren(merge, byId)) {
    const event = child.latest_event;
    if (event === null) continue;
    const timestamp = event.timestamp ?? 0;
    if (newest === null || timestamp > newestTimestamp) {
      newest = child;
      newestTimestamp = timestamp;
    }
  }
  return newest;
}
