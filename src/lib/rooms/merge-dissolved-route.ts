import { goto } from '$app/navigation';
import { page } from '$app/state';

import type { RoomSummary } from '#src/generated/protocol';

import { overlayHistorySettled } from '#lib/platform/overlay-back.svelte.js';

import { roomSectionPath } from './permalink.js';

// Moves a route still showing a dissolved merge onto the room that took over
// its conversation. Overlays that closed with the merge pop their history
// entries first, so the move lands and replaces the merge's entry.
export async function leaveDissolvedMerge(
  mergeId: string,
  successor: string,
  rooms: () => readonly RoomSummary[]
): Promise<void> {
  await overlayHistorySettled();
  if (page.params.roomId !== mergeId) return;

  await goto(roomSectionPath(rooms(), successor), { replace: true });
}
