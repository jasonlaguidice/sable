<script lang="ts">
  import { i18n } from '#lib/i18n.js';
  import { dissolveMergeAndNavigate } from '#lib/rooms/merge-actions.js';
  import { mergedRooms } from '#lib/rooms/merged-rooms.svelte.js';
  import { useRoomList } from '#lib/rooms/room-list.svelte.js';
  import Button from '#lib/ui/primitives/Button.svelte';
  import DialogActions from '#lib/ui/primitives/DialogActions.svelte';
  import DialogFrame from '#lib/ui/primitives/DialogFrame.svelte';

  interface Props {
    open: boolean;
    mergeId: string;
    onOpenChange: (open: boolean) => void;
    onDissolved?: () => void;
  }

  let { open, mergeId, onOpenChange, onDissolved }: Props = $props();
  const roomList = useRoomList();
  let dissolving = $state(false);

  // Keeps the last known name so the heading stays readable while the
  // dialog closes over a merge that no longer exists.
  let lastName = '';
  let name = $derived.by(() => {
    const current = mergedRooms.merges[mergeId]?.name;
    if (current !== undefined) lastName = current;
    return lastName;
  });

  async function confirm(): Promise<void> {
    if (dissolving) return;

    dissolving = true;
    try {
      await dissolveMergeAndNavigate(mergeId, roomList.rooms);
    } finally {
      dissolving = false;
    }
    onDissolved?.();
    onOpenChange(false);
  }
</script>

<DialogFrame
  {open}
  {onOpenChange}
  variant="verification"
  label={$i18n.t('mergeInfo.dissolveConfirm')}
>
  <div class="dissolve">
    <h2>{$i18n.t('mergeInfo.dissolveConfirmTitle', { name })}</h2>
    <p class="explain">{$i18n.t('mergeInfo.dissolveConfirmBody')}</p>
    <DialogActions>
      <Button
        variant="ghost"
        onclick={() => {
          onOpenChange(false);
        }}
      >
        {$i18n.t('mergeInfo.dissolveCancel')}
      </Button>
      <Button variant="danger" loading={dissolving} onclick={confirm}>
        {$i18n.t('mergeInfo.dissolveConfirm')}
      </Button>
    </DialogActions>
  </div>
</DialogFrame>

<style>
  .dissolve {
    display: grid;
    gap: var(--space-400);
    width: min(26rem, calc(100vw - 2rem));
  }

  h2 {
    font-size: var(--font-size-heading);
    margin: 0;
    overflow-wrap: anywhere;
  }

  .explain {
    color: var(--surface-var-on-container);
    font-size: var(--font-size-small);
    margin: 0;
  }
</style>
