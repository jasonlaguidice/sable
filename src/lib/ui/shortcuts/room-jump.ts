import type { RoomListItemView } from '#src/generated/protocol';

import {
  hasUnread,
  NO_UNREAD,
  type RoomUnread,
  roomUnread,
  type UnreadCount,
} from '#lib/rooms/unread.js';
import type { MergedRoom } from '#lib/rooms/merged-rooms.svelte.js';

import { fuzzyFilter } from './fuzzy.js';

const MAX_RESULTS = 20;

export type JumpKind = 'room' | 'space' | 'direct';

const PREFIXES = new Map<string, JumpKind>([
  ['#', 'room'],
  ['*', 'space'],
  ['@', 'direct'],
]);

export function jumpKind(room: RoomListItemView): JumpKind {
  if (room.room_kind === 'space') return 'space';
  if (room.is_direct) return 'direct';
  return 'room';
}

export function parseJumpQuery(query: string): { kind: JumpKind | null; text: string } {
  const trimmed = query.trimStart();
  const kind = PREFIXES.get(trimmed.slice(0, 1)) ?? null;

  return { kind, text: (kind === null ? trimmed : trimmed.slice(1)).trim() };
}

function byLatestDescendant(
  spaces: readonly RoomListItemView[],
  rooms: readonly RoomListItemView[]
): RoomListItemView[] {
  const position = new Map(rooms.map((room, index) => [room.room_id, index]));
  const byId = new Map(rooms.map((room) => [room.room_id, room]));

  function rank(spaceId: string): number {
    const visited = new Set<string>();
    const stack = [spaceId];
    let best = Infinity;

    while (stack.length > 0) {
      const current = stack.pop();
      if (current === undefined || visited.has(current)) continue;
      visited.add(current);
      best = Math.min(best, position.get(current) ?? Infinity);

      for (const edge of byId.get(current)?.space_children ?? []) stack.push(edge.room_id);
    }

    return best;
  }

  const ranks = new Map(spaces.map((space) => [space.room_id, rank(space.room_id)]));
  return spaces
    .slice()
    .sort((a, b) => (ranks.get(a.room_id) ?? Infinity) - (ranks.get(b.room_id) ?? Infinity));
}

export function filterRoomsByQuery(
  rooms: readonly RoomListItemView[],
  query: string,
  limit: number = MAX_RESULTS
): RoomListItemView[] {
  const { kind, text } = parseJumpQuery(query);
  const joined = rooms.filter((room) => room.state === 'joined');
  const candidates = kind === null ? joined : joined.filter((room) => jumpKind(room) === kind);

  if (text === '') {
    if (kind === 'space') return byLatestDescendant(candidates, joined).slice(0, limit);
    const recents =
      kind === null ? candidates.filter((room) => room.room_kind !== 'space') : candidates;
    return recents.slice(0, limit);
  }

  return fuzzyFilter(candidates, text, (room) => room.display_name, limit);
}

export function parentSpaceNames(rooms: readonly RoomListItemView[]): Map<string, string> {
  const parents = new Map<string, string>();

  for (const space of rooms) {
    if (space.room_kind !== 'space') continue;

    for (const child of space.space_children) {
      if (!parents.has(child.room_id)) parents.set(child.room_id, space.display_name);
    }
  }

  return parents;
}

export type MergeUnreadFor = (merge: MergedRoom) => UnreadCount;

// Conversation ids with unread messages, most urgent first. A merge is one
// entry addressed by its merge id and its children never appear on their own.
export function unreadConversationsByPriority(
  rooms: readonly RoomListItemView[],
  excludeId: string | null,
  unreadFor: RoomUnread = roomUnread,
  merges: readonly MergedRoom[] = [],
  unreadForMerge: MergeUnreadFor = () => NO_UNREAD
): string[] {
  const mergedChildren = new Set(merges.flatMap((merge) => merge.children.map((c) => c.roomId)));
  const candidates = [
    ...rooms
      .filter((room) => !mergedChildren.has(room.room_id))
      .map((room) => ({ id: room.room_id, counts: unreadFor(room) })),
    ...merges.map((merge) => ({ id: merge.id, counts: unreadForMerge(merge) })),
  ];

  return candidates
    .filter(({ id, counts }) => counts.unread > 0 && id !== excludeId)
    .sort((a, b) => b.counts.highlight - a.counts.highlight || b.counts.unread - a.counts.unread)
    .map(({ id }) => id);
}

export function unreadRoomsByPriority(
  rooms: readonly RoomListItemView[],
  excludeRoomId: string | null,
  unreadFor: RoomUnread
): RoomListItemView[] {
  return rooms
    .map((room) => ({ room, counts: unreadFor(room) }))
    .filter(({ room, counts }) => counts.unread > 0 && room.room_id !== excludeRoomId)
    .sort((a, b) => b.counts.highlight - a.counts.highlight || b.counts.unread - a.counts.unread)
    .map(({ room }) => room);
}

export function unreadRoomAtOffset(
  rooms: readonly RoomListItemView[],
  currentRoomId: string | null,
  direction: 1 | -1,
  unreadFor: RoomUnread
): RoomListItemView | null {
  const current = rooms.findIndex((room) => room.room_id === currentRoomId);
  const start = current === -1 && direction === -1 ? rooms.length : current;
  for (let step = 1; step <= rooms.length; step += 1) {
    const room = rooms[(start + direction * step + rooms.length) % rooms.length];
    if (
      room.room_id !== currentRoomId &&
      room.state === 'joined' &&
      room.room_kind !== 'space' &&
      hasUnread(unreadFor(room))
    ) {
      return room;
    }
  }
  return null;
}

// The next conversation after `currentId` in `order` (conversation ids in list
// order, wrapping) that has unread messages. A merge is one stop addressed by
// its merge id; a real room must be joined and not a space.
export function unreadConversationAtOffset(
  order: readonly string[],
  currentId: string | null,
  direction: 1 | -1,
  rooms: readonly RoomListItemView[],
  merges: readonly MergedRoom[] = [],
  unreadFor: RoomUnread = roomUnread,
  unreadForMerge: MergeUnreadFor = () => NO_UNREAD
): string | null {
  const roomsById = new Map(rooms.map((room) => [room.room_id, room]));
  const mergesById = new Map(merges.map((merge) => [merge.id, merge]));
  const hasUnreadConversation = (id: string): boolean => {
    const merge = mergesById.get(id);
    if (merge) return hasUnread(unreadForMerge(merge));

    const room = roomsById.get(id);
    return room?.state === 'joined' && room.room_kind !== 'space' && hasUnread(unreadFor(room));
  };

  const current = currentId === null ? -1 : order.indexOf(currentId);
  const start = current === -1 && direction === -1 ? order.length : current;
  for (let step = 1; step <= order.length; step += 1) {
    const id = order[(start + direction * step + order.length) % order.length];
    if (id !== currentId && hasUnreadConversation(id)) return id;
  }
  return null;
}
