<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { resolve } from '$app/paths';
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import BackIcon from 'phosphor-svelte/lib/CaretLeftIcon';
  import InfoIcon from 'phosphor-svelte/lib/InfoIcon';
  import MagnifyingGlassIcon from 'phosphor-svelte/lib/MagnifyingGlassIcon';

  import type {
    MembershipView,
    MemberView,
    ProfileView,
    RoomPermissionsView,
  } from '#src/generated/protocol';
  import { i18n } from '#lib/i18n.js';
  import { useCoreClient } from '#lib/core/context.js';
  import { setPageState } from '#lib/platform/page-state.js';
  import { usePersonaStore } from '#lib/personas/personas.svelte.js';
  import {
    markMergeRead,
    markMergeUnread,
    mergeHasUnread,
  } from '#lib/features/merge/merge-actions.js';
  import { childEventBefore, childRoomIdForEvent } from '#lib/rooms/merge-event-lookup.js';
  import { combineMergeMembers } from '#lib/rooms/merge-member-list.js';
  import { MergeMemberLoader } from '#lib/rooms/merge-members.svelte.js';
  import { mentionCount as accountMentionCount } from '#lib/rooms/merge-mention-count.js';
  import { activeMergedTimeline } from '#lib/rooms/merged-timeline.svelte.js';
  import { mergedRooms } from '#lib/rooms/merged-rooms.svelte.js';
  import { childReadReceipts } from '#lib/features/merge/merge-read-receipts.js';
  import { buildMergeSourceBadges } from '#lib/features/merge/merge-source-badges.js';
  import { MergeTargetController } from '#lib/rooms/merge-target.svelte.js';
  import { mergeTypingUsers } from '#lib/rooms/merge-typing.js';
  import { matrixToUrl, roomSectionPath } from '#lib/rooms/permalink.js';
  import { useRoomList } from '#lib/rooms/room-list.svelte.js';
  import { preferences, readReceiptIsPrivate } from '#lib/settings/preferences.svelte.js';
  import { toasts } from '#lib/ui/toasts.svelte.js';
  import Avatar from '#lib/ui/primitives/Avatar.svelte';
  import DialogFrame from '#lib/ui/primitives/DialogFrame.svelte';
  import IconButton from '#lib/ui/primitives/IconButton.svelte';

  import { useBookmarks } from '#lib/rooms/bookmarks.svelte.js';
  import { Conversation } from './conversation/conversation.svelte.js';
  import { splitVia } from '#lib/rooms/join-address.js';
  import type { MatrixLink } from '#lib/rooms/matrix-link.js';
  import PageTitle from '#lib/ui/primitives/PageTitle.svelte';
  import MediaViewer, { type MediaItem } from './media/MediaViewer.svelte';
  import { timelineMediaItems } from './media/media-items.js';
  import MembersDrawer from './members/MembersDrawer.svelte';
  import MentionProfile from './members/MentionProfile.svelte';
  import MergeHeaderMenu from './MergeHeaderMenu.svelte';
  import MergeInfoDialog from './MergeInfoDialog.svelte';
  import type { ReplyVersion } from './messages/reply-preview.js';
  import MergeTargetPicker from '#lib/features/composer/MergeTargetPicker.svelte';
  import { PinnedEvents, providePinnedEvents } from './timeline/pinned-events.svelte.js';
  import { provideRoomMemberNames } from './members/room-member-names.js';
  import ScheduledMessages from '#lib/features/composer/ScheduledMessages.svelte';
  import ConversationComposer from './conversation/ConversationComposer.svelte';
  import RoomReadReceipts from './timeline/RoomReadReceipts.svelte';
  import TimelineList from './timeline/TimelineList.svelte';

  interface Props {
    mergeId: string;
  }

  let { mergeId }: Props = $props();

  const core = useCoreClient();
  const personas = usePersonaStore();
  const roomList = useRoomList();
  const timelineOwner = Symbol('merged-room-view');
  const memberLoader = new MergeMemberLoader();
  provideRoomMemberNames({ displayName: memberLoader.displayName });

  // TimelineItem needs both of these as context, or every row crashes.
  // PinnedEvents.loadMany unions pinned ids across every child room (kept
  // in sync with the merge's child set by the effect below).
  const pinnedEvents = new PinnedEvents(core.rpc.timeline);
  providePinnedEvents(pinnedEvents);
  const bookmarks = useBookmarks();
  onMount(() => {
    void bookmarks.load();
  });

  // $derived, since this component instance stays mounted when navigating
  // from one merge straight to another.
  let activeTimeline = $derived(activeMergedTimeline(core, mergeId));
  let timeline = $derived(activeTimeline.timeline);

  let merge = $derived(mergedRooms.merges[mergeId]);
  let mergeName = $derived(merge?.name ?? mergeId);
  let primaryRoom = $derived(
    merge ? roomList.rooms.find((room) => room.room_id === merge.primary) : undefined
  );
  let mergeAvatar = $derived(primaryRoom?.avatar_url ?? null);

  let mentionCount = $derived(
    accountMentionCount(roomList.rooms, roomList.notificationsFor, mergedRooms.merges)
  );
  let pageTitle = $derived(
    mentionCount > 0 ? `(${mentionCount}) ${mergeName} - Sable` : `${mergeName} - Sable`
  );

  let sourceBadges = $derived(buildMergeSourceBadges(merge, roomList.rooms));

  function childEncrypted(roomId: string): boolean | null {
    return sourceBadges.get(roomId)?.encrypted ?? null;
  }

  let composer = $state<ConversationComposer>();
  let timelineList = $state<TimelineList>();
  let mediaEventId = $state<string | null>(null);
  let profileAvatarItem = $state<MediaItem | null>(null);
  let profileAvatarSequence = 0;
  // Set by clicking a reply preview, to scroll the already-loaded merged
  // feed to that message. A merged timeline only ever loads its live tail
  // (MergedTimeline.start takes no anchor), so this stays local component
  // state rather than a URL param.
  let focusEventId = $state<string | null>(null);

  $effect(() => {
    void mergeId;
    focusEventId = null;
  });

  let mediaItems = $derived(
    profileAvatarItem ? [profileAvatarItem] : timelineMediaItems(timeline.items)
  );

  function openMedia(eventId: string): void {
    profileAvatarItem = null;
    mediaEventId = eventId;
  }

  function openProfileAvatar(source: string, displayName: string): void {
    const eventId = `profile-avatar-${String(++profileAvatarSequence)}`;
    profileAvatarItem = {
      kind: 'image',
      filename: displayName,
      caption: null,
      html: null,
      source,
      mime: null,
      width: null,
      height: null,
      size: null,
      blurhash: null,
      thumbnail: null,
      spoiler: null,
      animated: null,
      eventId,
      sender: displayName,
    };
    mediaEventId = eventId;
  }

  function closeMedia(): void {
    mediaEventId = null;
    profileAvatarItem = null;
  }

  function mentionUser(userId: string, name: string): void {
    composer?.insertMention(userId, name);
  }

  function jumpToEvent(eventId: string): void {
    focusEventId = eventId;
  }

  // Mirrors RoomView.svelte's handleMatrixLink for room/event links, whose
  // target room is already embedded in the link and needs no per-item
  // resolution. A user-mention link opens the raw matrix.to href in a new
  // tab, exactly what FormattedBody's own anchor click does when nothing
  // intercepts it at all.
  function handleMatrixLink(link: MatrixLink, anchor: HTMLAnchorElement): void {
    if (link.kind === 'user') {
      window.open(anchor.href, '_blank', 'noopener,noreferrer');
      return;
    }

    const { via } = splitVia(anchor.href);
    const target = roomSectionPath(
      roomList.rooms,
      link.room_id,
      link.kind === 'event' ? link.event_id : null,
      via
    );
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- roomSectionPath() resolves the route itself
    void goto(target);
  }

  function copyEventLink(eventId: string): void {
    void writeEventLink(eventId);
  }

  async function writeEventLink(eventId: string): Promise<void> {
    const roomId = childRoomIdForEvent(timeline.items, timeline.itemRoomIds, eventId);
    if (!roomId) return;
    try {
      const room = roomList.rooms.find((candidate) => candidate.room_id === roomId);
      const alias = room?.canonical_alias ?? null;
      const via = alias ? [] : await core.rpc.rooms.viaServers({ room_id: roomId });
      await navigator.clipboard.writeText(matrixToUrl(alias ?? roomId, via, eventId));
    } catch (error) {
      console.debug('[sable merged room] copy link failed', error);
      toasts.error(i18n.t('errors.copyFailed'));
    }
  }

  function markUnreadFrom(eventId: string): void {
    const target = childEventBefore(timeline.items, timeline.itemRoomIds, eventId);
    if (!target) return;
    void core.rpc.timeline
      .markUnread({ room_id: target.roomId, read_marker: target.eventId })
      .catch((error: unknown) => {
        console.warn('[sable merged room] mark as unread failed', error);
      });
  }

  // Joined string only to stop restarting the timeline on every event
  let childRoomIdsKey = $derived(merge?.children.map((child) => child.roomId).join(',') ?? '');
  let childRoomIds = $derived(merge?.children.map((child) => child.roomId) ?? []);

  $effect(() => {
    const key = childRoomIdsKey;
    const active = activeTimeline;
    const childRoomIds = key === '' ? [] : key.split(',');
    // Read outside `untrack`: the toggle only takes effect by re-subscribing.
    const hiddenEvents = preferences.showHiddenEvents;
    void untrack(() => active.start(timelineOwner, childRoomIds, hiddenEvents));
    return () => {
      void active.stop(timelineOwner);
    };
  });

  let membersLoading = $state(false);
  let membersRun = 0;

  $effect(() => {
    const key = childRoomIdsKey;
    const run = ++membersRun;
    membersLoading = true;
    void untrack(() =>
      memberLoader.load(key === '' ? [] : key.split(','), (roomId) =>
        core.rpc.members.list({ room_id: roomId, memberships: [] })
      )
    ).finally(() => {
      if (run === membersRun) membersLoading = false;
    });
  });

  let members = $derived(combineMergeMembers(childRoomIds.map(memberLoader.membersFor)));
  let membersOpen = $state(false);

  async function loadMembership(membership: MembershipView): Promise<MemberView[]> {
    const lists = await Promise.all(
      childRoomIds.map((roomId) =>
        core.rpc.members.list({ room_id: roomId, memberships: [membership] })
      )
    );
    return combineMergeMembers(lists);
  }

  let profileOpen = $state(false);
  let profileUserId = $state<string | null>(null);
  let profileChildRoomId = $state<string | null>(null);
  let profileAnchor = $state<HTMLElement | null>(null);
  let profile = $state<ProfileView | null>(null);
  let profileFailed = $state(false);
  let profileRequestId = 0;

  // The profile card acts on a single room: the child it was opened from,
  // or else the first child the user is a member of.
  let profileRoomId = $derived(
    profileChildRoomId ??
      childRoomIds.find((roomId) =>
        memberLoader.membersFor(roomId).some((member) => member.user_id === profileUserId)
      ) ??
      merge?.primary ??
      ''
  );
  let profileMember = $derived(
    memberLoader.membersFor(profileRoomId).find((member) => member.user_id === profileUserId) ??
      members.find((member) => member.user_id === profileUserId) ??
      null
  );

  // The profile card is read in the room the sender wrote in: the source room
  // of their newest message in this merged timeline, if there is one.
  function onSenderProfile(userId: string, anchor: HTMLElement): void {
    openProfile(userId, anchor, senderRoomId(userId));
  }

  function senderRoomId(userId: string): string | undefined {
    const sent = [...timeline.items].reverse().find((item) => item.sender === userId);
    return sent ? timeline.itemRoomIds.get(sent) : undefined;
  }

  function openProfile(userId: string, anchor: HTMLElement, childRoomId?: string): void {
    const requestId = ++profileRequestId;
    profileUserId = userId;
    profileChildRoomId = childRoomId ?? null;
    profileAnchor = anchor;
    profileOpen = true;
    profile = null;
    profileFailed = false;
    void core
      .userProfile(userId)
      .then((nextProfile) => {
        if (profileRequestId === requestId) profile = nextProfile;
      })
      .catch(() => {
        if (profileRequestId === requestId) profileFailed = true;
      });
  }

  function closeProfile(): void {
    profileRequestId += 1;
    profileOpen = false;
    profileUserId = null;
    profileChildRoomId = null;
    profileAnchor = null;
    profile = null;
    profileFailed = false;
  }

  let unread = $derived(merge ? mergeHasUnread(merge, roomList.unreadForMerge) : false);

  function markConversationRead(): void {
    if (merge) markMergeRead(merge, roomList.rooms, core.rpc.timeline, readReceiptIsPrivate());
  }

  function markConversationUnread(): void {
    if (merge) markMergeUnread(merge, roomList.rooms, core.rpc.timeline);
  }

  $effect(() => {
    const key = childRoomIdsKey;
    void pinnedEvents.loadMany(key === '' ? [] : key.split(','));
  });

  function requestHistory(): Promise<boolean> {
    return timeline.paginateBackward(25);
  }

  async function requestFuture(): Promise<void> {
    await timeline.paginateForward(25);
  }

  // Send-target picker's active target
  const targetController = new MergeTargetController();

  // Trigger 1 - navigating into the merge
  let openedFor: string | null = null;
  $effect(() => {
    const id = mergeId;
    const current = mergedRooms.merges[id];
    if (!current || openedFor === id) return;
    openedFor = id;
    targetController.open(
      current,
      untrack(() => roomList.rooms)
    );
  });

  let trackedAutoFollow: boolean | undefined;
  $effect(() => {
    const enabled = merge?.autoFollow;
    const turnedOn = enabled === true && trackedAutoFollow === false;
    trackedAutoFollow = enabled;
    if (!turnedOn) return;
    const current = mergedRooms.merges[mergeId];
    if (current)
      targetController.open(
        current,
        untrack(() => roomList.rooms)
      );
  });

  // RoomOrForumPage.svelte redirects a deep link to a hidden child room
  // here, carrying which child as ?child=. Locks the picker to it like a
  // reply/edit lock would
  let lockedChildFor: string | null = null;
  $effect(() => {
    const id = mergeId;
    const current = merge;
    if (!current || openedFor !== id) return;
    const requested = page.url.searchParams.get('child');
    const key = requested ? `${id}:${requested}` : null;
    if (!requested || key === lockedChildFor) return;
    if (!current.children.some((child) => child.roomId === requested)) return;
    lockedChildFor = key;
    pickTarget(requested);
  });

  // A notification tap arrives here through RoomOrForumPage.svelte's
  // redirect, which carries the event id in page state. The feed focuses it
  // once, then the id leaves page state so back and reload do not re-jump.
  let landedEventId: string | null = null;
  $effect(() => {
    const id = mergeId;
    const current = merge;
    if (!current || openedFor !== id) return;
    const notified = page.state.notified;
    if (typeof notified !== 'string' || notified === '') return;
    if (landedEventId === notified) return;
    landedEventId = notified;
    jumpToEvent(notified);
    void setPageState({ ...page.state, notified: undefined }, true);
  });

  // Trigger 2 - a new inbound message while already open. No-op until the
  // timeline's first snapshot loads, and unless autoFollow is on.
  $effect(() => {
    targetController.observeItems(
      merge?.autoFollow ?? false,
      timeline.hasSnapshot,
      timeline.items,
      timeline.itemRoomIds
    );
  });

  // Pinned mode (autoFollow off) reads lastManualTarget live rather than a
  // frozen value. Empty only before merge has resolved at all.
  let activeTargetRoomId = $derived(
    merge === undefined
      ? ''
      : merge.autoFollow
        ? (targetController.target ?? merge.lastManualTarget)
        : merge.lastManualTarget
  );
  let activeTargetRoom = $derived(
    roomList.rooms.find((room) => room.room_id === activeTargetRoomId)
  );
  let activeTargetRoomName = $derived(activeTargetRoom?.name ?? activeTargetRoomId);

  // A manual pick persists lastManualTarget and also moves targetController,
  // so it takes effect immediately even while autoFollow is on.
  function pickTarget(roomId: string): void {
    try {
      mergedRooms.pickManualTarget(mergeId, roomId);
    } catch (error) {
      console.warn('[sable merged room] pick target failed', error);
      return;
    }
    targetController.pick(roomId);
  }

  // Only .items is read here, so this exposes just that getter.
  const conversation = new Conversation({
    core,
    personas,
    timeline: {
      get items() {
        return timeline.items;
      },
    },
    roomId: () => activeTargetRoomId,
    itemRoomId: (item) => timeline.itemRoomIds.get(item),
    encrypted: () => activeTargetRoom?.encrypted ?? null,
  });

  $effect(() => {
    void mergeId;
    conversation.forgetRequestedDetails();
  });

  // The SDK loads a replied-to event lazily, so a reply preview stays blank
  // until it is asked for.
  $effect(() => {
    conversation.fetchMissingReplyDetails();
  });

  let typingUsers = $derived(
    preferences.hideTypingIndicators
      ? []
      : mergeTypingUsers(
          childRoomIds,
          (roomId) => roomList.typingUserIds(roomId),
          memberLoader.membersFor
        )
  );

  let timelineAtBottom = $state(true);
  let receiptsOpen = $state(false);
  let showReceiptFooter = $derived(
    !preferences.hideReadReceipts && preferences.readReceiptPlacement === 'room'
  );
  // Receipts on the latest message, from the child room that message lives in.
  let latestReceipts = $derived.by(() => {
    if (!showReceiptFooter) return null;
    const userId = core.session?.user_id;
    for (let index = timeline.items.length - 1; index >= 0; index -= 1) {
      const item = timeline.items[index];
      if (!item.event_id) continue;
      const roomId = timeline.itemRoomIds.get(item);
      if (roomId === undefined) return null;
      return { roomId, readers: item.read_by.filter((readerId) => readerId !== userId) };
    }
    return null;
  });
  let latestReadBy = $derived(latestReceipts?.readers ?? []);
  let receiptMembers = $derived(
    latestReceipts
      ? memberLoader
          .membersFor(latestReceipts.roomId)
          .filter((member) => latestReadBy.includes(member.user_id))
      : []
  );

  function openReceiptProfile(userId: string, anchor: HTMLElement): void {
    openProfile(userId, anchor, latestReceipts?.roomId);
  }

  // The room an event of this merged timeline lives in.
  function roomOfEvent(eventId: string): string | undefined {
    const item = timeline.items.find((entry) => entry.event_id === eventId);
    return item ? timeline.itemRoomIds.get(item) : undefined;
  }

  // Locks the picker to the message's own room before replying/editing,
  // so the eventual send doesn't land in the wrong outbound room.
  function onReply(eventId: string, version?: ReplyVersion): void {
    const roomId = roomOfEvent(version?.of ?? eventId);
    if (roomId) pickTarget(roomId);
    conversation.reply(eventId, version);
  }

  function onEdit(
    eventId: string,
    body: string,
    html: string | null,
    mediaCaption?: boolean
  ): void {
    const roomId = roomOfEvent(eventId);
    if (roomId) pickTarget(roomId);
    conversation.edit(eventId, body, html, mediaCaption);
  }

  function onEditLast(): void {
    const last = conversation.lastOwnMessage();
    if (!last) return;
    onEdit(last.itemId, last.body, last.html);
  }

  // Active send target
  let permissions = $state<RoomPermissionsView | null>(null);
  $effect(() => {
    const target = activeTargetRoomId;
    permissions = null;
    if (!target) return;
    let current = true;
    void core.rpc.members
      .permissions({ room_id: target })
      .then((next) => {
        if (current) permissions = next;
      })
      .catch((error: unknown) => {
        console.debug('[sable merged room] permissions unavailable', error);
      });
    return () => {
      current = false;
    };
  });

  // Fans a read receipt out to whichever event was most recently read in
  // each child room. Isn't read reactively so not using SvelteMap
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- see comment above
  const lastSentPerChild = new Map<string, string>();

  async function markRead(eventId: string): Promise<void> {
    const perChild = childReadReceipts(timeline.items, timeline.itemRoomIds, eventId);
    if (perChild === null) return;

    const targets: [roomId: string, eventId: string][] = [];
    for (const [childRoomId, childEventId] of perChild) {
      if (lastSentPerChild.get(childRoomId) === childEventId) continue;
      targets.push([childRoomId, childEventId]);
    }
    if (targets.length === 0) return;

    await Promise.allSettled(
      targets.map(async ([childRoomId, childEventId]) => {
        try {
          await core.rpc.timeline.markRead({
            room_id: childRoomId,
            event_id: childEventId,
            private_receipt: readReceiptIsPrivate(),
            thread_root: null,
            subscription: null,
            fully_read: false,
          });
          lastSentPerChild.set(childRoomId, childEventId);
        } catch (error) {
          console.warn('[sable merged room] mark read failed', childRoomId, error);
        }
      })
    );
  }

  function goBack(): void {
    void goto(resolve('/(app)/direct'));
  }

  let infoOpen = $state(false);

  // Searches every child room of this merge at once: one `in:` token per
  // child (the existing room filter unions them). Room ids resolve exactly,
  // so two children that share a display name cannot be confused.
  function openSearch(): void {
    const query = childRoomIds.map((roomId) => `in:${roomId}`).join(' ');
    const target = `${resolve('/(app)/search')}?q=${encodeURIComponent(`${query} `)}`;
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- target is built from resolve()
    goto(target).catch(() => {
      window.location.assign(target);
    });
  }
