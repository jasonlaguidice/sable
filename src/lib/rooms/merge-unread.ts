import type { NotificationModeView, RoomListItemView } from '#src/generated/protocol';

import type { Merge } from './merged-rooms.svelte.js';
import { addUnread } from './spaces.js';
import type { RoomUnread, UnreadCount } from './unread.js';

export type MergeUnreadSource = Pick<Merge, 'children' | 'notifications'>;

export type RoomLookup = (roomId: string) => RoomListItemView | undefined;

// Narrows an already mode-resolved count by a merge's own notification mode,
// matching how `roomUnread` treats a single room's mode.
export function applyMergeMode(count: UnreadCount, mode: NotificationModeView): UnreadCount {
  const marked = count.marked ?? false;
  if (mode === 'mute') return { unread: 0, highlight: 0, marked, notifying: 0 };
  if (mode === 'mentions') return { ...count, marked, notifying: count.highlight };
  return { ...count, marked, notifying: count.notifying ?? 0 };
}

// The children of a merge that currently resolve to a joined room.
export function joinedMergeChildren(
  merge: Pick<Merge, 'children'>,
  byId: RoomLookup
): RoomListItemView[] {
  return merge.children
    .map((child) => byId(child.roomId))
    .filter((room): room is RoomListItemView => room?.state === 'joined');
}

// A merge's unread state: each joined child's `unreadFor` count (which already
// applies that child's own notification mode), summed, then narrowed by the
// merge's own mode.
export function mergeUnread(
  merge: MergeUnreadSource,
  byId: RoomLookup,
  unreadFor: RoomUnread
): UnreadCount {
  const total = joinedMergeChildren(merge, byId).reduce<UnreadCount>(
    (sum, room) => addUnread(sum, unreadFor(room)),
    { unread: 0, highlight: 0, marked: false, notifying: 0 }
  );
  return applyMergeMode(total, merge.notifications);
}
