import type { RoomListItemView } from '#src/generated/protocol';

import { resolveMergeChildIcon } from './merge-child-icon.js';
import type { Merge } from '#lib/rooms/merged-rooms.svelte.js';

// Per-message source indicator data for a merged conversation. icon is
// pre-resolved by resolveMergeChildIcon. encrypted null means the state
// event hasn't loaded yet, distinct from false (unencrypted).
export interface MessageSourceBadge {
  icon: string | null;
  // The source room's own name, never the merge's.
  name: string;
  encrypted: boolean | null;
}

// One badge per child of the merge, keyed by the child's room id.
export function buildMergeSourceBadges(
  merge: Pick<Merge, 'children'> | undefined,
  rooms: readonly RoomListItemView[]
): Map<string, MessageSourceBadge> {
  const badges = new Map<string, MessageSourceBadge>();
  if (!merge) return badges;
  for (const child of merge.children) {
    const room = rooms.find((candidate) => candidate.room_id === child.roomId);
    badges.set(child.roomId, {
      icon: resolveMergeChildIcon(child, rooms),
      name: room?.name ?? child.roomId,
      encrypted: room?.encrypted ?? null,
    });
  }
  return badges;
}
