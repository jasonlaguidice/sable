import type { TimelineItemView } from '#src/generated/protocol';

// Resolves which child room a merged timeline's own item belongs to, given
// only its event id. Backs any per-item action whose callback signature
// (unlike the eight roomId-first ones) only ever carries an eventId, such
// as copying a message's permalink.
export function childRoomIdForEvent(
  items: readonly TimelineItemView[],
  itemRoomIds: WeakMap<TimelineItemView, string>,
  eventId: string
): string | null {
  const item = items.find((entry) => entry.event_id === eventId);
  return item ? (itemRoomIds.get(item) ?? null) : null;
}

// The event immediately before eventId within its own child room's order,
// not the merged feed's interleaved order across every child. items is
// already sorted oldest-first, mirroring MergedTimeline.items, so a single
// forward walk stopping at eventId is enough.
export function childEventBefore(
  items: readonly TimelineItemView[],
  itemRoomIds: WeakMap<TimelineItemView, string>,
  eventId: string
): { roomId: string; eventId: string | null } | null {
  const item = items.find((entry) => entry.event_id === eventId);
  if (!item) return null;
  const roomId = itemRoomIds.get(item);
  if (!roomId) return null;

  let previous: string | null = null;
  for (const entry of items) {
    if (entry === item) break;
    if (entry.event_id && itemRoomIds.get(entry) === roomId) previous = entry.event_id;
  }
  return { roomId, eventId: previous };
}
