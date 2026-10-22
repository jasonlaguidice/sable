import { goto } from '$app/navigation';
import { page } from '$app/state';

import type { RoomListItemView } from '#src/generated/protocol';

import { afterOverlayPops } from '#lib/platform/overlay-back.svelte.js';

import { roomSectionPath } from './permalink.js';

// Moves a route still showing a dissolved merge onto the room that took over
// its conversation. Overlays that closed with the merge pop their history
// entries first, so the move lands and replaces the merge's entry.
export async function leaveDissolvedMerge(
  mergeId: string,
  successor: string,
  rooms: () => readonly RoomListItemView[]
): Promise<void> {
  await afterOverlayPops();
  if (page.params.roomId !== mergeId) return;

  // eslint-disable-next-line svelte/no-navigation-without-resolve -- roomSectionPath() resolves the route itself
  await goto(roomSectionPath(rooms(), successor), { replace: true });
}
