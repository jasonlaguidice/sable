<script lang="ts">
  import { page } from '$app/state';
  import { goto } from '$app/navigation';

  import { useCoreClient } from '#lib/core/context.js';
  import CalendarPage from '#lib/features/calendar/CalendarPage.svelte';
  import MergedRoomPage from '#lib/features/room/MergedRoomPage.svelte';
  import RoomPage from '#lib/features/room/RoomPage.svelte';
  import { leaveDissolvedMerge } from '#lib/rooms/merge-dissolved-route.js';
  import { mergedRooms, mergeIdForChildRoom } from '#lib/rooms/merged-rooms.svelte.js';
  import { mergePath } from '#lib/features/merge/merge-navigation.js';
  import { THREAD_PARAM, THREAD_ROOM_PARAM } from '#lib/features/merge/merge-thread-link.js';
  import { setNativeOpenConversation } from '#lib/platform/native-notifications.js';
  import { findRoomByPathId, useRoomList } from '#lib/rooms/room-list.svelte.js';
  import { AppLayout } from '#lib/ui/app-layout.svelte.js';

  import ForumPage from './ForumPage.svelte';

  const core = useCoreClient();
  const roomList = useRoomList();
  const appLayout = new AppLayout();

  let roomId = $derived(page.params.roomId ?? '');
  let mergeId = $derived(roomId in mergedRooms.merges ? roomId : null);
  let dissolvedSuccessor = $derived(mergeId === null ? mergedRooms.successorOf(roomId) : null);
  let room = $derived(findRoomByPathId(roomList.rooms, roomId));
  let eventTimeline = $derived(page.url.searchParams.get('timeline') === 'events');
  let roomTimeline = $derived(
    eventTimeline ||
      (room?.room_kind !== 'forum' &&
        (page.url.searchParams.has('event') || Boolean(page.state.notified)))
  );
  let userId = $derived(core.session?.user_id ?? null);
  let openRoomId = $derived(appLayout.drawerCovers(page.state) ? null : (room?.room_id ?? null));

  // Redirects any navigation to a child room to its merge instead and sets
  // the send-target picker to that child.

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

    // A notification tap hands the event id over as page state, which the
    // merged page lands the feed on. Other event links are not carried over.
    // A thread link addressed to the child keeps its thread: the merge route
    // reopens it through the thread params, naming the child room as host.
    const thread = page.url.searchParams.get(THREAD_PARAM);
    const query = new URLSearchParams(
      thread !== null && thread !== ''
        ? { child, [THREAD_PARAM]: thread, [THREAD_ROOM_PARAM]: child }
        : { child }
    );
    const notified = page.state.notified;
    // Sibling state (a drawer or an open overlay) belongs to the child room's
    // own route, so only the event id travels to the merge.
    const options =
      typeof notified === 'string' ? { replace: true, state: { notified } } : { replace: true };
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- mergePath() resolves the route itself
    void goto(`${mergePath(target)}?${query.toString()}`, options);
  });

  $effect(() => {
    const successor = dissolvedSuccessor;
    const deadMergeId = roomId;
    if (successor === null) return;

    void leaveDissolvedMerge(deadMergeId, successor, () => roomList.rooms);
  });

  $effect(() => {
    void setNativeOpenConversation(userId, openRoomId).catch(conversationNotSet);
    return () => {
      void setNativeOpenConversation(null, null).catch(conversationNotSet);
    };
  });

  function conversationNotSet(error: unknown): void {
    console.debug('[sable notifications] open conversation not set', error);
  }
</script>

{#if mergeId}
  <MergedRoomPage {mergeId} />
{:else if dissolvedSuccessor}
  <!-- Renders nothing while moving to the room that took over the
       dissolved merge. -->
{:else if hiddenChildMergeId}
  <!-- Redirect to render nothing rather than flashing the hidden child
       content first. -->
{:else if room || roomList.ready || (!page.url.searchParams.has('event') && !page.url.searchParams.has('thread'))}
  {#if !roomTimeline && room?.room_kind === 'forum'}
    <ForumPage {roomId} />
  {:else if !roomTimeline && room?.room_kind === 'calendar'}
    <CalendarPage {roomId} />
  {:else}
    <RoomPage />
  {/if}
{/if}
