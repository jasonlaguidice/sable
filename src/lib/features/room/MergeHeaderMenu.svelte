<script lang="ts">
  import ChecksIcon from 'phosphor-svelte/lib/ChecksIcon';
  import CircleDashedIcon from 'phosphor-svelte/lib/CircleDashedIcon';
  import DotsThreeVerticalIcon from 'phosphor-svelte/lib/DotsThreeVerticalIcon';
  import IconContext from 'phosphor-svelte/lib/IconContext';
  import UserCircleIcon from 'phosphor-svelte/lib/UserCircleIcon';

  import { i18n } from '#lib/i18n.js';
  import ActionMenu from '#lib/ui/primitives/ActionMenu.svelte';
  import ActionMenuItem from '#lib/ui/primitives/ActionMenuItem.svelte';
  import ActionMenuSeparator from '#lib/ui/primitives/ActionMenuSeparator.svelte';
  import IconButton from '#lib/ui/primitives/IconButton.svelte';

  interface Props {
    unread: boolean;
    onMarkRead: () => void;
    onMarkUnread: () => void;
    onMembers: () => void;
  }

  let { unread, onMarkRead, onMarkUnread, onMembers }: Props = $props();

  let open = $state(false);
</script>

<ActionMenu bind:open label={$i18n.t('room.menuMoreOptions')} class="room-options-menu">
  {#snippet trigger({ props })}
    <IconButton
      {...props}
      class="room-menu-button selection-open"
      variant="ghost"
      size="small"
      label={$i18n.t('room.menuMoreOptions')}
    >
      <DotsThreeVerticalIcon weight={open ? 'fill' : 'regular'} />
    </IconButton>
  {/snippet}

  <IconContext values={{ 'aria-hidden': 'true' }}>
    {#if unread}
      <ActionMenuItem onSelect={onMarkRead}>
        <ChecksIcon />
        {$i18n.t('room.menuMarkRead')}
      </ActionMenuItem>
    {:else}
      <ActionMenuItem onSelect={onMarkUnread}>
        <CircleDashedIcon />
        {$i18n.t('room.menuMarkUnread')}
      </ActionMenuItem>
    {/if}

    <ActionMenuSeparator />

    <ActionMenuItem onSelect={onMembers}>
      <UserCircleIcon />
      {$i18n.t('timeline.members')}
    </ActionMenuItem>
  </IconContext>
</ActionMenu>
