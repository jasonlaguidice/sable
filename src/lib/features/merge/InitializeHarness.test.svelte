<script lang="ts">
  import { untrack } from 'svelte';

  interface Props {
    init: () => void;
  }

  let { init }: Props = $props();

  // Component context exists while the initialization runs, so a test that
  // provides a context here and reads it back through the same call gets the
  // one mount this harness is running under.
  untrack(() => init());
</script>
