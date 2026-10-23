<script lang="ts">
  import ArrowsMergeIcon from 'phosphor-svelte/lib/ArrowsMergeIcon';
  import LockIcon from 'phosphor-svelte/lib/LockIcon';
  import LockOpenIcon from 'phosphor-svelte/lib/LockOpenIcon';

  import { i18n } from '#lib/i18n.js';
  import type { MessageSourceBadge } from '#lib/features/merge/merge-source-badges.js';
  import Avatar from '#lib/ui/primitives/Avatar.svelte';

  interface Props {
    badge: MessageSourceBadge;
  }

  let { badge }: Props = $props();
</script>

<span class="message-source" title={badge.name}>
  <Avatar class="message-source-icon" src={badge.icon} name={badge.name} size="small">
    <ArrowsMergeIcon />
  </Avatar>
  <span class="visually-hidden">{i18n.t('timeline.messageSource', { name: badge.name })}</span>
  {#if badge.encrypted === true}
    <span class="message-encrypted" title={i18n.t('timeline.messageEncrypted')}>
      <LockIcon class="message-source-lock" aria-hidden="true" />
      <span class="visually-hidden">{i18n.t('timeline.messageEncrypted')}</span>
    </span>
  {:else if badge.encrypted === false}
    <span class="message-unencrypted" title={i18n.t('timeline.messageNotEncrypted')}>
      <LockOpenIcon class="message-source-lock" aria-hidden="true" />
      <span class="visually-hidden">{i18n.t('timeline.messageNotEncrypted')}</span>
    </span>
  {/if}
</span>

<style>
  .message-source {
    align-items: center;
    color: var(--surface-var-on-container);
    display: inline-flex;
    flex: none;
    gap: var(--space-100);
  }

  :global(.avatar-root.message-source-icon) {
    --avatar-size: 1rem;

    font-size: var(--font-size-small);
  }

  .message-encrypted {
    align-items: center;
    color: var(--success-main);
    display: inline-flex;
  }

  .message-unencrypted {
    align-items: center;
    color: var(--surface-var-on-container);
    display: inline-flex;
  }

  :global(.message-source-lock) {
    height: var(--icon-size-small);
    width: var(--icon-size-small);
  }

  .visually-hidden {
    block-size: 1px;
    clip-path: inset(50%);
    inline-size: 1px;
    overflow: hidden;
    position: absolute;
    white-space: nowrap;
  }
</style>
