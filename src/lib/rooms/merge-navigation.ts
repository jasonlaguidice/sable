import { resolve } from '$app/paths';

import type { RoomSummary } from '#src/generated/protocol';

import type { CoreCommands } from '#lib/core/commands.svelte.js';
import { markRoomsRead } from '#lib/features/sidebar/nav-rooms.js';

import { markMergeRead } from './merge-actions.js';
import type { Merge } from './merged-rooms.svelte.js';
import { roomSectionPath } from './permalink.js';
import { findRoomByPathId, roomPathParamFromId } from './room-list.svelte.js';

// The conversation a route shows: the merge id for a merge route, otherwise
// the id of the room the path resolves to.
export function openConversationId(
  rooms: readonly RoomSummary[],
  merges: Record<string, Merge>,
  pathId: string | undefined
): string | null {
  if (pathId !== undefined && pathId in merges) return pathId;
  return findRoomByPathId(rooms, pathId)?.room_id ?? null;
}

export function mergePath(mergeId: string): string {
  return resolve('/(app)/direct/[roomId]', { roomId: roomPathParamFromId(mergeId) });
}

// Where a conversation id opens: a merge at its own route, a room in the
// section its sidebar row lives in.
export function conversationPath(
  rooms: readonly RoomSummary[],
  merges: Record<string, Merge>,
  conversationId: string
): string {
  if (conversationId in merges) return mergePath(conversationId);
  return roomSectionPath(rooms, conversationId);
}

// Marks a room read, or every child of a merge.
export function markConversationRead(
  conversationId: string | null,
  rooms: readonly RoomSummary[],
  merges: Record<string, Merge>,
  commands: Pick<CoreCommands, 'markRead'>,
  privateReceipt = false
): void {
  if (conversationId === null) return;

  const merge = merges[conversationId] as Merge | undefined;
  if (merge !== undefined) {
    markMergeRead(merge, rooms, commands, privateReceipt);
    return;
  }
  markRoomsRead(
    rooms.filter((room) => room.room_id === conversationId),
    commands,
    privateReceipt
  );
}
