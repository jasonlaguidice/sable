import type { RoomListItemView } from '#src/generated/protocol';

import type { Merge } from './merged-rooms.svelte.js';
import { addUnread } from './spaces.js';
import type { RoomUnread, UnreadCount } from './unread.js';

export type MergeUnreadSource = Pick<Merge, 'children'>;

export type RoomLookup = (roomId: string) => RoomListItemView | undefined;

// The children of a merge that currently resolve to a joined room.
export function joinedMergeChildren(
  merge: Pick<Merge, 'children'>,
  byId: RoomLookup
): RoomListItemView[] {
  return merge.children
    .map((child) => byId(child.roomId))
    .filter((room): room is RoomListItemView => room?.state === 'joined');
}

// A merge's unread state: what each joined child already shows, summed with no
// merge-level narrowing, so a merge reads exactly like its children put together.
export function mergeUnread(
  merge: MergeUnreadSource,
  byId: RoomLookup,
  unreadFor: RoomUnread
): UnreadCount {
  return joinedMergeChildren(merge, byId).reduce<UnreadCount>(
    (sum, room) => addUnread(sum, unreadFor(room)),
    { unread: 0, highlight: 0, marked: false, notifying: 0 }
  );
}
