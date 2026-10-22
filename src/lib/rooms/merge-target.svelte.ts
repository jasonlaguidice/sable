import type { RoomListItemView, TimelineItemView } from '#src/generated/protocol';

import {
  computeAutoFollowTarget,
  detectInboundArrival,
  EMPTY_INBOUND_BASELINE,
  type InboundBaseline,
} from './merge-auto-follow.js';
import type { Merge } from './merged-rooms.svelte.js';

// Owns the send-target picker's currently-active child room id for one
// merged room. Doesn't hold a reference to mergedRooms itself, since
// persisting a manual pick (lastManualTarget) is the caller's job.
//
// target is only meaningful while autoFollow is true. In pinned mode, read
// merge.lastManualTarget directly instead, since this class never computes
// that value.
export class MergeTargetController {
  // Active child room id from the last trigger or manual pick. null only
  // before open() has run, or if it found nothing to resolve. Meaningless
  // while autoFollow is false.
  target = $state<string | null>(null);

  #baseline: InboundBaseline = EMPTY_INBOUND_BASELINE;
  #primed = false;

  // Trigger 1: call whenever the merged room is opened, or when autoFollow
  // turns on mid-session. Resolves synchronously off a RoomListItemView[]
  // snapshot, without waiting for the timeline's own history to load.
  open(
    merge: Pick<Merge, 'autoFollow' | 'lastManualTarget' | 'children'>,
    rooms: readonly RoomListItemView[]
  ): void {
    this.#baseline = EMPTY_INBOUND_BASELINE;
    this.#primed = false;
    this.target = merge.autoFollow
      ? (computeAutoFollowTarget(merge, rooms) ?? merge.lastManualTarget)
      : merge.lastManualTarget;
  }

  // Trigger 2: call whenever the timeline's items/hasSnapshot change. No-op
  // until hasSnapshot. The first call after that only primes the baseline,
  // so only later calls can move target.
  observeItems(
    autoFollow: boolean,
    hasSnapshot: boolean,
    items: readonly TimelineItemView[],
    itemRoomIds: { get(item: TimelineItemView): string | undefined }
  ): void {
    if (!hasSnapshot) return;

    if (!this.#primed) {
      this.#baseline = detectInboundArrival(items, itemRoomIds, EMPTY_INBOUND_BASELINE).baseline;
      this.#primed = true;
      return;
    }

    const { roomId, baseline } = detectInboundArrival(items, itemRoomIds, this.#baseline);
    this.#baseline = baseline;
    if (autoFollow && roomId !== null) this.target = roomId;
  }

  // A manual pick becomes the active target immediately. Doesn't touch
  // autoFollow; that's the caller's job.
  pick(roomId: string): void {
    this.target = roomId;
  }
}
