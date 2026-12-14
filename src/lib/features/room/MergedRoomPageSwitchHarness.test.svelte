<script lang="ts">
  import MergedRoomPageHarness from './MergedRoomPageHarness.test.svelte';

  // Keeps one `MergedRoomPage` instance mounted across a `mergeId` change:
  // the page component persists when navigating from one merge straight to
  // another, which is what the switch-to-child-room redirect does.
  let { initialMergeId }: { initialMergeId: string } = $props();

  // The last manually switched-to merge id; while none is set, the shown
  // merge id follows the `initialMergeId` prop.
  let switchedTo: string | null = $state(null);

  export function switchTo(id: string): void {
    switchedTo = id;
  }
</script>

<MergedRoomPageHarness mergeId={switchedTo ?? initialMergeId} />
