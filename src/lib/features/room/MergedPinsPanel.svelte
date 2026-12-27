<script lang="ts">
  import { untrack } from 'svelte';
  import { SvelteMap } from 'svelte/reactivity';
  import PushPinIcon from 'phosphor-svelte/lib/PushPinIcon';
  import IconContext from 'phosphor-svelte/lib/IconContext';

  import type { MemberView } from '#src/generated/protocol';

  import { useCoreClient } from '#lib/core/context.js';
  import { roomPermissionsFor } from '#lib/rooms/room-permissions.svelte.js';
  import { i18n } from '#lib/i18n.js';
  import { afterOverlayPops } from '#lib/platform/overlay-back.svelte.js';
  import Spinner from '#lib/ui/primitives/Spinner.svelte';
  import { toasts } from '#lib/ui/toasts.svelte.js';
  import { timelineMediaItems } from '#lib/ui/media/media-items.js';
  import { mediaViewerState } from '#lib/ui/media/media-viewer-state.svelte.js';

  import { useEventItems } from './messages/event-items.svelte.js';
  import { RoomPins } from './room-pins.svelte.js';
  import { pinErrorMessage } from './timeline/pinned-events.svelte.js';
  import RoomPinItem from './RoomPinItem.svelte';
  import RoomSidePanel from './RoomSidePanel.svelte';

  interface PinRow {
    roomId: string;
    eventId: string;
  }

  interface Props {
    childRoomIds: readonly string[];
    membersFor: (roomId: string) => readonly MemberView[];
    onJump: (eventId: string, roomId: string) => void;
    onClose: () => void;
    modal?: boolean;
  }

  let { childRoomIds, membersFor, onJump, onClose, modal = false }: Props = $props();

  const core = useCoreClient();
  const eventItems = useEventItems();
  const permissionStore = roomPermissionsFor(core);

  // A merged room pins messages from every child room, so the panel keeps one
  // pinned-messages store per child room and reads across all of them.
  let pinByRoom = $state.raw(new SvelteMap<string, RoomPins>());

  // The child list feeds the merged timeline as a whole, so a changed child
  // list creates stores for the new children and drops the ones that leave.
  $effect(() => {
    const rooms = childRoomIds;
    const current = untrack(() => pinByRoom);
    let next: SvelteMap<string, RoomPins> | null = null;
    for (const roomId of rooms) {
      if (current.has(roomId)) continue;
      next ??= new SvelteMap(current);
      const pins = new RoomPins(core.rpc.timeline, eventItems);
      next.set(roomId, pins);
      untrack(() => {
        void pins.load(roomId).then(() => pins.resolveRange(0, pins.ordered.length - 1));
        permissionStore.load(roomId).catch((error: unknown) => {
          console.debug('[sable merged pins] permissions unavailable', error);
        });
      });
    }
    for (const roomId of current.keys()) {
      if (!rooms.includes(roomId)) {
        next ??= new SvelteMap(current);
        next.delete(roomId);
      }
    }
    if (next !== null) {
      pinByRoom = next;
    }
  });

  // The merged list spans every child room: resolved pins sorted newest first,
  // then ids that are not resolved yet, in child order.
  let rows = $derived.by(() => {
    const resolved: { row: PinRow; timestamp: number }[] = [];
    const unresolved: PinRow[] = [];
    for (const roomId of childRoomIds) {
      const pins = pinByRoom.get(roomId);
      if (pins === undefined) continue;
      for (const eventId of pins.ordered) {
        const row = { roomId, eventId };
        const item = pins.entries.get(eventId);
        if (item === undefined) {
          unresolved.push(row);
        } else {
          resolved.push({ row, timestamp: item.timestamp });
        }
      }
    }
    resolved.sort((a, b) => b.timestamp - a.timestamp);
    return [...resolved.map((entry) => entry.row), ...unresolved];
  });

  let loading = $derived([...pinByRoom.values()].some((pins) => pins.loading));

  function roomOf(eventId: string): string | undefined {
    for (const [roomId, pins] of pinByRoom) {
      if (pins.entries.get(eventId) !== undefined) return roomId;
    }
    return undefined;
  }

  function jump(eventId: string, roomId: string): void {
    onClose();
    onJump(eventId, roomId);
  }

  function unpin(roomId: string, eventId: string): void {
    pinByRoom
      .get(roomId)
      ?.unpin(roomId, eventId)
      .catch((error: unknown) => {
        console.warn('[sable room] unpin failed', error);
        toasts.error(pinErrorMessage(error));
      });
  }

  function openMedia(eventId: string): void {
    const items = timelineMediaItems(
      [...pinByRoom.values()].flatMap((pins) =>
        pins.ordered.flatMap((eventId) => pins.entries.get(eventId) ?? [])
      )
    );
    onClose();
    void afterOverlayPops().then(() => {
      mediaViewerState.openPanel(items, eventId, (jumpEventId: string) => {
        const roomId = roomOf(jumpEventId);
        if (roomId !== undefined) onJump(jumpEventId, roomId);
      });
    });
  }
</script>

<RoomSidePanel
  title={i18n.t('room.pinsTitle')}
  closeLabel={i18n.t('room.pinsClose')}
  resizeLabel={i18n.t('room.pinsResize')}
  widthKey="sable-merged-pins-width"
  width={22}
  body="flush"
  {modal}
  {onClose}
>
  <IconContext values={{ 'aria-hidden': 'true' }}>
    {#if loading && rows.length === 0}
      <p class="pin-status" role="status"><Spinner small /></p>
    {:else if rows.length === 0}
      <div class="pin-empty">
        <PushPinIcon />
        <p class="pin-empty-title">{i18n.t('room.pinsEmpty')}</p>
        <p class="pin-empty-hint">{i18n.t('room.pinsEmptyHint')}</p>
      </div>
    {:else}
      <div class="pin-list">
        {#each rows as row (row.roomId + '/' + row.eventId)}
          {@const pins = pinByRoom.get(row.roomId)}
          <div class="pin-row">
            <RoomPinItem
              roomId={row.roomId}
              eventId={row.eventId}
              item={pins?.entries.get(row.eventId) ?? null}
              members={membersFor(row.roomId)}
              canPin={permissionStore.get(row.roomId)?.can_pin ?? false}
              fresh={pins?.fresh.has(row.eventId) ?? false}
              settled={pins?.settled.has(row.eventId) ?? false}
              onJump={(eventId: string) => jump(eventId, row.roomId)}
              onUnpin={(eventId: string) => unpin(row.roomId, eventId)}
              onOpenMedia={openMedia}
            />
          </div>
        {/each}
      </div>
    {/if}
  </IconContext>
</RoomSidePanel>

<style>
  .pin-status {
    display: flex;
    justify-content: center;
    margin: 0;
    padding: var(--space-500);
  }

  .pin-empty {
    display: grid;
    gap: var(--space-200);
    justify-items: center;
    padding: var(--space-500) var(--space-400);
    text-align: center;
  }

  .pin-empty :global(svg) {
    color: var(--surface-var-on-container);
    height: var(--icon-size-large);
    width: var(--icon-size-large);
  }

  .pin-empty-title {
    font-weight: var(--font-weight-500);
    margin: 0;
  }

  .pin-empty-hint {
    color: var(--surface-var-on-container);
    font-size: var(--font-size-small);
    margin: 0;
  }

  .pin-list {
    max-height: 100%;
    min-height: 0;
    overflow: hidden auto;
    overflow-anchor: none;
  }

  .pin-row {
    box-sizing: border-box;
    padding-bottom: var(--space-200);
  }
</style>
