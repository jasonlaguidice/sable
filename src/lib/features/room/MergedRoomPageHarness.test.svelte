<script lang="ts">
  import type { ComponentProps } from 'svelte';

  import TooltipProvider from '#lib/ui/primitives/TooltipProvider.svelte';

  import MergedRoomPage from './MergedRoomPage.svelte';
  import MessageContextMenu from './MessageContextMenu.svelte';

  let { mergeId }: ComponentProps<typeof MergedRoomPage> = $props();
</script>

<TooltipProvider>
  <MergedRoomPage {mergeId} />
  <MessageContextMenu />
</TooltipProvider>
