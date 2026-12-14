<script lang="ts">
  import ArrowsMergeIcon from 'phosphor-svelte/lib/ArrowsMergeIcon';
  import TrashIcon from 'phosphor-svelte/lib/TrashIcon';
  import { untrack } from 'svelte';
  import type { NotificationModeView, RoomListItemView } from '#src/generated/protocol';

  import { i18n } from '#lib/i18n.js';
  import { useCoreClient } from '#lib/core/context.js';
  import { resolveMergeChildIcon } from '#lib/features/merge/merge-child-icon.js';
  import {
    effectiveRoomMode,
    matchNewChildMode,
    mergeNotificationMode,
    restoreRoomModes,
    setChildNotificationMode,
    setMergeNotificationMode,
    type RoomModeSnapshot,
  } from '#lib/features/merge/merge-notifications.js';
  import { mergedRooms } from '#lib/rooms/merged-rooms.svelte.js';
  import { notificationModeLabels } from '#lib/rooms/notification-modes.js';
  import { useRoomList } from '#lib/rooms/room-list.svelte.js';
  import { toasts } from '#lib/ui/toasts.svelte.js';
  import Avatar from '#lib/ui/primitives/Avatar.svelte';
  import Button from '#lib/ui/primitives/Button.svelte';
  import DialogFrame from '#lib/ui/primitives/DialogFrame.svelte';
  import FormField from '#lib/ui/primitives/FormField.svelte';
  import IconButton from '#lib/ui/primitives/IconButton.svelte';
  import Select from '#lib/ui/primitives/Select.svelte';
  import SettingsRow from '#lib/ui/primitives/SettingsRow.svelte';
  import SettingsSection from '#lib/ui/primitives/SettingsSection.svelte';
  import TextInput from '#lib/ui/primitives/TextInput.svelte';
  import { isComposingKey } from '#lib/ui/shortcuts/binding.js';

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
  const core = useCoreClient();
  const roomList = useRoomList();

  // `byId` is a method on the room list: handing the detached method to the
  // merge helpers would call it without its receiver, so every lookup goes
  // through this wrapper.
  function roomById(roomId: string): RoomListItemView | undefined {
    return roomList.byId(roomId);
  }

  let merge = $derived(mergedRooms.merges[mergeId]);

  /** What the merged conversation reads as: one mode its children agree on, or a split crowd. */
  let mergedMode = $derived(merge === undefined ? 'all' : mergeNotificationMode(merge, roomById));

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
    return roomById(roomId)?.display_name ?? roomId;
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

  // The same three modes a single room offers, plus "follow default", which
  // drops a child's own rule again. `Select` needs a string value, so the
  // account default travels as the empty string.
  const childModeOptions = [
    { value: '', label: 'mergeInfo.childModeDefault' },
    ...notificationOptions.map((option) => ({
      value: option.value,
      label: notificationModeLabels[option.value],
    })),
  ].map((option) => ({ ...option, label: i18n.t(option.label) }));

  /**
   * Announces a write of real notification rules and offers the way back. The
   * snapshot lets undo hand every touched room back its own rule in one step,
   * including a room that used to follow the account default.
   */
  function undoModes(snapshot: RoomModeSnapshot, message: string): void {
    toasts.undoable(message, {
      label: i18n.t('common.undo'),
      onUndo: () => {
        restoreRoomModes(core, snapshot).catch(failed);
      },
    });
  }

  function failed(error: unknown): void {
    console.warn('[sable rooms] notification mode not applied', error);
    toasts.error(i18n.t('errors.actionFailed'));
  }

  /** Setting the merge's mode writes every joined child's own rule at once. */
  function applyMergeMode(mode: NotificationModeView): void {
    if (!merge) return;
    setMergeNotificationMode(core, merge, roomById, mode)
      .then((snapshot) => {
        if (snapshot.roomIds.length === 0) return;
        undoModes(snapshot, i18n.t('room.mergeModeApplied', { count: snapshot.roomIds.length }));
      })
      .catch(failed);
  }

  /** One child's own rule, read back as the merge's mixed state changes. */
  function applyChildMode(roomId: string, mode: NotificationModeView | null): void {
    const room = roomById(roomId);
    if (room === undefined) return;
    setChildNotificationMode(core, room, mode)
      .then((snapshot) => {
        undoModes(
          snapshot,
          i18n.t('mergeInfo.childModeApplied', {
            name: roomName(roomId),
            mode: i18n.t(mode === null ? 'room.notifyDefault' : notificationModeLabels[mode]),
          })
        );
      })
      .catch(failed);
  }

  let addChildOpen = $state(false);

  function close(): void {
    onOpenChange(false);
  }
