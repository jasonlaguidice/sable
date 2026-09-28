<script lang="ts">
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';

  import MergedRoomPage from '#lib/features/room/MergedRoomPage.svelte';
  import RoomPage from '#lib/features/room/RoomPage.svelte';
  import { leaveDissolvedMerge } from '#lib/rooms/merge-dissolved-route.js';
  import { mergedRooms, mergeIdForChildRoom } from '#lib/rooms/merged-rooms.svelte.js';
  import {
    findRoomByPathId,
    roomPathParamFromId,
    useRoomList,
  } from '#lib/rooms/room-list.svelte.js';

  import { FORUM_ROOM_TYPE } from './forum-detection.js';
  import ForumPage from './ForumPage.svelte';

  const roomList = useRoomList();

  let roomId = $derived(page.params.roomId ?? '');
  let mergeId = $derived(roomId in mergedRooms.merges ? roomId : null);
  let dissolvedSuccessor = $derived(mergeId === null ? mergedRooms.successorOf(roomId) : null);
  let room = $derived(findRoomByPathId(roomList.rooms, roomId));
  let isForum = $derived(room?.room_type === FORUM_ROOM_TYPE);

  // Redirects any navigation to a child room to its merge instead and sets
  // the service picker to that child.

  // Exempting browsing child rooms via already-existing spaces since
  // my goal was to only have merges be effective as DMs
  let onSpaceRoute = $derived(page.url.pathname.includes('/space/'));
  let hiddenChildMergeId = $derived(
    mergeId === null && dissolvedSuccessor === null && !onSpaceRoute
      ? mergeIdForChildRoom(mergedRooms.merges, roomId)
      : null
  );

  $effect(() => {
    const target = hiddenChildMergeId;
    const child = roomId;
    if (target === null) return;

    // Dropping events for now due to complexity (and, for example, a link
    // to a message in a DM will probably never come from somewhere else)
    const query = new URLSearchParams({ child });
    void goto(
      `${resolve('/(app)/direct/[roomId]', { roomId: roomPathParamFromId(target) })}?${query.toString()}`,
      { replaceState: true }
    );
  });

  $effect(() => {
    const successor = dissolvedSuccessor;
    const deadMergeId = roomId;
    if (successor === null) return;

    void leaveDissolvedMerge(deadMergeId, successor, () => roomList.rooms);
  });
</script>

{#if mergeId}
  <MergedRoomPage {mergeId} />
{:else if dissolvedSuccessor}
  <!-- Renders nothing while moving to the room that took over the
       dissolved merge. -->
{:else if hiddenChildMergeId}
  <!-- Redirect to render nothing rather than
       flashing the hidden child content first. -->
{:else if isForum}
  <ForumPage {roomId} />
{:else}
  <RoomPage />
{/if}
