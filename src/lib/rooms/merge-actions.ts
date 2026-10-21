import type { RoomSummary } from '#src/generated/protocol';
import { goto } from '$app/navigation';
import { page } from '$app/state';
import type { CoreCommands } from '#lib/core/commands.svelte.js';
import { markRoomsRead, markRoomUnread } from '#lib/features/sidebar/nav-rooms.js';

import type { MergeUnreadSource } from './merge-unread.js';
import { mergedRooms, type Merge } from './merged-rooms.svelte.js';
import { roomSectionPath } from './permalink.js';
import type { UnreadCount } from './spaces.js';
import { hasUnread } from './unread.js';

// Every child that currently resolves to a joined room, in the merge's
// child order.
export function mergeChildRooms(merge: Merge, rooms: readonly RoomSummary[]): RoomSummary[] {
  const roomsById = new Map(
    rooms.filter((room) => room.state === 'joined').map((room) => [room.room_id, room])
  );
  return merge.children
    .map((child) => roomsById.get(child.roomId))
    .filter((room): room is RoomSummary => room !== undefined);
}

// The joined child with the newest latest_event, the same timestamp the
// merge's sidebar row sorts by. Ties go to the earlier child.
export function mostRecentMergeChild(
  merge: Merge,
  rooms: readonly RoomSummary[]
): RoomSummary | null {
  let best: RoomSummary | null = null;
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
  rooms: readonly RoomSummary[],
  commands: Pick<CoreCommands, 'markRead'>,
  privateReceipt = false
): void {
  markRoomsRead(mergeChildRooms(merge, rooms), commands, privateReceipt);
}

export function markMergeUnread(
  merge: Merge,
  rooms: readonly RoomSummary[],
  commands: Pick<CoreCommands, 'markUnread'>
): void {
  const target = mostRecentMergeChild(merge, rooms);
  if (target) markRoomUnread(target.room_id, commands);
}

// Dissolves the merge and, when it is the conversation currently open,
// moves the view to its primary child so the route keeps pointing at a
// real room.
export async function dissolveMergeAndNavigate(
  mergeId: string,
  rooms: readonly RoomSummary[]
): Promise<void> {
  const merge = mergedRooms.merges[mergeId] as Merge | undefined;
  if (merge === undefined) return;

  const viewing = page.params.roomId === mergeId;
  mergedRooms.dissolveMerge(mergeId);
  if (viewing) await goto(roomSectionPath(rooms, merge.primary));
}
