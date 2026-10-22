import type { TimelineItemView } from '#src/generated/protocol';

import { cumulativeReadBy } from '#lib/features/room/timeline/timeline-format.js';

// Works out which event each child room's own read receipt should advance
// to: the newest item at or before the boundary event, per child.
//
// A single forward walk overwriting a Map<childRoomId, eventId> is enough:
// items is already sorted oldest-first, so the last write per room is
// always its newest occurrence in range.
//
// Returns null when boundaryEventId isn't found at all, distinct from an
// empty map ("resolved, nothing to do").
export function childReadReceipts(
  items: readonly TimelineItemView[],
  itemRoomIds: WeakMap<TimelineItemView, string>,
  boundaryEventId: string
): Map<string, string> | null {
  const boundary = items.findIndex((item) => item.event_id === boundaryEventId);
  if (boundary < 0) return null;

  const newestPerChild = new Map<string, string>();
  for (let index = 0; index <= boundary; index += 1) {
    const item = items[index];
    const eventId = item.event_id;
    if (!eventId) continue;
    const roomId = itemRoomIds.get(item);
    if (!roomId) continue;
    newestPerChild.set(roomId, eventId);
  }
  return newestPerChild;
}

// Everyone who has read each item, counted only within the item's own child
// room: a receipt in one child says nothing about the others. Keyed by item
// identity, since item ids repeat across children.
export function childCumulativeReadBy(
  items: readonly TimelineItemView[],
  itemRoomIds: WeakMap<TimelineItemView, string>
): Map<TimelineItemView, readonly string[]> {
  const perChild = new Map<string, TimelineItemView[]>();
  for (const item of items) {
    const roomId = itemRoomIds.get(item);
    if (roomId === undefined) continue;
    const childItems = perChild.get(roomId);
    if (childItems) childItems.push(item);
    else perChild.set(roomId, [item]);
  }

  const readers = new Map<TimelineItemView, readonly string[]>();
  for (const childItems of perChild.values()) {
    const byId = cumulativeReadBy(childItems);
    for (const item of childItems) readers.set(item, byId.get(item.id) ?? item.read_by);
  }
  return readers;
}
