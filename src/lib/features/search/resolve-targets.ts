import type { RoomSummary } from '#src/generated/protocol';

import { localHierarchyRooms } from '../room/space-hierarchy';

export function resolveRoomTarget(
  rooms: readonly RoomSummary[],
  value: string
): string | undefined {
  const wanted = value.trim().toLocaleLowerCase();
  if (wanted === '') return undefined;

  const aliased = wanted.startsWith('#') ? wanted : `#${wanted}`;

  const byIdentifier = rooms.find(
    (room) =>
      room.room_id.toLocaleLowerCase() === wanted ||
      room.canonical_alias?.toLocaleLowerCase() === wanted ||
      room.canonical_alias?.toLocaleLowerCase() === aliased
  );
  if (byIdentifier) return byIdentifier.room_id;

  const localpart = aliased.slice(1).split(':')[0];
  return rooms.find(
    (room) =>
      room.name?.toLocaleLowerCase() === wanted ||
      room.canonical_alias?.toLocaleLowerCase().split(':')[0] === `#${localpart}`
  )?.room_id;
}

export function resolveSpaceTarget(
  rooms: readonly RoomSummary[],
  value: string
): string | undefined {
  return resolveRoomTarget(
    rooms.filter((room) => room.is_space),
    value
  );
}

export function resolveSpaceRooms(
  rooms: readonly RoomSummary[],
  value: string
): string[] | undefined {
  const spaceId = resolveSpaceTarget(rooms, value);
  if (spaceId === undefined) return undefined;

  return localHierarchyRooms(rooms, spaceId)
    .filter((room) => room.room_id !== spaceId && !room.is_space)
    .map((room) => room.room_id);
}

export interface MergeCandidate {
  id: string;
  name: string;
  childRoomIds: readonly string[];
}

// Mirrors `resolveSpaceTarget`. A merge has no alias, only a name, so this
// matches on the synthetic id or the merge's own name (case-insensitive).
export function resolveMergeTarget(
  merges: readonly Pick<MergeCandidate, 'id' | 'name'>[],
  value: string
): string | undefined {
  const wanted = value.trim().toLocaleLowerCase();
  if (wanted === '') return undefined;

  return merges.find(
    (merge) => merge.id.toLocaleLowerCase() === wanted || merge.name.toLocaleLowerCase() === wanted
  )?.id;
}

export function resolveMergeRooms(
  merges: readonly MergeCandidate[],
  value: string
): string[] | undefined {
  const mergeId = resolveMergeTarget(merges, value);
  if (mergeId === undefined) return undefined;

  return merges.find((merge) => merge.id === mergeId)?.childRoomIds.slice();
}

export interface UserCandidate {
  userId: string;
  displayName: string;
}

export function resolveUserTarget(
  candidates: readonly UserCandidate[],
  value: string
): string | undefined {
  const wanted = value.trim();
  if (wanted === '') return undefined;
  if (wanted.startsWith('@') && wanted.includes(':')) return wanted;

  const folded = wanted.toLocaleLowerCase();
  const localpart = folded.startsWith('@') ? folded.slice(1) : folded;

  return candidates.find(
    (candidate) =>
      candidate.userId.toLocaleLowerCase() === folded ||
      candidate.userId.toLocaleLowerCase().slice(1).split(':')[0] === localpart ||
      candidate.displayName.toLocaleLowerCase() === folded
  )?.userId;
}
