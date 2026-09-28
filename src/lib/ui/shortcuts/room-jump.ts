import type { RoomSummary } from '#src/generated/protocol';

import type { MergedRoom } from '#lib/rooms/merged-rooms.svelte.js';
import type { UnreadCount } from '#lib/rooms/spaces.js';
import { NO_UNREAD, type RoomUnread, roomUnread } from '#lib/rooms/unread.js';

import { fuzzyFilter } from './fuzzy.js';

const MAX_RESULTS = 20;

export type JumpKind = 'room' | 'space' | 'direct';

const PREFIXES = new Map<string, JumpKind>([
  ['#', 'room'],
  ['*', 'space'],
  ['@', 'direct'],
]);

export function roomDisplayName(room: RoomSummary): string {
  return room.name ?? room.canonical_alias ?? room.room_id;
}

export function jumpKind(room: RoomSummary): JumpKind {
  if (room.is_space) return 'space';
  if (room.is_direct) return 'direct';
  return 'room';
}

export function parseJumpQuery(query: string): { kind: JumpKind | null; text: string } {
  const trimmed = query.trimStart();
  const kind = PREFIXES.get(trimmed.slice(0, 1)) ?? null;

  return { kind, text: (kind === null ? trimmed : trimmed.slice(1)).trim() };
}

function byActivity(rooms: readonly RoomSummary[]): RoomSummary[] {
  return rooms
    .slice()
    .sort((a, b) => (b.latest_event?.timestamp ?? 0) - (a.latest_event?.timestamp ?? 0));
}

export function filterRoomsByQuery(
  rooms: readonly RoomSummary[],
  query: string,
  limit: number = MAX_RESULTS
): RoomSummary[] {
  const { kind, text } = parseJumpQuery(query);
  const joined = rooms.filter((room) => room.state === 'joined');
  const candidates = kind === null ? joined : joined.filter((room) => jumpKind(room) === kind);

  if (text === '') {
    const recents = kind === null ? candidates.filter((room) => !room.is_space) : candidates;
    return byActivity(recents).slice(0, limit);
  }

  return fuzzyFilter(candidates, text, roomDisplayName, limit);
}

export function parentSpaceNames(rooms: readonly RoomSummary[]): Map<string, string> {
  const parents = new Map<string, string>();

  for (const space of rooms) {
    if (!space.is_space) continue;

    for (const child of space.space_children) {
      if (!parents.has(child.room_id)) parents.set(child.room_id, roomDisplayName(space));
    }
  }

  return parents;
}

export type MergeUnreadFor = (merge: MergedRoom) => UnreadCount;

// Conversation ids with unread messages, most urgent first. A merge is one
// entry addressed by its merge id and its children never appear on their own.
export function unreadConversationsByPriority(
  rooms: readonly RoomSummary[],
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
