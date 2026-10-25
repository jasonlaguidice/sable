<script module lang="ts">
  export interface TypingUser {
    userId: string;
    name: string | null;
  }

  export type Translate = (key: string, options?: Record<string, unknown>) => string;

  // Names the users in `names` (one entry per typing user, null where the
  // name is unknown), spelling out at most three of them. Every name travels
  // as a `\0`-delimited index into `names`, so whoever renders the label back
  // can still turn each name into that user's own profile link.
  export function typingLabel(names: readonly (string | null)[], t: Translate): string | null {
    if (names.length === 0) return null;
    const shown = names.slice(0, 3);
    if (shown.some((name) => name === null)) return t('timeline.unknownTyping');
    const name1 = '\u00000\u0000';
    const name2 = '\u00001\u0000';
    const name3 = '\u00002\u0000';
    if (shown.length === 1) return t('timeline.oneTyping', { name: name1 });
    if (shown.length === 2) return t('timeline.twoTyping', { name1, name2 });
    if (names.length === 3) return t('timeline.threeTyping', { name1, name2, name3 });
    return t('timeline.manyTyping', { name1, name2, count: names.length - 2 });
  }
</script>

<script lang="ts">
  import { i18n } from '#lib/i18n.js';
  import TypingDots from '#lib/ui/primitives/TypingDots.svelte';

  interface Props {
    users: readonly TypingUser[];
    onProfile?: (userId: string, anchor: HTMLElement) => void;
  }

  let { users, onProfile }: Props = $props();
  let label = $derived(
    typingLabel(
      users.map((user) => user.name),
      i18n.t
    )
  );
  let parts = $derived(label?.split('\u0000') ?? []);
</script>

<div class="typing" aria-live="polite" role="status">
  {#if label}
    <TypingDots />
    <span class="label"
      >{#each parts as part, index (index)}{#if index % 2 === 0}{part}{:else}{@const user =
            users[Number(part)]}{#if onProfile}<button
              type="button"
              aria-label={i18n.t('timeline.senderProfile', { name: user.name })}
              onclick={(event) => onProfile(user.userId, event.currentTarget)}>{user.name}</button
            >{:else}{user.name}{/if}{/if}{/each}</span
    >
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

  button {
    background: none;
    border: 0;
    color: inherit;
    cursor: pointer;
    display: inline-block;
    font: inherit;
    max-width: 24ch;
    overflow: hidden;
    padding: 0;
    text-overflow: ellipsis;
  }

  button:hover {
    text-decoration: underline;
  }

  button:focus-visible {
    border-radius: var(--radii-200);
    outline: var(--focus-ring-width) solid var(--focus-ring);
    outline-offset: -1px;
  }
</style>
