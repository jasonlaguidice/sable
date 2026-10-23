import type { RoomListItemView, SpaceChildEdge } from '#src/generated/protocol';
import { isActiveSpace } from '#lib/features/sidebar/nav-rooms.js';

import type { MergeChild } from '#lib/rooms/merged-rooms.svelte.js';

// Manual per-child override, then the icon of whichever joined space the
// child sits in. Returns null when neither resolves. Callers render a
// generic ArrowsMergeIcon glyph in that case.
//
// Returns just the icon URL, not a bundled badge of other per-child data
// (name, encryption...). Kept narrow so both the source badge and the
// send-target picker can reuse it as-is.
export function resolveMergeChildIcon(
  child: Pick<MergeChild, 'roomId' | 'icon'>,
  rooms: readonly RoomListItemView[]
): string | null {
  if (child.icon) return child.icon;
  return findParentSpaceAvatar(child.roomId, rooms);
}

// RoomListItemView only lists its own children, not the parent's id, so this
// has to search every space's own space_children. First match wins if more
// than one space claims the same room.
function findParentSpaceAvatar(
  roomId: string,
  rooms: readonly RoomListItemView[]
): string | null {
  for (const room of rooms) {
    if (!isActiveSpace(room)) continue;
    if (room.space_children.some((child: SpaceChildEdge) => child.room_id === roomId)) {
      return room.avatar_url;
    }
  }
  return null;
}
