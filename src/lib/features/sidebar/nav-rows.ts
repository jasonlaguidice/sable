import type { RoomListItemView } from '#src/generated/protocol';

import type { RoomSort } from '#lib/rooms/room-sort.js';

import type { SpaceTreeNode, Thread } from './space-tree.js';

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

// A merged row sorts by its merge's own timestamp (the newest child's), so
// it keeps its place next to real rooms.
export function rowTimestamp(row: RoomNavRow): number {
  return row.merge?.timestamp ?? row.room?.latest_event?.timestamp ?? 0;
}

// A merge gets one row of its own: the synthetic id fills the roomId/key
// slots a real room's id would, so the generic row machinery needs no
// special-casing.
export function mergeRow(merge: MergeRow): RoomNavRow {
  return { roomId: merge.id, depth: 0, kind: 'room', key: merge.id, merge };
}

export function byRecency(left: RoomNavRow, right: RoomNavRow): number {
  return rowTimestamp(right) - rowTimestamp(left);
}

function byName(left: RoomNavRow, right: RoomNavRow): number {
  return (left.room?.name ?? '').localeCompare(right.room?.name ?? '', undefined, {
    sensitivity: 'base',
  });
}

export function roomComparator(sort: RoomSort): (left: RoomNavRow, right: RoomNavRow) => number {
  if (sort === 'name-asc') return byName;
  if (sort === 'name-desc') return (left, right) => byName(right, left);
  return byRecency;
}

export function isFavourite(row: RoomNavRow): boolean {
  return row.room?.tags.includes('favourite') ?? false;
}

export function treeRows(items: SpaceTreeNode[]): RoomNavRow[] {
  return items.flatMap((item) => (item.kind === 'room' ? [item] : treeRows(item.children)));
}

export function withoutFavourites(items: SpaceTreeNode[]): SpaceTreeNode[] {
  return items.flatMap<SpaceTreeNode>((item) => {
    if (item.kind === 'room') return isFavourite(item) ? [] : [item];
    if (item.kind === 'link') return [item];
    const children = withoutFavourites(item.children);
    return children.length === 0 ? [] : [{ ...item, children }];
  });
}
