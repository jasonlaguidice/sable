<script lang="ts">
  import CheckIcon from 'phosphor-svelte/lib/CheckIcon';
  import ArrowsMergeIcon from 'phosphor-svelte/lib/ArrowsMergeIcon';

  import type { RoomListItemView } from '#src/generated/protocol';
  import { i18n } from '#lib/i18n.js';
  import { resolveMergeChildIcon } from '#lib/features/merge/merge-child-icon.js';
  import type { MergeChild } from '#lib/rooms/merged-rooms.svelte.js';
  import Avatar from '#lib/ui/primitives/Avatar.svelte';
  import Switch from '#lib/ui/primitives/Switch.svelte';

  interface Props {
    children: readonly MergeChild[];
    rooms: readonly RoomListItemView[];
    activeRoomId: string;
    autoFollow: boolean;
    onPick: (roomId: string) => void;
    onToggleAutoFollow: (enabled: boolean) => void;
  }

  let { children, rooms, activeRoomId, autoFollow, onPick, onToggleAutoFollow }: Props = $props();

  function nameFor(roomId: string): string {
    return rooms.find((room) => room.room_id === roomId)?.name ?? roomId;
  }
</script>

<div class="merge-target-menu">
  <ul class="merge-target-options">
    {#each children as child (child.roomId)}
      {@const name = nameFor(child.roomId)}
      {@const icon = resolveMergeChildIcon(child, rooms)}
      <li>
        <button
          type="button"
          class="merge-target-option"
          aria-pressed={child.roomId === activeRoomId}
          onclick={() => {
            onPick(child.roomId);
          }}
        >
          <Avatar class={{ glyph: !icon }} src={icon} {name} size="small">
            <ArrowsMergeIcon />
          </Avatar>
          <span class="merge-target-option-name">{name}</span>
          {#if child.roomId === activeRoomId}<CheckIcon />{/if}
        </button>
      </li>
    {/each}
  </ul>

  <label class="merge-target-auto-follow">
    <span class="merge-target-auto-follow-text">
      <span>{i18n.t('mergeTarget.autoFollow')}</span>
      <span class="merge-target-auto-follow-hint">{i18n.t('mergeTarget.autoFollowHint')}</span>
    </span>
    <Switch
      checked={autoFollow}
      label={i18n.t('mergeTarget.autoFollow')}
      onCheckedChange={onToggleAutoFollow}
    />
  </label>
</div>

<style>
  .merge-target-menu {
    display: grid;
    gap: var(--space-200);
  }

  .merge-target-options {
    display: grid;
    list-style: none;
    margin: 0;
    max-height: 18rem;
    overflow-y: auto;
    padding: 0;
  }

  /* No color plate behind a generic glyph, matching RoomNav.svelte's own
     `.room-avatar-icon.glyph` treatment for a real room's fallback RoomIcon. */
  .merge-target-option :global(.glyph .avatar-fallback) {
    background: none;
  }

  .merge-target-option {
    align-items: center;
    background: none;
    border: 0;
    border-radius: var(--radius);
    color: inherit;
    cursor: pointer;
    display: flex;
    font: inherit;
    gap: var(--space-300);
    padding: var(--space-200) var(--space-300);
    text-align: start;
    width: 100%;
  }

  .merge-target-option:hover,
  .merge-target-option:focus-visible {
    background: var(--surface-container);
  }

  .merge-target-option-name {
    flex: 1;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .merge-target-auto-follow {
    align-items: center;
    border-top: var(--border-width) solid var(--surface-container-line);
    cursor: pointer;
    display: flex;
    gap: var(--space-300);
    justify-content: space-between;
    padding: var(--space-200) var(--space-300) 0;
  }

  .merge-target-auto-follow-text {
    display: grid;
    gap: var(--space-050);
    min-width: 0;
  }

  .merge-target-auto-follow-hint {
    color: var(--surface-var-on-container);
    font-size: var(--font-size-small);
  }
</style>
