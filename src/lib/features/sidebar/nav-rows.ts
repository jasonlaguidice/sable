import type { RoomListItemView } from '#src/generated/protocol';

import type { Thread } from './space-tree.js';

import type { MergeRow } from './merge-rows.js';

export type RoomNavRow = {
  // The room behind the row, absent on a row synthesized for a merge, whose
  // own id then travels in `roomId`/`key`.
  room?: RoomListItemView;
  roomId: string;
  parentSpaceId?: string;
  depth: number;
  kind: 'room';
  key: string;
  threads?: Thread[];
  // Set only on a synthesized merged-room row; name/avatar/unread/highlight
  // all read it instead of `room`.
  merge?: MergeRow;
};

const roomRows = new WeakMap<RoomListItemView, RoomNavRow>();

export function roomRow(room: RoomListItemView): RoomNavRow {
  const cached = roomRows.get(room);
  if (cached) return cached;
  const row: RoomNavRow = {
    room,
    roomId: room.room_id,
    depth: 0,
    kind: 'room',
    key: room.room_id,
  };
  roomRows.set(room, row);
  return row;
}

// A merge gets one row of its own: the synthetic id fills the roomId/key
// slots a real room's id would, so the generic row machinery needs no
// special-casing.
export function mergeRow(merge: MergeRow): RoomNavRow {
  return { roomId: merge.id, depth: 0, kind: 'room', key: merge.id, merge };
}
