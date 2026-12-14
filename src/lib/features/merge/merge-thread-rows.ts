import type { SidebarThread } from '#lib/features/sidebar/thread-sidebar.svelte.js';
import {
  joinedMergeChildren,
  type MergeUnreadSource,
  type RoomLookup,
} from '#lib/rooms/merge-unread.js';

export type MergeThreadRow = SidebarThread & { roomId: string };

// Room ids of the merge's joined children, in child order.
export function joinedChildRoomIds(merge: MergeUnreadSource, byId: RoomLookup): string[] {
  return joinedMergeChildren(merge, byId).map((child) => child.room_id);
}

// Combines the thread rows of a merge's joined children into one list: pinned
// first, then newest activity first. Rows keep the room id of the child they
// belong to.
export function mergeThreadRows(
  childRoomIds: readonly string[],
  rowsFor: (roomId: string) => readonly SidebarThread[]
): MergeThreadRow[] {
  return childRoomIds
    .flatMap((roomId) => rowsFor(roomId).map((row) => ({ ...row, roomId })))
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.timestamp - a.timestamp);
}

// The discovery revision of a merge: one string that changes whenever the
// newest event of any joined child changes. Children without a latest event
// contribute an empty slot, so the revision still separates on their order.
export function mergeThreadRevision(merge: MergeUnreadSource, byId: RoomLookup): string {
  return joinedMergeChildren(merge, byId)
    .map((child) => child.latest_event?.event_id ?? '')
    .join('\n');
}
