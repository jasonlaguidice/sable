<script lang="ts">
  import { copyText } from '#lib/platform/clipboard.js';
  import { goto } from '$app/navigation';
  import type { NotificationModeView, RoomListItemView, RoomTag } from '#src/generated/protocol';
  import ArrowLineUpIcon from 'phosphor-svelte/lib/ArrowLineUpIcon';
  import ArrowUpIcon from 'phosphor-svelte/lib/ArrowUpIcon';
  import ArrowDownIcon from 'phosphor-svelte/lib/ArrowDownIcon';
  import BellIcon from 'phosphor-svelte/lib/BellIcon';
  import ChatCircleIcon from 'phosphor-svelte/lib/ChatCircleIcon';
  import CircleDashedIcon from 'phosphor-svelte/lib/CircleDashedIcon';
  import ChecksIcon from 'phosphor-svelte/lib/ChecksIcon';
  import DotsThreeVerticalIcon from 'phosphor-svelte/lib/DotsThreeVerticalIcon';
  import EyeSlashIcon from 'phosphor-svelte/lib/EyeSlashIcon';
  import FingerprintIcon from 'phosphor-svelte/lib/FingerprintIcon';
  import FlagIcon from 'phosphor-svelte/lib/FlagIcon';
  import GearIcon from 'phosphor-svelte/lib/GearIcon';
  import ImageIcon from 'phosphor-svelte/lib/ImageIcon';
  import GlobeIcon from 'phosphor-svelte/lib/GlobeIcon';
  import LinkIcon from 'phosphor-svelte/lib/LinkIcon';
  import ListBulletsIcon from 'phosphor-svelte/lib/ListBulletsIcon';
  import PushPinIcon from 'phosphor-svelte/lib/PushPinIcon';
  import PushPinSlashIcon from 'phosphor-svelte/lib/PushPinSlashIcon';
  import SignInIcon from 'phosphor-svelte/lib/SignInIcon';
  import SignOutIcon from 'phosphor-svelte/lib/SignOutIcon';
  import StarIcon from 'phosphor-svelte/lib/StarIcon';
  import StackIcon from 'phosphor-svelte/lib/StackIcon';
  import UserPlusIcon from 'phosphor-svelte/lib/UserPlusIcon';
  import UsersThreeIcon from 'phosphor-svelte/lib/UsersThreeIcon';

  import RoomInviteDialog from '#lib/features/room/RoomInviteDialog.svelte';
  import MergeDissolveDialog from '#lib/features/room/MergeDissolveDialog.svelte';
  import MergeInfoDialog from '#lib/features/room/MergeInfoDialog.svelte';
  import MergeCreateDialog from './MergeCreateDialog.svelte';
  import RoomNotificationSubmenu from '#lib/features/room/RoomNotificationSubmenu.svelte';
  import { spaceTimelinePath } from '#lib/features/room/event-timeline.js';

  import { useCoreClient } from '#lib/core/context.js';
  import { joinRoom } from '#lib/core/api/rooms.js';
  import { i18n } from '#lib/i18n.js';
  import {
    markMergeRead,
    markMergeUnread,
    mergeHasUnread,
  } from '#lib/features/merge/merge-actions.js';
  import { mergePath } from '#lib/features/merge/merge-navigation.js';
  import {
    mergeNotificationMode,
    restoreRoomModes,
    setMergeNotificationMode,
    type RoomModeSnapshot,
  } from '#lib/features/merge/merge-notifications.js';
  import { mergeUnreadDot, setMergeUnreadDot } from '#lib/features/merge/merge-unread-dot.js';
  import { copyRoomLink } from '#lib/rooms/permalink.js';
  import IconButton from '#lib/ui/primitives/IconButton.svelte';
  import type { MergedRoom } from '#lib/rooms/merged-rooms.svelte.js';
  import { setUnreadDot, unreadDot, type UnreadDot } from '#lib/rooms/quiet-rooms.svelte.js';
  import { useRoomList } from '#lib/rooms/room-list.svelte.js';
  import { preferences } from '#lib/settings/preferences.svelte.js';
  import { toasts } from '#lib/ui/toasts.svelte.js';
  import type { CursorAnchor } from '#lib/ui/cursor-anchor.js';
  import ActionMenu from '#lib/ui/primitives/ActionMenu.svelte';
  import ActionMenuItem from '#lib/ui/primitives/ActionMenuItem.svelte';
  import ActionMenuSub from '#lib/ui/primitives/ActionMenuSub.svelte';
  import ActionMenuSeparator from '#lib/ui/primitives/ActionMenuSeparator.svelte';
  import { untrack } from 'svelte';
  import { SvelteMap, SvelteSet } from 'svelte/reactivity';

  import IconContext from 'phosphor-svelte/lib/IconContext';

  import AddToSpaceDialog from './AddToSpaceDialog.svelte';
  import { dmSpaces } from '#lib/rooms/dm-spaces.svelte.js';
  import { wouldCreateCycle } from './add-to-space.js';
  import { markRoomUnread, markRoomsRead } from './nav-rooms.js';

  interface Props {
    // Exactly one of room/merge is passed: a real room's row passes room,
    // a synthetic merged-room row passes merge. Most room-only sections
    // below check for room's presence directly.
    room?: RoomListItemView;
    merge?: MergedRoom;
    parentSpaceId?: string | null;
    open?: boolean;
    anchor?: HTMLElement | CursorAnchor | null;
    align?: 'start' | 'end';
    side?: 'bottom' | 'right';
    // Room-only: a merge has no settings surface beyond "Merge Settings" and
    // dissolves through its own control, so neither callback is needed for it.
    onSettings?: (room: RoomListItemView) => void;
    onLeave?: (room: RoomListItemView) => void;
    onLobby?: (room: RoomListItemView) => void;
    onMoveUp?: () => void;
    onMoveDown?: () => void;
    onPin?: () => void;
    onUnpin?: () => void;
    onRemoveFromFolder?: () => void;
    onChangeIcon?: () => void;
  }

  let {
    room,
    merge,
    parentSpaceId = null,
    open = $bindable(false),
    anchor = null,
    align = 'end',
    side = 'bottom',
    onSettings,
    onLeave,
    onLobby,
    onMoveUp,
    onMoveDown,
    onPin,
    onUnpin,
    onRemoveFromFolder,
    onChangeIcon,
  }: Props = $props();
  const core = useCoreClient();
  const roomList = useRoomList();

  // The core enriches tags once per room per subscription, so a toggle has to
  // hold its own answer until the next enrichment.
  const pendingTags = new SvelteMap<RoomTag, boolean>();

  let favourite = $derived(
    room ? (pendingTags.get('favourite') ?? room.tags.includes('favourite')) : false
  );
  let parentSpace = $derived(roomList.byId(parentSpaceId) ?? null);
  let addableSpaces = $derived.by(() => {
    if (!room) return [];
    const currentRoomId = room.room_id;
    return roomList.rooms.filter(
      (candidate) =>
        candidate.room_kind === 'space' &&
        candidate.state === 'joined' &&
        candidate.room_id !== currentRoomId &&
        !candidate.space_children.some((child) => child.room_id === currentRoomId) &&
        !wouldCreateCycle(roomList.rooms, candidate.room_id, currentRoomId)
    );
  });

  // The rooms a room's "mark as read" affects: a space's whole descendant
  // tree, or just itself.
  let readable = $derived.by((): RoomListItemView[] => {
    if (!room) return [];
    if (room.room_kind !== 'space') return [room];
    return (roomList.section(room.room_id)?.descendants ?? []).flatMap(
      (roomId) => roomList.byId(roomId) ?? []
    );
  });
  let unread = $derived(
    merge
      ? mergeHasUnread(merge, roomList.unreadForMerge)
      : readable.some((entry) => entry.unread > 0 || entry.highlight > 0 || entry.marked_unread)
  );
  const unreadDotChoices: { dot: UnreadDot; label: string }[] = [
    { dot: 'default', label: 'room.unreadDotDefault' },
    { dot: 'show', label: 'room.unreadDotShow' },
    { dot: 'hide', label: 'room.unreadDotHide' },
  ];
  let dot = $derived(room ? unreadDot(room.room_id) : 'default');
  let quietBySpace = $derived(
    room !== undefined && dot === 'default' && roomList.quietRoomIds.has(room.room_id)
  );

  // "Merge with…" only makes sense on a DM row, and only once there's at
  // least one other joined DM to offer it with.
  let mergeCandidatesAvailable = $derived.by(() => {
    if (!room) return false;
    const currentRoomId = room.room_id;
    return roomList.rooms.some(
      (candidate) =>
        candidate.state === 'joined' && candidate.is_direct && candidate.room_id !== currentRoomId
    );
  });

  const mergeNotificationModes: readonly { mode: NotificationModeView; label: string }[] = [
    { mode: 'all', label: 'room.notifyAll' },
    { mode: 'mentions', label: 'room.notifyMentions' },
    { mode: 'mute', label: 'room.notifyMute' },
  ];

  // `byId` is a method on the room list: every merge helper gets it through
  // this wrapper so the lookup keeps its receiver.
  let mergedMode = $derived(
    merge ? mergeNotificationMode(merge, (id) => roomList.byId(id)) : undefined
  );

  // A merge's dot state is the state its joined children agree on, or
  // 'mixed' while they disagree, which leaves nothing checked.
  let mergedDot = $derived(
    merge ? mergeUnreadDot(merge, (id) => roomList.byId(id), unreadDot) : 'mixed'
  );

  function undoModes(snapshot: RoomModeSnapshot, message: string): void {
    toasts.undoable(message, {
      label: i18n.t('common.undo'),
      onUndo: () => {
        restoreRoomModes(core, snapshot).catch(report);
      },
    });
  }

  function applyMergeMode(target: MergedRoom, mode: NotificationModeView): void {
    setMergeNotificationMode(core, target, (id) => roomList.byId(id), mode)
      .then((snapshot) => {
        if (snapshot.roomIds.length === 0) return;
        undoModes(snapshot, i18n.t('room.mergeModeApplied', { count: snapshot.roomIds.length }));
      })
      .catch(report);
  }

  // A pick in the merge's dot submenu writes every child, not only the
  // joined ones: a child's dot state survives its absence from the room list.
  function applyMergeDot(target: MergedRoom, dot: UnreadDot): void {
    setMergeUnreadDot(
      target.children.map((child) => child.roomId),
      dot,
      setUnreadDot
    );
  }

  const manageable = new SvelteSet<string>();
  let manageableRun = 0;

  function readManageableSpaces(): void {
    const candidates = [...addableSpaces.map((space) => space.room_id), parentSpaceId].filter(
      (id): id is string => id !== null
    );

    const run = ++manageableRun;
    manageable.clear();
    for (const spaceId of candidates) {
      void core.rpc.members
        .permissions({ room_id: spaceId })
        .then((permissions) => {
          if (run !== manageableRun || !permissions.can_manage_children) return;
          manageable.add(spaceId);
        })
        .catch((error: unknown) => {
          console.debug('[sable room] space permissions unavailable', error);
        });
    }
  }

  function readInvitePermission(): void {
    if (!room) return;

    const run = ++inviteRun;
    canInvite = false;
    void core.rpc.members
      .permissions({ room_id: room.room_id })
      .then((permissions) => {
        if (run !== inviteRun) return;
        canInvite = permissions.can_invite;
      })
      .catch((error: unknown) => {
        console.debug('[sable room] room permissions unavailable', error);
      });
  }

  let privateSpaceIds = $derived(room?.is_direct ? dmSpaces.spacesOf(room.room_id) : []);
  let offeredSpaces = $derived(
    room?.is_direct ? addableSpaces : addableSpaces.filter((space) => manageable.has(space.room_id))
  );
  let removableParent = $derived(
    parentSpace !== null &&
      (privateSpaceIds.includes(parentSpace.room_id) || manageable.has(parentSpace.room_id))
      ? parentSpace
      : null
  );

  let joinableParents = $state.raw<{ room_id: string; via: string[]; name: string | null }[]>([]);
  let parentsRun = 0;

  function readParents(): void {
    if (!room) return;

    const run = ++parentsRun;
    joinableParents = [];
    void core.rpc.spaces
      .unjoinedSpaceParents({ room_id: room.room_id })
      .then((parents) => {
        if (run !== parentsRun) return;
        joinableParents = parents.map((parent) => ({ ...parent, name: null }));
        for (const parent of parents) {
          void core.rpc.rooms
            .preview({ address: parent.room_id, via: parent.via })
            .then((preview) => {
              if (run !== parentsRun) return;
              joinableParents = joinableParents.map((entry) =>
                entry.room_id === parent.room_id ? { ...entry, name: preview.name } : entry
              );
            })
            .catch((error: unknown) => {
              console.debug('[sable room] parent space preview unavailable', error);
            });
        }
      })
      .catch((error: unknown) => {
        console.debug('[sable room] parent spaces unavailable', error);
      });
  }

  function joinParent(parent: { room_id: string; via: string[] }): void {
    void joinRoom(core.rpc, parent.room_id, parent.via).catch(report);
  }

  let opened = $state(false);
  let addToSpaceOpen = $state(false);
  let mergeCreateOpen = $state(false);
  let mergeSettingsOpen = $state(false);
  let mergeDissolveOpen = $state(false);
  let inviteOpen = $state(false);
  let canInvite = $state(false);
  let inviteRun = 0;

  $effect(() => {
    if (!open) return;
    opened = true;
    untrack(readManageableSpaces);
    untrack(readInvitePermission);
    untrack(readParents);
  });

  function report(error: unknown): void {
    console.warn('[sable room] room action failed', error);
    toasts.error(i18n.t('errors.actionFailed'));
  }

  function toggleTag(tag: RoomTag, current: boolean): void {
    if (!room) return;

    const next = !current;
    pendingTags.set(tag, next);
    void core.rpc.rooms
      .setTag({ room_id: room.room_id, tag, set: next })
      .catch((error: unknown) => {
        pendingTags.delete(tag);
        report(error);
      });
  }

  function setDirect(direct: boolean): void {
    if (!room) return;
    void core.rpc.account.setDirect({ room_id: room.room_id, direct, user_id: null }).catch(report);
  }

  function addToSpaces(spaceIds: string[]): void {
    if (!room) return;
    if (room.is_direct) {
      void dmSpaces.set(room.room_id, [...privateSpaceIds, ...spaceIds]).catch(report);
      return;
    }
    for (const spaceId of spaceIds) {
      void core.rpc.spaces
        .add({ space_id: spaceId, room_id: room.room_id, suggested: null })
        .catch(report);
    }
  }

  function removeFromSpace(spaceId: string): void {
    if (!room) return;
    if (privateSpaceIds.includes(spaceId)) {
      void dmSpaces
        .set(
          room.room_id,
          privateSpaceIds.filter((id) => id !== spaceId)
        )
        .catch(report);
      return;
    }
    void core.rpc.spaces.remove({ space_id: spaceId, room_id: room.room_id }).catch(report);
  }

  // Navigates to the merge MergeCreateDialog just created, to keep the user's
  // view valid once the source room's own row disappears. async so the
  // dialog's apply() can await it before closing.
  async function openCreatedMerge(mergeId: string): Promise<void> {
    try {
      // eslint-disable-next-line svelte/no-navigation-without-resolve -- mergePath() resolves the route itself
      await goto(mergePath(mergeId));
    } catch (error) {
      report(error);
    }
  }

  function markRead(): void {
    if (merge) {
      markMergeRead(merge, roomList.rooms, core.rpc.timeline);
      return;
    }
    if (!room) return;
    markRoomsRead(readable, core.rpc.timeline);
  }

  function markUnread(): void {
    if (merge) {
      markMergeUnread(merge, roomList.rooms, core.rpc.timeline);
      return;
    }
    if (!room) return;
    markRoomUnread(room.room_id, core.rpc.timeline);
  }

  async function copyId(): Promise<void> {
    if (!room) return;
    try {
      await copyText(room.room_id);
      toasts.info(i18n.t('common.copied'));
    } catch (error) {
      console.debug('[sable room] copy id failed', error);
      toasts.error(i18n.t('errors.copyFailed'));
    }
  }
