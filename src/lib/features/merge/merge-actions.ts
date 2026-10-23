import type { RoomListItemView, Rpc } from '#src/generated/protocol';
import { goto } from '$app/navigation';
import { page } from '$app/state';
import { markRoomsRead, markRoomUnread } from '#lib/features/sidebar/nav-rooms.js';

import type { MergeUnreadSource } from '#lib/rooms/merge-unread.js';
import { mergedRooms, type Merge } from '#lib/rooms/merged-rooms.svelte.js';
import { roomSectionPath } from '#lib/rooms/permalink.js';
import { hasUnread, type UnreadCount } from '#lib/rooms/unread.js';

// Every child that currently resolves to a joined room, in the merge's
// child order.
export function mergeChildRooms(
  merge: Merge,
  rooms: readonly RoomListItemView[]
): RoomListItemView[] {
  const roomsById = new Map(
    rooms.filter((room) => room.state === 'joined').map((room) => [room.room_id, room])
  );
  return merge.children
    .map((child) => roomsById.get(child.roomId))
    .filter((room): room is RoomListItemView => room !== undefined);
}

// The joined child with the newest latest_event, the same timestamp the
// merge's sidebar row sorts by. Ties go to the earlier child.
export function mostRecentMergeChild(
  merge: Merge,
  rooms: readonly RoomListItemView[]
): RoomListItemView | null {
  let best: RoomListItemView | null = null;
  let bestTimestamp = -1;
  for (const room of mergeChildRooms(merge, rooms)) {
    const timestamp = room.latest_event?.timestamp ?? 0;
    if (timestamp > bestTimestamp) {
      best = room;
      bestTimestamp = timestamp;
    }
  }
  return best;
}

// Whether the merge counts as unread under the same rules as its sidebar
// row, with each child's and the merge's own notification mode applied.
export function mergeHasUnread(
  merge: MergeUnreadSource,
  unreadForMerge: (merge: MergeUnreadSource) => UnreadCount
): boolean {
  return hasUnread(unreadForMerge(merge));
}

export function markMergeRead(
  merge: Merge,
  rooms: readonly RoomListItemView[],
  timeline: Pick<Rpc['timeline'], 'markRead'>,
  privateReceipt = false
): void {
  markRoomsRead(mergeChildRooms(merge, rooms), timeline, privateReceipt);
}

export function markMergeUnread(
  merge: Merge,
  rooms: readonly RoomListItemView[],
  timeline: Pick<Rpc['timeline'], 'markUnread'>
): void {
  const target = mostRecentMergeChild(merge, rooms);
  if (target) markRoomUnread(target.room_id, timeline);
}

// Dissolves the merge and, when it is the conversation currently open,
// moves the view to its primary child so the route keeps pointing at a
// real room.
export async function dissolveMergeAndNavigate(
  mergeId: string,
  rooms: readonly RoomListItemView[]
): Promise<void> {
  const merge = mergedRooms.merges[mergeId] as Merge | undefined;
  if (merge === undefined) return;

  const viewing = page.params.roomId === mergeId;
  mergedRooms.dissolveMerge(mergeId);
  // eslint-disable-next-line svelte/no-navigation-without-resolve -- roomSectionPath() resolves the route itself
  if (viewing) await goto(roomSectionPath(rooms, merge.primary));
}
