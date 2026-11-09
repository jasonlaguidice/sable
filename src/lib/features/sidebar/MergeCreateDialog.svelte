<script lang="ts">
  import CheckIcon from 'phosphor-svelte/lib/CheckIcon';

  import type { NotificationModeView, RoomListItemView } from '#src/generated/protocol';
  import { i18n } from '#lib/i18n.js';
  import { useCoreClient } from '#lib/core/context.js';
  import {
    effectiveRoomMode,
    restoreRoomModes,
    setMergeNotificationMode,
  } from '#lib/features/merge/merge-notifications.js';
  import { mergedRooms } from '#lib/rooms/merged-rooms.svelte.js';
  import { toasts } from '#lib/ui/toasts.svelte.js';
  import { notificationModeLabels } from '#lib/rooms/notification-modes.js';
  import { useRoomList } from '#lib/rooms/room-list.svelte.js';
  import Avatar from '#lib/ui/primitives/Avatar.svelte';
  import Button from '#lib/ui/primitives/Button.svelte';
  import DialogFrame from '#lib/ui/primitives/DialogFrame.svelte';
  import FormField from '#lib/ui/primitives/FormField.svelte';
  import Select from '#lib/ui/primitives/Select.svelte';
  import TextInput from '#lib/ui/primitives/TextInput.svelte';
  import '#lib/ui/primitives/menu.css';

  // "Merge with…" flow, structurally MessageForwardDialog's search+checklist
  // shape. fromRoom becomes the merge's primary and lends its name, both
  // editable later via the room-info panel with no extra input step.
  interface Props {
    open?: boolean;
    fromRoom: RoomListItemView;
    onCreate: (mergeId: string) => void | Promise<void>;
  }

  let { open = $bindable(false), fromRoom, onCreate }: Props = $props();
  const core = useCoreClient();
  const roomList = useRoomList();
  let search = $state('');
  let selected = $state<string[]>([]);
  const fieldId = $props.id();
  const modeFieldId = `${fieldId}-mode`;

  // The merge starts out behaving like its primary room; a manual pick
  // takes over from there.
  let pickedMode = $state<NotificationModeView | null>(null);
  let mode = $derived(pickedMode ?? effectiveRoomMode(fromRoom));
  const modeOptions = (['all', 'mentions', 'mute'] as const).map((value) => ({
    value,
    label: i18n.t(notificationModeLabels[value]),
  }));

  // Merges are DMs-only. An already-merged room isn't excluded or
  // flagged in this list.
  let targets = $derived(
    roomList.rooms
      .filter(
        (room) => room.state === 'joined' && room.is_direct && room.room_id !== fromRoom.room_id
      )
      .filter((room) =>
        (room.name ?? room.room_id).toLowerCase().includes(search.trim().toLowerCase())
      )
  );

  function toggle(roomId: string): void {
    selected = selected.includes(roomId)
      ? selected.filter((id) => id !== roomId)
      : [...selected, roomId];
  }

  function close(): void {
    open = false;
    search = '';
    selected = [];
    pickedMode = null;
  }

  function failed(error: unknown): void {
    console.warn('[sable rooms] notification mode not applied', error);
    toasts.error(i18n.t('errors.actionFailed'));
  }

  // Writes the chosen mode to every joined child's own rule. The merge exists
  // either way, so a failed write only reports itself.
  function applyMode(mergeId: string, chosen: NotificationModeView): void {
    const created = mergedRooms.merges[mergeId];
    if (created === undefined) return;
    setMergeNotificationMode(core, created, (id) => roomList.byId(id), chosen)
      .then((snapshot) => {
        if (snapshot.roomIds.length === 0) return;
        toasts.undoable(i18n.t('room.mergeModeApplied', { count: snapshot.roomIds.length }), {
          label: i18n.t('common.undo'),
          onUndo: () => {
            restoreRoomModes(core, snapshot).catch(failed);
          },
        });
      })
      .catch(failed);
  }

  // The merge's name and primary default to the room the flow started from.
  // Navigates (via onCreate) before closing. Closing first flips open to
  // false, triggering DialogFrame's holdOverlayBack to pop its own
  // history entry via a raw history.go(-1). If that fires before
  // onCreate's navigation resolves, it steps back over it, landing back
  // on the pre-merge view. Awaiting onCreate first avoids the race.
  async function apply(): Promise<void> {
    if (selected.length === 0) return;
    const mergeId = mergedRooms.createMerge(
      fromRoom.name ?? fromRoom.room_id,
      [fromRoom.room_id, ...selected],
      fromRoom.room_id
    );
    applyMode(mergeId, mode);
    await onCreate(mergeId);
    close();
  }
</script>

<DialogFrame
  bind:open
  variant="verification"
  label={i18n.t('room.mergeCreateTitle', { name: fromRoom.name ?? fromRoom.room_id })}
>
  <div class="merge-create">
    <h2>{i18n.t('room.mergeCreateTitle', { name: fromRoom.name ?? fromRoom.room_id })}</h2>
    <TextInput
      id={fieldId}
      bind:value={search}
      placeholder={i18n.t('room.mergeCreateSearch')}
      aria-label={i18n.t('room.mergeCreateSearch')}
    />
    {#if targets.length === 0}
      <p class="empty">{i18n.t('room.mergeCreateEmpty')}</p>
    {:else}
      <ul class="targets">
        {#each targets as room (room.room_id)}
          {@const checked = selected.includes(room.room_id)}
          <li>
            <button
              type="button"
              class="menu-item"
              role="checkbox"
              aria-checked={checked}
              onclick={() => {
                toggle(room.room_id);
              }}
            >
              <Avatar size="small" id={room.room_id} src={room.avatar_url} name={room.name} />
              <span class="name">{room.name ?? room.room_id}</span>
              <span class="tick" aria-hidden="true">
                {#if checked}<CheckIcon size={14} weight="bold" />{/if}
              </span>
            </button>
          </li>
        {/each}
      </ul>
    {/if}

    <FormField fieldId={modeFieldId} label={i18n.t('room.mergeCreateNotificationsLabel')}>
      <Select
        id={modeFieldId}
        forceDropdown
        items={modeOptions}
        value={mode}
        onValueChange={(next: string) => {
          pickedMode = next as NotificationModeView;
        }}
      />
      <p class="hint">{i18n.t('room.mergeCreateNotificationsHint')}</p>
    </FormField>

    <div class="actions">
      <Button variant="ghost" onclick={close}>{i18n.t('common.cancel')}</Button>
      <Button disabled={selected.length === 0} onclick={apply}>
        {i18n.t('room.mergeCreateApply', { count: selected.length })}
      </Button>
    </div>
  </div>
</DialogFrame>

<style>
  .merge-create {
    display: grid;
    gap: var(--space-300);
    width: min(24rem, calc(100vw - 2rem));
  }

  h2 {
    font-size: var(--font-size-heading);
    line-height: var(--line-height-heading);
    margin: 0;
  }

  .targets {
    display: grid;
    list-style: none;
    margin: 0;
    max-height: 20rem;
    overflow: auto;
    padding: 0;
  }

  .targets :global(.menu-item) {
    --menu-item-height: var(--control-height-500);
  }

  .name {
    flex: 1;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .tick {
    align-items: center;
    color: var(--primary-main);
    display: inline-flex;
    flex: none;
    height: 1.125rem;
    justify-content: center;
    width: 1.125rem;
  }

  .hint,
  .empty {
    color: var(--surface-var-on-container);
    font-size: var(--font-size-small);
    margin: 0;
  }

  .actions {
    display: flex;
    gap: var(--space-200);
    justify-content: flex-end;
  }
</style>
