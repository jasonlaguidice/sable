import type { RoomListItemView } from '#src/generated/protocol';

import { mergeIdForChildRoom, type Merge } from './merged-rooms.svelte.js';
import type { RoomUnread } from './unread.js';

// The account-wide mention count shown in the window title. A room muted by
// its own notification mode or by the merge it belongs to adds nothing.
export function mentionCount(
  rooms: readonly RoomListItemView[],
  notificationsFor: RoomUnread,
  merges: Record<string, Merge>
): number {
  return rooms
    .filter((room) => room.state === 'joined' && room.room_kind !== 'space')
    .reduce((total, room) => {
      const mergeId = mergeIdForChildRoom(merges, room.room_id);
      if (mergeId !== null && merges[mergeId].notifications === 'mute') return total;
      return total + notificationsFor(room).highlight;
    }, 0);
}
