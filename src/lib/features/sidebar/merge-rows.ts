import type { NotificationModeView, RoomListItemView } from '#src/generated/protocol';
import { joinedMergeChildren, type RoomLookup } from '#lib/rooms/merge-unread.js';
import type { MergedRoom } from '#lib/rooms/merged-rooms.svelte.js';
import type { UnreadCount } from '#lib/rooms/unread.js';

export type MergeUnreadFor = (merge: MergedRoom) => UnreadCount;

export interface MergeRow {
  id: string;
  name: string;
  // The primary child's live avatar_url, or null if it isn't loaded.
  avatarUrl: string | null;
  // The primary child while it is joined. Supplies the DM secondary line
  // (topic or peer status) the same way a normal DM row's own room does.
  primaryRoom: RoomListItemView | null;
  counts: UnreadCount;
  notifications: NotificationModeView;
  // Most recent latest_event.timestamp across children, for sort order.
  // 0 when no child currently resolves to a room.
  timestamp: number;
  // Every configured child, regardless of whether it resolves to a joined
  // room. Drives the "N chats merged" subtext.
  childCount: number;
}

// Every real room id hidden from the DM list because some merge claims it
// as a child. A room can belong to more than one merge, so this unions
// every merge's children.
export function mergedChildRoomIds(merges: readonly MergedRoom[]): ReadonlySet<string> {
  return new Set(merges.flatMap((merge) => merge.children.map((child) => child.roomId)));
}

// Synthesizes one sidebar row: avatar and secondary line from the primary
// child's live RoomListItemView, counts from `unreadFor`, timestamp the most
// recent latest_event so the row reorders live. A child that is not a
// joined room contributes nothing.
export function buildMergeRow(
  merge: MergedRoom,
  byId: RoomLookup,
  unreadFor: MergeUnreadFor
): MergeRow {
  const timestamp = Math.max(
    0,
    ...joinedMergeChildren(merge, byId).map((room) => room.latest_event?.timestamp ?? 0)
  );
  const primary = byId(merge.primary);
  const primaryRoom = primary?.state === 'joined' ? primary : null;

  return {
    id: merge.id,
    name: merge.name,
    avatarUrl: primaryRoom?.avatar_url ?? null,
    primaryRoom,
    counts: unreadFor(merge),
    notifications: merge.notifications,
    timestamp,
    childCount: merge.children.length,
  };
}

export function buildMergeRows(
  merges: readonly MergedRoom[],
  byId: RoomLookup,
  unreadFor: MergeUnreadFor
): MergeRow[] {
  return merges.map((merge) => buildMergeRow(merge, byId, unreadFor));
}

// A RoomListItemView standing in for the merge wherever a DM surface renders
// rooms: the primary child's summary carrying the merge's id and name, so
// it links to and is keyed by the merge. Null while the primary is not
// joined.
export function mergeRailRoom(row: MergeRow): RoomListItemView | null {
  if (!row.primaryRoom) return null;
  return { ...row.primaryRoom, room_id: row.id, canonical_alias: null, name: row.name };
}
