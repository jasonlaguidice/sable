import type { NotificationModeView, RoomListItemView } from '#src/generated/protocol';

import type { CoreClient } from '#lib/core/client.svelte.js';
import { joinedMergeChildren, type RoomLookup } from '#lib/rooms/merge-unread.js';
import type { Merge } from '#lib/rooms/merged-rooms.svelte.js';

/** What a merge shows as its notification state: one mode, or a split crowd. */
export type MergeNotificationMode = NotificationModeView | 'mixed';

/**
 * The mode a room actually behaves under: its own notification rule, or the
 * account default while it has no rule of its own.
 */
export function effectiveRoomMode(room: RoomListItemView): NotificationModeView {
  return room.notification.room ?? room.notification.default;
}

/**
 * A merge's notification state is the state its joined children agree on.
 * Nothing joined means nothing narrowed, which reads as `all`.
 */
export function mergeNotificationMode(
  merge: Pick<Merge, 'children'>,
  byId: RoomLookup
): MergeNotificationMode {
  const children = joinedMergeChildren(merge, byId);
  if (children.length === 0) return 'all';

  const [first, ...rest] = children;
  const mode = effectiveRoomMode(first);
  return rest.every((room) => effectiveRoomMode(room) === mode) ? mode : 'mixed';
}

/** The own rules to write back to undo a bulk or single change. */
export interface RoomModeSnapshot {
  readonly roomIds: readonly string[];

  /** The room's own rule before the write; `null` means it followed the default. */
  readonly previous: ReadonlyMap<string, NotificationModeView | null>;
}

function emptySnapshot(): RoomModeSnapshot {
  return { roomIds: [], previous: new Map<string, NotificationModeView | null>() };
}

function snapshotOf(
  roomIds: readonly string[],
  previous: ReadonlyMap<string, NotificationModeView | null>
): RoomModeSnapshot {
  return { roomIds, previous: new Map(previous) };
}

/**
 * Points the merge's joined children at one mode. One bulk RPC call carries
 * every child, so undo can hand the whole set back in one go.
 */
export async function setMergeNotificationMode(
  core: CoreClient,
  merge: Pick<Merge, 'children'>,
  byId: RoomLookup,
  mode: NotificationModeView
): Promise<RoomModeSnapshot> {
  const children = joinedMergeChildren(merge, byId);
  if (children.length === 0) return emptySnapshot();

  const roomIds = children.map((room) => room.room_id);
  const previous = new Map<string, NotificationModeView | null>(
    children.map((room) => [room.room_id, room.notification.room])
  );

  await core.rpc.notifications.setRoomsNotificationMode({ room_ids: roomIds, mode });
  return snapshotOf(roomIds, previous);
}

/** Points one child at a mode; `null` drops its own rule so it follows the default. */
export async function setChildNotificationMode(
  core: CoreClient,
  room: RoomListItemView,
  mode: NotificationModeView | null
): Promise<RoomModeSnapshot> {
  const previous = new Map<string, NotificationModeView | null>([
    [room.room_id, room.notification.room],
  ]);

  await core.rpc.notifications.setRoomNotificationMode({ room_id: room.room_id, mode });
  return snapshotOf([room.room_id], previous);
}

/**
 * Gives every room of a snapshot back its own rule, one bulk RPC call per
 * distinct rule — a ruleless room needs `null` back to follow the default.
 */
export async function restoreRoomModes(
  core: CoreClient,
  snapshot: RoomModeSnapshot
): Promise<void> {
  const byMode = new Map<NotificationModeView | null, string[]>();
  for (const roomId of snapshot.roomIds) {
    const mode = snapshot.previous.get(roomId) ?? null;
    const roomIds = byMode.get(mode);
    if (roomIds === undefined) byMode.set(mode, [roomId]);
    else roomIds.push(roomId);
  }

  for (const [mode, roomIds] of byMode) {
    await core.rpc.notifications.setRoomsNotificationMode({ room_ids: roomIds, mode });
  }
}

/**
 * A child joining a merge adopts the mode its other joined children already
 * agree on. Nothing is written when they disagree, when the child is the
 * merge's only joined child, or when it already behaves like they do.
 */
export async function matchNewChildMode(
  core: CoreClient,
  merge: Pick<Merge, 'children'>,
  byId: RoomLookup,
  newChild: RoomListItemView
): Promise<RoomModeSnapshot | null> {
  const others = merge.children
    .map((child) => byId(child.roomId))
    .filter(
      (room): room is RoomListItemView =>
        room !== undefined && room.state === 'joined' && room.room_id !== newChild.room_id
    );
  if (others.length === 0) return null;

  const [first, ...rest] = others;
  const mode = effectiveRoomMode(first);
  if (!rest.every((room) => effectiveRoomMode(room) === mode)) return null;
  if (effectiveRoomMode(newChild) === mode) return null;

  return setChildNotificationMode(core, newChild, mode);
}
