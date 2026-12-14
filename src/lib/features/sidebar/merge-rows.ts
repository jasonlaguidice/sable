import type { RoomListItemView } from '#src/generated/protocol';

import {
  mergeNotificationMode,
  type MergeNotificationMode,
} from '#lib/features/merge/merge-notifications.js';
import { joinedMergeChildren, type RoomLookup } from '#lib/rooms/merge-unread.js';
import type { MergedRoom } from '#lib/rooms/merged-rooms.svelte.js';
import type { RoomSort } from '#lib/rooms/room-sort.js';
import { hasUnread, type UnreadCount } from '#lib/rooms/unread.js';

export type MergeUnreadFor = (merge: MergedRoom) => UnreadCount;

export interface MergeRow {
  id: string;
  name: string;
  // The primary child's live display_avatar_url, or null if it isn't loaded.
  avatarUrl: string | null;
  // The primary child while it is joined. Supplies the DM secondary line
  // (topic or peer status) the same way a normal DM row's own room does.
  primaryRoom: RoomListItemView | null;
  counts: UnreadCount;
  // The mode the joined children agree on, or 'mixed' when they disagree.
  notifications: MergeNotificationMode;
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
    avatarUrl: primaryRoom?.display_avatar_url ?? null,
    primaryRoom,
    counts: unreadFor(merge),
    notifications: mergeNotificationMode(merge, byId),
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
  return {
    ...row.primaryRoom,
    room_id: row.id,
    canonical_alias: null,
    name: row.name,
    display_name: row.name,
  };
}

export interface MergePlacement<T> {
  row: MergeRow;
  item: T;
}

export interface PlacedSubject {
  name: string;
  timestamp: number;
  // Whether the subject shows an unread badge, on the same core-resolved
  // badge counts the core sorts rooms by.
  unread: boolean;
}

// The core's name sort key: case and accents aside.
function nameKey(name: string): string {
  return name.normalize('NFD').replaceAll(/\p{M}/gu, '').toLowerCase();
}

// Mirrors the core's RoomSortView comparators in room_sections.rs. The switch
// covers every RoomSort key so a future sort key is a type error here rather
// than a silent fall-through to the name-descending branch.
function precedes(sort: RoomSort, left: PlacedSubject, right: PlacedSubject): boolean {
  switch (sort) {
    case 'recent':
      return left.timestamp > right.timestamp;
    case 'unread-first':
      // Unread subjects precede read ones; within each half, recency decides,
      // ties included.
      if (left.unread !== right.unread) return left.unread;
      return left.timestamp > right.timestamp;
    case 'name-asc':
      return nameKey(left.name) < nameKey(right.name);
    case 'name-desc':
      return nameKey(left.name) > nameKey(right.name);
  }
}

// Slots each merge into `ordered`, a list the core already sorted under
// `sort`. A merge goes before the first entry it outranks: under
// 'unread-first' it follows every unread entry and precedes every read one,
// by newest child timestamp within its half (the order the core ranks rooms
// by); by newest child timestamp for the recency sort; by the merge's own
// name for the name sorts. A merge is unread when its aggregate child counts
// carry an unread badge. An entry it ties with keeps its place ahead of the
// merge, so a merge with no joined child, whose timestamp is 0, ends up last
// among the entries.
export function placeMergeRows<T>(
  ordered: readonly T[],
  merges: readonly MergePlacement<T>[],
  sort: RoomSort,
  describe: (item: T) => PlacedSubject
): T[] {
  const queue = merges
    .map((merge) => ({
      merge,
      subject: {
        name: merge.row.name,
        timestamp: merge.row.timestamp,
        unread: hasUnread(merge.row.counts),
      },
    }))
    .sort((left, right) => {
      if (precedes(sort, left.subject, right.subject)) return -1;
      return precedes(sort, right.subject, left.subject) ? 1 : 0;
    });
  const placed: T[] = [];
  let next = 0;
  for (const item of ordered) {
    const subject = describe(item);
    while (next < queue.length && precedes(sort, queue[next].subject, subject)) {
      placed.push(queue[next].merge.item);
      next += 1;
    }
    placed.push(item);
  }
  for (const { merge } of queue.slice(next)) placed.push(merge.item);
  return placed;
}