</script>

{#snippet optionsTrigger({ props }: { props: Record<string, unknown> })}
  <IconButton
    {...props}
    variant="ghost"
    size="small"
    class="room-options-trigger selection-open"
    label={i18n.t('room.menuLabel')}
  >
    <DotsThreeVerticalIcon />
  </IconButton>
{/snippet}

<ActionMenu
  bind:open
  label={i18n.t('room.menuLabel')}
  class="room-options-menu"
  {anchor}
  {side}
  {align}
  trigger={anchor ? undefined : optionsTrigger}
>
  <IconContext values={{ 'aria-hidden': 'true' }}>
    {#if room?.room_kind === 'space' || unread}
      <ActionMenuItem disabled={!unread} onSelect={markRead}>
        <ChecksIcon />
        {i18n.t('common.markAsRead')}
      </ActionMenuItem>
    {:else}
      <ActionMenuItem onSelect={markUnread}>
        <CircleDashedIcon />
        {i18n.t('room.menuMarkUnread')}
      </ActionMenuItem>
    {/if}
    <ActionMenuSeparator />
    {#if room}
      <ActionMenuItem
        onSelect={() => {
          toggleTag('favourite', favourite);
        }}
      >
        <StarIcon weight={favourite ? 'fill' : 'regular'} />
        {i18n.t('room.menuFavourite')}
      </ActionMenuItem>
      <ActionMenuSub label={i18n.t('room.menuUnreadDot')} class="room-options-menu">
        {#snippet trigger()}
          <EyeSlashIcon />
          {i18n.t('room.menuUnreadDot')}
        {/snippet}
        {#each unreadDotChoices as choice (choice.dot)}
          {@const selected = dot === choice.dot}
          {@const hiddenBySpace = quietBySpace && choice.dot === 'hide'}
          <ActionMenuItem
            checked={selected}
            disabled={hiddenBySpace}
            onSelect={() => {
              setUnreadDot(room.room_id, choice.dot);
            }}
          >
            <span class="menu-check" aria-hidden="true">{selected ? '✓' : ''}</span>
            <span>{i18n.t(hiddenBySpace ? 'room.menuUnreadHiddenBySpace' : choice.label)}</span>
          </ActionMenuItem>
        {/each}
      </ActionMenuSub>

      {#if room.is_direct}
        <ActionMenuItem
          onSelect={() => {
            setDirect(false);
          }}
        >
          <ChatCircleIcon />
          {i18n.t('room.menuConvertToRoom')}
        </ActionMenuItem>
        {#if mergeCandidatesAvailable}
          <ActionMenuItem
            onSelect={() => {
              mergeCreateOpen = true;
            }}
          >
            <StackIcon />
            {i18n.t('room.menuMergeWith')}
          </ActionMenuItem>
        {/if}
      {:else if room.room_kind !== 'space'}
        <ActionMenuItem
          onSelect={() => {
            setDirect(true);
          }}
        >
          <ChatCircleIcon />
          {i18n.t('room.menuConvertToDirect')}
        </ActionMenuItem>
      {/if}
    {:else if merge}
      <ActionMenuItem
        onSelect={() => {
          mergeSettingsOpen = true;
        }}
      >
        <StackIcon />
        {i18n.t('room.menuMergeSettings')}
      </ActionMenuItem>
    {/if}

    <ActionMenuSeparator />

    {#if room}
      <ActionMenuItem
        disabled={!canInvite}
        onSelect={() => {
          inviteOpen = true;
        }}
      >
        <UserPlusIcon />
        {i18n.t('room.menuInvite')}
      </ActionMenuItem>
      {#if room.room_kind === 'space' && onLobby}
        <ActionMenuItem
          onSelect={() => {
            onLobby(room);
          }}
        >
          <FlagIcon />
          {i18n.t('nav.lobby')}
        </ActionMenuItem>
      {/if}
      {#if room.room_kind === 'space'}
        <ActionMenuItem
          onSelect={() => {
            // eslint-disable-next-line svelte/no-navigation-without-resolve -- spaceTimelinePath() resolves the route itself
            void goto(spaceTimelinePath(room, roomList.rooms));
          }}
        >
          <ListBulletsIcon />
          {i18n.t('room.menuShowSpaceTimeline')}
        </ActionMenuItem>
      {/if}
      <ActionMenuItem onSelect={() => void copyRoomLink(core, room, null, 'matrix')}>
        <LinkIcon />
        {i18n.t('timeline.copyMatrixLink')}
      </ActionMenuItem>
      <ActionMenuItem onSelect={() => void copyRoomLink(core, room, null, 'external')}>
        <GlobeIcon />
        {i18n.t('timeline.copyExternalLink')}
      </ActionMenuItem>
      {#if preferences.developerTools}
        <ActionMenuItem onSelect={copyId}>
          <FingerprintIcon />
          {i18n.t('room.menuCopyId')}
        </ActionMenuItem>
      {/if}
      <ActionMenuItem
        onSelect={() => {
          onSettings?.(room);
        }}
      >
        <GearIcon />
        {i18n.t('room.menuSettings')}
      </ActionMenuItem>

      {#if onMoveUp}
        <ActionMenuItem onSelect={onMoveUp}>
          <ArrowUpIcon />
          {i18n.t('room.menuMoveUp')}
        </ActionMenuItem>
      {/if}
      {#if onMoveDown}
        <ActionMenuItem onSelect={onMoveDown}>
          <ArrowDownIcon />
          {i18n.t('room.menuMoveDown')}
        </ActionMenuItem>
      {/if}
      {#if onPin}
        <ActionMenuItem onSelect={onPin}>
          <PushPinIcon />
          {i18n.t('nav.pinToSidebar')}
        </ActionMenuItem>
      {/if}
      {#if onUnpin}
        <ActionMenuItem onSelect={onUnpin}>
          <PushPinSlashIcon />
          {i18n.t('nav.unpinFromSidebar')}
        </ActionMenuItem>
      {/if}
      {#if onRemoveFromFolder}
        <ActionMenuItem onSelect={onRemoveFromFolder}>
          <ArrowLineUpIcon />
          {i18n.t('nav.folderRemoveSpace')}
        </ActionMenuItem>
      {/if}
      {#if onChangeIcon}
        <ActionMenuItem onSelect={onChangeIcon}>
          <ImageIcon />
          {i18n.t('nav.changeIcon')}
        </ActionMenuItem>
      {/if}

      <RoomNotificationSubmenu roomId={room.room_id} active={opened} />

      {#if offeredSpaces.length > 0}
        <ActionMenuItem
          onSelect={() => {
            addToSpaceOpen = true;
          }}
        >
          <UsersThreeIcon />
          {i18n.t('room.createParentLabel')}
        </ActionMenuItem>
      {/if}

      <ActionMenuSub label={i18n.t('room.menuJoinSpace')} disabled={joinableParents.length === 0}>
        {#snippet trigger()}
          <SignInIcon />
          {i18n.t('room.menuJoinSpace')}
        {/snippet}
        {#each joinableParents as parent (parent.room_id)}
          <ActionMenuItem
            onSelect={() => {
              joinParent(parent);
            }}
          >
            <SignInIcon />
            {i18n.t('room.menuJoinParentSpace', { space: parent.name ?? parent.room_id })}
          </ActionMenuItem>
        {/each}
      </ActionMenuSub>

      {#if room.room_kind !== 'space' && removableParent}
        <ActionMenuItem
          onSelect={() => {
            removeFromSpace(removableParent.room_id);
          }}
        >
          <UsersThreeIcon />
          {i18n.t('room.menuRemoveFromSpace', {
            space: removableParent.name ?? removableParent.room_id,
          })}
        </ActionMenuItem>
      {/if}

      <ActionMenuItem
        destructive
        onSelect={() => {
          onLeave?.(room);
        }}
      >
        <SignOutIcon />
        {room.room_kind === 'space' ? i18n.t('room.menuLeaveSpace') : i18n.t('room.menuLeave')}
      </ActionMenuItem>
    {:else if merge}
      <ActionMenuSub label={i18n.t('room.menuNotifications')} class="room-options-menu">
        {#snippet trigger()}
          <BellIcon />
          {i18n.t('room.menuNotifications')}
        {/snippet}
        <IconContext values={{ 'aria-hidden': 'true' }}>
          {#each mergeNotificationModes as option (option.mode)}
            {@const selected = mergedMode === option.mode}
            <ActionMenuItem
              checked={selected}
              onSelect={() => {
                applyMergeMode(merge, option.mode);
              }}
            >
              <span class="menu-check" aria-hidden="true">{selected ? '✓' : ''}</span>
              {i18n.t(option.label)}
            </ActionMenuItem>
          {/each}
        </IconContext>
      </ActionMenuSub>

      <ActionMenuSub label={i18n.t('room.menuUnreadDot')} class="room-options-menu">
        {#snippet trigger()}
          <EyeSlashIcon />
          {i18n.t('room.menuUnreadDot')}
        {/snippet}
        {#each unreadDotChoices as choice (choice.dot)}
          {@const selected = mergedDot === choice.dot}
          <ActionMenuItem
            checked={selected}
            onSelect={() => {
              applyMergeDot(merge, choice.dot);
            }}
          >
            <span class="menu-check" aria-hidden="true">{selected ? '✓' : ''}</span>
            <span>{i18n.t(choice.label)}</span>
          </ActionMenuItem>
        {/each}
      </ActionMenuSub>

      <ActionMenuItem
        destructive
        onSelect={() => {
          mergeDissolveOpen = true;
        }}
      >
        <SignOutIcon />
        {i18n.t('mergeInfo.dissolve')}
      </ActionMenuItem>
    {/if}
  </IconContext>
</ActionMenu>

{#if room}
  <AddToSpaceDialog
    open={addToSpaceOpen}
    {room}
    spaces={offeredSpaces}
    onOpenChange={(next) => {
      addToSpaceOpen = next;
    }}
    onApply={addToSpaces}
  />

  <MergeCreateDialog bind:open={mergeCreateOpen} fromRoom={room} onCreate={openCreatedMerge} />

  <RoomInviteDialog
    open={inviteOpen}
    {room}
    onOpenChange={(next) => {
      inviteOpen = next;
    }}
  />
{:else if merge}
  <MergeInfoDialog
    open={mergeSettingsOpen}
    mergeId={merge.id}
    onOpenChange={(next) => {
      mergeSettingsOpen = next;
    }}
    onDissolved={() => {
      mergeSettingsOpen = false;
    }}
  />

  <MergeDissolveDialog
    open={mergeDissolveOpen}
    mergeId={merge.id}
    onOpenChange={(next) => {
      mergeDissolveOpen = next;
    }}
  />
{/if}

<style>
  :global(.room-options-menu) {
    --menu-min-width: 12rem;
    --menu-max-height: var(--bits-floating-available-height, 100dvh);
  }

  :global(.icon-button.room-options-trigger) {
    --button-height: 1.5rem;
    --ghost-hover: var(--surface-container-hover);
    --ghost-active: var(--surface-container-active);
  }
</style>