</script>

<PageTitle title={pageTitle} />

<main class="merged-room" aria-label={i18n.t('timeline.label')} data-inset-owner="top bottom">
  <header class="merged-room-header">
    <IconButton
      class="back-button"
      variant="ghost"
      size="small"
      label={i18n.t('timeline.back')}
      onclick={goBack}
    >
      <BackIcon />
    </IconButton>
    <Avatar
      class="merged-room-avatar"
      id={mergeId}
      src={mergeAvatar}
      name={mergeName}
      size="small"
    />
    <div class="merged-room-identity">
      <h1>{mergeName}</h1>
    </div>
    <div class="merged-room-actions">
      <IconButton
        class="search-button"
        variant="ghost"
        size="small"
        label={i18n.t('common.searchMessages')}
        onclick={openSearch}
      >
        <MagnifyingGlassIcon />
      </IconButton>
      <IconButton
        class="merge-info-button"
        variant="ghost"
        size="small"
        label={i18n.t('mergeInfo.open')}
        onclick={() => {
          infoOpen = true;
        }}
      >
        <InfoIcon />
      </IconButton>
      <MergeHeaderMenu
        {unread}
        onMarkRead={markConversationRead}
        onMarkUnread={markConversationUnread}
        onMembers={() => {
          membersOpen = true;
        }}
      />
    </div>
  </header>
  {#key mergeId}
    <TimelineList
      bind:this={timelineList}
      {timeline}
      itemRoomIds={timeline.itemRoomIds}
      {sourceBadges}
      membersFor={memberLoader.membersFor}
      encryptedFor={childEncrypted}
      {focusEventId}
      onRequestHistory={requestHistory}
      onRequestFuture={requestFuture}
      onRead={markRead}
      onMatrixLink={handleMatrixLink}
      onCopyLink={copyEventLink}
      onMarkUnread={markUnreadFrom}
      {onSenderProfile}
      onMentionUser={mentionUser}
      onRetrySend={conversation.retrySend}
      onCancelSend={conversation.cancelSend}
      onToggleReaction={conversation.toggleReaction}
      onDelete={conversation.redact}
      {onReply}
      {onEdit}
      onJumpToEvent={jumpToEvent}
      onOpenMedia={openMedia}
      onVotePoll={conversation.votePoll}
      onEndPoll={conversation.endPoll}
      readOnly={permissions ? !permissions.can_post : false}
      canRedactOthers={permissions?.can_redact_others ?? false}
      currentUserId={core.session?.user_id ?? null}
      scrollLocked={profileOpen || receiptsOpen}
      {typingUsers}
      footTrailingVisible={showReceiptFooter && timelineAtBottom && latestReadBy.length > 0}
      bind:nearLatest={timelineAtBottom}
    >
      {#snippet footTrailing()}
        {#if showReceiptFooter}
          <RoomReadReceipts
            bind:open={receiptsOpen}
            readers={latestReadBy}
            members={receiptMembers}
            visible={timelineAtBottom}
            onMemberProfile={openReceiptProfile}
          />
        {/if}
      {/snippet}
    </TimelineList>
  {/key}
  {#if merge}
    <div class="composer-dock" onfocusin={(event) => timelineList?.composerFocused(event)}>
      {#key mergeId}
        <ScheduledMessages roomId={activeTargetRoomId} roomIds={childRoomIds} />
        <ConversationComposer
          bind:this={composer}
          {conversation}
          roomId={activeTargetRoomId}
          onSchedule={conversation.schedule}
          roomName={activeTargetRoomName}
          draftScope={mergeId}
          readOnly={permissions ? !permissions.can_post : false}
          encrypted={activeTargetRoom?.encrypted ?? null}
          onDeleteEdited={(eventId, reason) => {
            conversation.redact(eventId, reason);
          }}
          {onEditLast}
        >
          {#snippet targetPicker()}
            <MergeTargetPicker
              children={merge.children}
              rooms={roomList.rooms}
              activeRoomId={activeTargetRoomId}
              autoFollow={merge.autoFollow}
              onPick={pickTarget}
              onToggleAutoFollow={(enabled) => {
                mergedRooms.setAutoFollow(mergeId, enabled);
              }}
            />
          {/snippet}
        </ConversationComposer>
      {/key}
    </div>
  {/if}

  {#if mediaEventId}
    <MediaViewer items={mediaItems} selectedEventId={mediaEventId} onClose={closeMedia} />
  {/if}
</main>

<DialogFrame bind:open={membersOpen} variant="drawer">
  <MembersDrawer
    {members}
    loading={membersLoading}
    modal
    {loadMembership}
    onClose={() => {
      membersOpen = false;
    }}
    onMemberProfile={openProfile}
  />
</DialogFrame>

<MentionProfile
  open={profileOpen}
  onOpenChange={(open: boolean) => {
    if (open) profileOpen = true;
    else closeProfile();
  }}
  userId={profileUserId}
  anchor={profileAnchor}
  member={profileMember}
  roomId={profileRoomId}
  {profile}
  failed={profileFailed}
  onAvatarClick={openProfileAvatar}
  onMatrixLink={handleMatrixLink}
/>

<MergeInfoDialog
  open={infoOpen}
  {mergeId}
  onOpenChange={(next) => {
    infoOpen = next;
  }}
/>

<style>
  .merged-room {
    --ghost-hover: var(--surface-container-hover);
    --ghost-active: var(--surface-container-active);

    background: var(--surface-container);
    display: flex;
    flex: 1;
    flex-direction: column;
    height: 100%;
    min-height: 0;
    min-width: 0;
    position: relative;
  }

  .composer-dock {
    flex: 0 0 auto;
    padding-bottom: max(var(--space-200), var(--edge-inset-bottom));
  }

  .merged-room-header {
    align-items: center;
    background: var(--surface-container);
    border-bottom: var(--border-width) solid var(--surface-container-line);
    display: flex;
    flex: 0 0 auto;
    gap: var(--space-250);
    min-height: calc(3.5rem + var(--edge-inset-top));
    padding: var(--edge-inset-top) var(--page-gutter) 0;
  }

  .merged-room-identity {
    display: grid;
    flex: 1;
    min-width: 0;
  }

  .merged-room-actions {
    align-items: center;
    display: flex;
    flex: 0 0 auto;
    gap: var(--space-050);
  }

  .merged-room-header h1 {
    font-size: var(--font-size-heading);
    line-height: var(--line-height-heading);
    margin: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  :global(.avatar-root.merged-room-avatar) {
    display: none;
  }

  @media (--app-layout) {
    .composer-dock {
      box-sizing: border-box;
      display: flex;
      flex-direction: column;
      justify-content: center;
      margin-block-start: calc(-1 * var(--space-300));
      min-height: var(--sidebar-footer-height);
      padding-block: var(--space-300);
    }

    :global(.merged-room-header .back-button) {
      display: none;
    }

    :global(.avatar-root.merged-room-avatar) {
      display: inline-flex;
    }
  }
</style>