</script>

<DialogFrame {open} {onOpenChange} variant="verification" label={i18n.t('mergeInfo.title')}>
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

      <SettingsSection headingId="merge-info-general" title={i18n.t('mergeInfo.generalTitle')}>
        <div class="settings-form">
          <FormField fieldId="merge-info-name" label={i18n.t('mergeInfo.nameLabel')}>
            <TextInput
              id="merge-info-name"
              bind:value={name}
              onblur={saveName}
              onkeydown={(event: KeyboardEvent) => {
                if (event.key !== 'Enter' || isComposingKey(event)) return;
                event.preventDefault();
                saveName();
              }}
            />
          </FormField>
          <FormField fieldId="merge-info-primary" label={i18n.t('mergeInfo.primaryLabel')}>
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
            label={i18n.t('mergeInfo.notificationsLabel')}
          >
            <!-- A merged conversation has no notification mode of its own: this
                 writes every joined child's own rule and reads back what the
                 children agree on. A split crowd shows the read-only "Mixed"
                 placeholder, while the three modes stay pickable. -->
            <Select
              id="merge-info-notifications"
              aria-label={i18n.t('mergeInfo.notificationsLabel')}
              forceDropdown
              placeholder={mergedMode === 'mixed'
                ? i18n.t('mergeInfo.notificationsMixed')
                : undefined}
              items={notificationOptions.map((option) => ({
                value: option.value,
                label: i18n.t(option.label),
              }))}
              value={mergedMode === 'mixed' ? '' : mergedMode}
              onValueChange={(next: string) => {
                applyMergeMode(next as NotificationModeView);
              }}
            />
          </FormField>
        </div>
      </SettingsSection>

      <SettingsSection
        headingId="merge-info-children"
        title={i18n.t('mergeInfo.childrenTitle', { count: merge.children.length })}
        description={i18n.t('mergeInfo.childrenDescription')}
      >
        <ul class="settings-rows">
          {#each merge.children as child (child.roomId)}
            {@const childIcon = resolveMergeChildIcon(child, roomList.rooms)}
            {@const childRoom = roomById(child.roomId)}
            <SettingsRow
              title={roomName(child.roomId)}
              description={child.roomId === merge.primary
                ? i18n.t('mergeInfo.primaryBadge')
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
              {#if childRoom !== undefined && childRoom.state === 'joined'}
                <!-- A child that is not a joined room has no rule of its own to
                     edit, so its row keeps nothing but the remove control. -->
                <Select
                  forceDropdown
                  items={childModeOptions}
                  aria-label={i18n.t('mergeInfo.childNotificationsLabel', {
                    name: roomName(child.roomId),
                  })}
                  value={effectiveRoomMode(childRoom)}
                  onValueChange={(next: string) => {
                    applyChildMode(
                      child.roomId,
                      next === '' ? null : (next as NotificationModeView)
                    );
                  }}
                />
              {/if}
              <IconButton
                variant="ghost"
                size="small"
                label={i18n.t('mergeInfo.removeChild', { name: roomName(child.roomId) })}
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
            {i18n.t('mergeInfo.addChild')}
          </Button>
        </div>
      </SettingsSection>

      <SettingsSection
        headingId="merge-info-dissolve"
        title={i18n.t('mergeInfo.dissolveTitle')}
        description={i18n.t('mergeInfo.dissolveHint')}
      >
        <div class="settings-form">
          <Button
            variant="danger"
            onclick={() => {
              dissolveOpen = true;
            }}
          >
            {i18n.t('mergeInfo.dissolve')}
          </Button>
        </div>
      </SettingsSection>

      <div class="close-bar">
        <Button variant="ghost" onclick={close}>{i18n.t('common.close')}</Button>
      </div>
    </div>
  {/if}
</DialogFrame>

<MergeAddChildDialog
  bind:open={addChildOpen}
  excludeRoomIds={merge?.children.map((child) => child.roomId) ?? []}
  onAdd={(roomIds) => {
    for (const roomId of roomIds) {
      const before = roomById(roomId);
      mergedRooms.addChild(mergeId, roomId);
      if (before === undefined) continue;
      // A new child joins at the mode the children it joins already agree on,
      // which keeps the merge behaving like one conversation.
      matchNewChildMode(core, mergedRooms.merges[mergeId], roomById, before)
        .then((snapshot) => {
          if (snapshot === null) return;
          undoModes(snapshot, i18n.t('mergeInfo.newChildMatched', { name: roomName(roomId) }));
        })
        .catch(failed);
    }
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
