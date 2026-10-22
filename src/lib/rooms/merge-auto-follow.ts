import type {
  RoomListItemView,
  TimelineItemContentView,
  TimelineItemView,
} from '#src/generated/protocol';
import type { Merge } from './merged-rooms.svelte.js';

// Mirrors timeline-format.ts's own UNREAD_KINDS notion of "a real message",
// duplicated here since that set isn't exported.
const MESSAGE_KINDS = new Set<TimelineItemContentView['kind']>([
  'message',
  'image',
  'video',
  'audio',
  'file',
  'sticker',
  'gallery',
  'location',
  'poll',
  'unable_to_decrypt',
]);

function isRealMessage(content: TimelineItemContentView): boolean {
  return MESSAGE_KINDS.has(content.kind);
}

// Whichever child has the single most recent message, sent or received.
// Unlike merge-rows.ts's own max-timestamp scan (a safe sort-key
// default), an unresolved child isn't defaulted to timestamp 0 here,
// since a wrong default could route a message non-deterministically.
// Returns null when no child has any activity yet, so the caller falls
// back to lastManualTarget/primary.
export function computeAutoFollowTarget(
  merge: Pick<Merge, 'children'>,
  rooms: readonly RoomListItemView[]
): string | null {
  const roomsById = new Map(
    rooms.filter((room) => room.state === 'joined').map((room) => [room.room_id, room])
  );

  let bestRoomId: string | null = null;
  let bestTimestamp = Number.NEGATIVE_INFINITY;
  for (const child of merge.children) {
    const timestamp = roomsById.get(child.roomId)?.latest_event?.timestamp;
    if (timestamp === null || timestamp === undefined) continue;
    if (timestamp <= bestTimestamp) continue;
    bestTimestamp = timestamp;
    bestRoomId = child.roomId;
  }
  return bestRoomId;
}

// What detectInboundArrival needs to remember between calls, returned fresh
// each time so the caller decides how to persist it.
export interface InboundBaseline {
  // Every real message event id already accounted for.
  readonly knownEventIds: readonly string[];
  // Most recent timestamp seen so far, to tell a genuinely new arrival
  // from an older item revealed by scrolling up.
  readonly maxTimestamp: number;
}

export const EMPTY_INBOUND_BASELINE: InboundBaseline = {
  knownEventIds: [],
  maxTimestamp: Number.NEGATIVE_INFINITY,
};

export interface InboundArrivalResult {
  // Room id of the newest genuinely new inbound message this call found,
  // or null if nothing qualifies.
  roomId: string | null;
  // Pass this back in as baseline on the next call.
  baseline: InboundBaseline;
}

// Detects a new inbound message while already open. An item only counts
// once (by event id), so edits, reactions, and re-renders never refire
// this. Excludes own sends and anything at or before
// baseline.maxTimestamp, so backfilled history isn't mistaken for a live
// arrival. Local echoes (no event_id) are skipped, untrackable by id.
export function detectInboundArrival(
  items: readonly TimelineItemView[],
  itemRoomIds: { get(item: TimelineItemView): string | undefined },
  baseline: InboundBaseline
): InboundArrivalResult {
  const known = new Set(baseline.knownEventIds);
  let maxTimestamp = baseline.maxTimestamp;
  let bestRoomId: string | null = null;
  let bestTimestamp = Number.NEGATIVE_INFINITY;

  for (const item of items) {
    if (item.timestamp > maxTimestamp) maxTimestamp = item.timestamp;

    const eventId = item.event_id;
    if (eventId === null || known.has(eventId)) continue;
    known.add(eventId);

    if (item.timestamp <= baseline.maxTimestamp) continue; // backfilled older history
    if (item.is_own || !isRealMessage(item.content)) continue;
    if (item.timestamp <= bestTimestamp) continue;

    const roomId = itemRoomIds.get(item);
    if (roomId === undefined) continue;
    bestTimestamp = item.timestamp;
    bestRoomId = roomId;
  }

  return { roomId: bestRoomId, baseline: { knownEventIds: [...known], maxTimestamp } };
}
