<script lang="ts">
  import ArrowsMergeIcon from 'phosphor-svelte/lib/ArrowsMergeIcon';
  import TrashIcon from 'phosphor-svelte/lib/TrashIcon';
  import { untrack } from 'svelte';
  import type { NotificationModeView } from '#src/generated/protocol';

  import { i18n } from '#lib/i18n.js';
  import { resolveMergeChildIcon } from '#lib/rooms/merge-child-icon.js';
  import { mergedRooms } from '#lib/rooms/merged-rooms.svelte.js';
  import { useRoomList } from '#lib/rooms/room-list.svelte.js';
  import Avatar from '#lib/ui/primitives/Avatar.svelte';
  import Button from '#lib/ui/primitives/Button.svelte';
  import DialogFrame from '#lib/ui/primitives/DialogFrame.svelte';
  import FormField from '#lib/ui/primitives/FormField.svelte';
  import IconButton from '#lib/ui/primitives/IconButton.svelte';
  import Select from '#lib/ui/primitives/Select.svelte';
  import SettingsRow from '#lib/ui/primitives/SettingsRow.svelte';
  import SettingsSection from '#lib/ui/primitives/SettingsSection.svelte';
  import TextInput from '#lib/ui/primitives/TextInput.svelte';

  import MergeAddChildDialog from './MergeAddChildDialog.svelte';
  import MergeDissolveDialog from './MergeDissolveDialog.svelte';

  import '#lib/ui/primitives/settings-row.css';

  interface Props {
    open: boolean;
    mergeId: string;
    onOpenChange: (open: boolean) => void;
    // Called once the merge this dialog was managing disappears through
    // something other than this dialog, such as a synced change from another
    // device. A dissolve confirmed here, or a child removal here that drops
    // the merge below the minimum, leaves navigation to the merge route,
    // which moves to the room that took over the conversation.
    onDissolved?: () => void;
  }

  let { open, mergeId, onOpenChange, onDissolved }: Props = $props();
  const roomList = useRoomList();

  let merge = $derived(mergedRooms.merges[mergeId]);

  let dissolveOpen = $state(false);
  let dissolvedHere = false;

  // The moment merge disappears while this dialog is open, close it
  // instead of showing stale data.
  $effect(() => {
    if (open && merge === undefined) {
      onOpenChange(false);
      if (!dissolvedHere && !untrack(() => dissolveOpen)) onDissolved?.();
    }
  });

  let name = $state('');
  $effect(() => {
    const id = mergeId;
    if (!open) return;
    untrack(() => {
      name = mergedRooms.merges[id]?.name ?? '';
    });
  });

  function roomName(roomId: string): string {
    return roomList.rooms.find((room) => room.room_id === roomId)?.name ?? roomId;
  }

  function saveName(): void {
    const trimmed = name.trim();
    if (!merge || trimmed === '' || trimmed === merge.name) return;
    mergedRooms.rename(mergeId, trimmed);
  }

  let primaryOptions = $derived(
    (merge?.children ?? []).map((child) => ({ value: child.roomId, label: roomName(child.roomId) }))
  );

  const notificationOptions: readonly { value: NotificationModeView; label: string }[] = [
    { value: 'all', label: 'room.notifyAll' },
    { value: 'mentions', label: 'room.notifyMentions' },
    { value: 'mute', label: 'room.notifyMute' },
  ];

  let addChildOpen = $state(false);

  function close(): void {
    onOpenChange(false);
  }
</script>

