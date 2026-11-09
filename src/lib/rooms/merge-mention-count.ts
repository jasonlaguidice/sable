import type { RoomListItemView } from '#src/generated/protocol';

import type { RoomUnread } from './unread.js';

// The account-wide mention count shown in the window title. `notificationsFor`
// already resolves each room's own notification rule, so a room that mutes or
// narrows itself to mentions adds nothing here either.
export function mentionCount(
  rooms: readonly RoomListItemView[],
  notificationsFor: RoomUnread
): number {
  return rooms
    .filter((room) => room.state === 'joined' && room.room_kind !== 'space')
    .reduce((total, room) => total + notificationsFor(room).highlight, 0);
}
