import {
  joinedMergeChildren,
  type MergeUnreadSource,
  type RoomLookup,
} from '#lib/rooms/merge-unread.js';
import type { UnreadDot } from '#lib/rooms/quiet-rooms.svelte.js';

/** What a merge shows as its unread-dot state: the one state its joined
 * children share, or `mixed` when they disagree or no child is joined, which
 * is why it stays unchecked and the dot stays visible. */
export type MergeUnreadDot = UnreadDot | 'mixed';

/** A merge's unread-dot state is the state its joined children agree on.
 * `dotOf` reads one child's state the way a plain row reads its own room's. */
export function mergeUnreadDot(
  merge: MergeUnreadSource,
  byId: RoomLookup,
  dotOf: (roomId: string) => UnreadDot
): MergeUnreadDot {
  const children = joinedMergeChildren(merge, byId);
  if (children.length === 0) return 'mixed';

  const [first, ...rest] = children;
  const dot = dotOf(first.room_id);
  return rest.every((room) => dotOf(room.room_id) === dot) ? dot : 'mixed';
}

/** Whether a merge row keeps its dot hidden: true only while every joined
 * child hides its own. With no joined child there is nothing to agree on. */
export function mergeDotHidden(
  merge: MergeUnreadSource,
  byId: RoomLookup,
  dotOf: (roomId: string) => UnreadDot
): boolean {
  return mergeUnreadDot(merge, byId, dotOf) === 'hide';
}

/** Points every child of the merge at one dot, joined or not: a child's dot
 * state survives its absence from the room list, so rejoining it would
 * otherwise undo the merge's choice. */
export function setMergeUnreadDot(
  childRoomIds: readonly string[],
  dot: UnreadDot,
  setDot: (roomId: string, dot: UnreadDot) => void
): void {
  for (const roomId of childRoomIds) {
    setDot(roomId, dot);
  }
}