<DialogFrame {open} {onOpenChange} variant="verification" label={$i18n.t('mergeInfo.title')}>
  {#if merge}
    <div class="merge-info">
      <div class="merge-heading">
        <Avatar
          id={mergeId}
          src={roomList.rooms.find((room) => room.room_id === merge?.primary)?.avatar_url ?? null}
          name={merge.name}
        />
        <span class="merge-name">{merge.name}</span>
      </div>

      <SettingsSection headingId="merge-info-general" title={$i18n.t('mergeInfo.generalTitle')}>
        <div class="settings-form">
          <FormField fieldId="merge-info-name" label={$i18n.t('mergeInfo.nameLabel')}>
            <TextInput
              id="merge-info-name"
              bind:value={name}
              onblur={saveName}
              onkeydown={(event: KeyboardEvent) => {
                if (event.key !== 'Enter') return;
                event.preventDefault();
                saveName();
              }}
            />
          </FormField>
          <FormField fieldId="merge-info-primary" label={$i18n.t('mergeInfo.primaryLabel')}>
            <Select
              id="merge-info-primary"
              items={primaryOptions}
              value={merge.primary}
              onValueChange={(next: string) => {
                mergedRooms.setPrimary(mergeId, next);
              }}
            />
          </FormField>
          <FormField
            fieldId="merge-info-notifications"
            label={$i18n.t('mergeInfo.notificationsLabel')}
          >
            <Select
              id="merge-info-notifications"
              items={notificationOptions.map((option) => ({
                value: option.value,
                label: $i18n.t(option.label),
              }))}
              value={merge.notifications}
              onValueChange={(next: string) => {
                mergedRooms.setNotifications(mergeId, next as NotificationModeView);
              }}
            />
          </FormField>
        </div>
      </SettingsSection>

      <SettingsSection
        headingId="merge-info-children"
        title={$i18n.t('mergeInfo.childrenTitle', { count: merge.children.length })}
        description={$i18n.t('mergeInfo.childrenDescription')}
      >
        <ul class="settings-rows">
          {#each merge.children as child (child.roomId)}
            {@const childIcon = resolveMergeChildIcon(child, roomList.rooms)}
            <SettingsRow
              title={roomName(child.roomId)}
              description={child.roomId === merge.primary
                ? $i18n.t('mergeInfo.primaryBadge')
                : undefined}
            >
              {#snippet before()}
                <Avatar
                  class={{ glyph: !childIcon }}
                  size="small"
                  id={child.roomId}
                  src={childIcon}
                  name={roomName(child.roomId)}
                >
                  <ArrowsMergeIcon />
                </Avatar>
              {/snippet}
              <IconButton
                variant="ghost"
                size="small"
                label={$i18n.t('mergeInfo.removeChild', { name: roomName(child.roomId) })}
                onclick={() => {
                  mergedRooms.removeChild(mergeId, child.roomId);
                  if (!(mergeId in mergedRooms.merges)) dissolvedHere = true;
                }}
              >
                <TrashIcon />
              </IconButton>
            </SettingsRow>
          {/each}
        </ul>
        <div class="settings-form">
          <Button
            size="small"
            onclick={() => {
              addChildOpen = true;
            }}
          >
            {$i18n.t('mergeInfo.addChild')}
          </Button>
        </div>
      </SettingsSection>

      <SettingsSection
        headingId="merge-info-dissolve"
        title={$i18n.t('mergeInfo.dissolveTitle')}
        description={$i18n.t('mergeInfo.dissolveHint')}
      >
        <div class="settings-form">
          <Button
            variant="danger"
            onclick={() => {
              dissolveOpen = true;
            }}
          >
            {$i18n.t('mergeInfo.dissolve')}
          </Button>
        </div>
      </SettingsSection>

      <div class="close-bar">
        <Button variant="ghost" onclick={close}>{$i18n.t('mergeInfo.close')}</Button>
      </div>
    </div>
  {/if}
</DialogFrame>

<MergeAddChildDialog
  bind:open={addChildOpen}
  excludeRoomIds={merge?.children.map((child) => child.roomId) ?? []}
  onAdd={(roomIds) => {
    for (const roomId of roomIds) mergedRooms.addChild(mergeId, roomId);
  }}
/>

<MergeDissolveDialog
  open={dissolveOpen}
  {mergeId}
  onOpenChange={(next) => {
    dissolveOpen = next;
  }}
  onDissolved={() => {
    dissolvedHere = true;
  }}
/>

<style>
  .merge-info {
    display: grid;
    gap: var(--space-300);
    width: min(30rem, calc(100vw - 2rem));
  }

  .merge-heading {
    align-items: center;
    display: flex;
    gap: var(--space-200);
    min-width: 0;
  }

  /* No color plate behind a generic glyph, matching RoomNav.svelte's own
     `.room-avatar-icon.glyph` treatment for a real room's fallback RoomIcon. */
  .settings-rows :global(.glyph .avatar-fallback) {
    background: none;
  }

  .merge-name {
    font-size: var(--font-size-heading);
    font-weight: var(--font-weight-bold);
    line-height: var(--line-height-heading);
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .close-bar {
    display: flex;
    justify-content: flex-end;
  }
</style>
