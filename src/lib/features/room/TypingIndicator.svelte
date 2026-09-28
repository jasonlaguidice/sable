<script lang="ts" module>
  type Translate = (key: string, options?: Record<string, unknown>) => string;

  // Names the users in `names` (one entry per typing user, null where the
  // name is unknown), spelling out at most three of them.
  export function typingLabel(names: readonly (string | null)[], t: Translate): string | null {
    if (names.length === 0) return null;
    const shown = names.slice(0, 3);
    if (shown.some((name) => name === null)) return t('timeline.unknownTyping');
    if (shown.length === 1) return t('timeline.oneTyping', { name: shown[0] });
    if (shown.length === 2) return t('timeline.twoTyping', { name1: shown[0], name2: shown[1] });
    if (names.length === 3) {
      return t('timeline.threeTyping', { name1: shown[0], name2: shown[1], name3: shown[2] });
    }
    return t('timeline.manyTyping', {
      name1: shown[0],
      name2: shown[1],
      count: names.length - 2,
    });
  }
</script>

<script lang="ts">
  import TypingDots from '#lib/ui/primitives/TypingDots.svelte';

  interface Props {
    label: string | null;
  }

  let { label }: Props = $props();
</script>

<div class="typing" aria-live="polite" role="status">
  {#if label}
    <TypingDots />
    <span class="label">{label}</span>
  {/if}
</div>

<style>
  .typing {
    align-items: center;
    color: var(--surface-var-on-container);
    display: flex;
    font-size: var(--font-size-small);
    gap: var(--space-150);
    line-height: 1.125rem;
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
  }

  .label {
    overflow: hidden;
    text-overflow: ellipsis;
  }
</style>
