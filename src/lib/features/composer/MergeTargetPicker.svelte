<script lang="ts">
  import { Popover } from 'bits-ui';
  import ArrowsMergeIcon from 'phosphor-svelte/lib/ArrowsMergeIcon';

  import type { RoomSummary } from '#src/generated/protocol';
  import { i18n } from '#lib/i18n.js';
  import { resolveMergeChildIcon } from '#lib/rooms/merge-child-icon.js';
  import type { MergeChild } from '#lib/rooms/merged-rooms.svelte.js';
  import { BREAKPOINTS } from '#lib/ui/breakpoints.js';
  import { createMediaQuery } from '#lib/ui/media-query.svelte.js';
  import { overlayLayer } from '#lib/ui/overlay-layer.js';
  import Avatar from '#lib/ui/primitives/Avatar.svelte';
  import BottomSheet from '#lib/ui/primitives/BottomSheet.svelte';
  import IconButton from '#lib/ui/primitives/IconButton.svelte';

  import MergeTargetMenu from './MergeTargetMenu.svelte';

  // The send-target picker for a merged room. Docked next to the send
  // button via RoomComposer's generic targetPicker snippet, so RoomComposer
  // itself stays unaware of merges. Shares PersonaPicker's shape (desktop
  // Popover / mobile BottomSheet, avatar trigger + checkmark list) as a
  // "which identity is this message associated with" picker.
  interface Props {
    children: readonly MergeChild[];
    rooms: readonly RoomSummary[];
    activeRoomId: string;
    autoFollow: boolean;
    onPick: (roomId: string) => void;
    onToggleAutoFollow: (enabled: boolean) => void;
    onBeforeOpen?: () => void;
  }

  let {
    children,
    rooms,
    activeRoomId,
    autoFollow,
    onPick,
    onToggleAutoFollow,
    onBeforeOpen,
  }: Props = $props();

  const appLayout = createMediaQuery(BREAKPOINTS.appLayout);
  let desktop = $derived(appLayout.matches);
  let open = $state(false);

  let activeChild = $derived(children.find((child) => child.roomId === activeRoomId) ?? null);
  let activeName = $derived(
    activeChild
      ? (rooms.find((room) => room.room_id === activeChild.roomId)?.name ?? activeChild.roomId)
      : null
  );
  let activeIcon = $derived(activeChild ? resolveMergeChildIcon(activeChild, rooms) : null);
  let label = $derived(
    activeName
      ? $i18n.t('mergeTarget.sendingFrom', { name: activeName })
      : $i18n.t('mergeTarget.label')
  );

  function pick(roomId: string): void {
    open = false;
    onPick(roomId);
  }

  function openSheet(): void {
    onBeforeOpen?.();
    open = true;
  }
</script>

{#if desktop}
  <Popover.Root bind:open>
    <Popover.Trigger>
      {#snippet child({ props })}
        <IconButton
          {...props}
          variant="ghost"
          size="small"
          class="merge-target-button selection-open"
          {label}
        >
          <Avatar
            class={['merge-target-avatar', { glyph: !activeIcon }]}
            src={activeIcon}
            name={activeName ?? ''}
            size="small"
          >
            <ArrowsMergeIcon />
          </Avatar>
        </IconButton>
      {/snippet}
    </Popover.Trigger>
    <Popover.Portal>
      <Popover.Content
        class="merge-target-popover"
        {...overlayLayer()}
        side="top"
        align="end"
        collisionPadding={12}
      >
        <MergeTargetMenu
          {children}
          {rooms}
          {activeRoomId}
          {autoFollow}
          onPick={pick}
          {onToggleAutoFollow}
        />
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>
{:else}
  <IconButton
    variant="ghost"
    size="small"
    class="merge-target-button selection-open"
    {label}
    aria-haspopup="dialog"
    aria-expanded={open}
    data-state={open ? 'open' : 'closed'}
    onclick={openSheet}
  >
    <Avatar
      class={['merge-target-avatar', { glyph: !activeIcon }]}
      src={activeIcon}
      name={activeName ?? ''}
      size="small"
    >
      <ArrowsMergeIcon />
    </Avatar>
  </IconButton>
  <BottomSheet
    bind:open
    label={$i18n.t('mergeTarget.heading')}
    closeLabel={$i18n.t('mergeTarget.cancel')}
  >
    <MergeTargetMenu
      {children}
      {rooms}
      {activeRoomId}
      {autoFollow}
      onPick={pick}
      {onToggleAutoFollow}
    />
  </BottomSheet>
{/if}

<style>
  :global(.merge-target-popover) {
    background: var(--bg-container);
    border-radius: var(--radius);
    box-shadow: var(--shadow-dialog);
    padding: var(--space-200);
    width: min(18rem, calc(100vw - 2rem));
    z-index: var(--layer-overlay);
  }

  :global(.merge-target-button) {
    color: var(--surface-var-on-container);
  }

  :global(.merge-target-avatar.avatar-root) {
    --avatar-size: var(--size-x200);

    font-size: var(--size-x200);
  }

  /* No color plate behind a generic glyph, matching RoomNav.svelte's own
     `.room-avatar-icon.glyph` treatment for a real room's fallback RoomIcon. */
  :global(.merge-target-avatar.glyph .avatar-fallback) {
    background: none;
  }
</style>
