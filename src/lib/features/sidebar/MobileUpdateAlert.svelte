<script lang="ts" module>
  export function priorityProvider() {
    let update = $state<MobileUpdate | null>(null);
    let dismissedVersion = $state<string | null>(null);

    $effect(() => {
      if (updatePlatform() !== 'mobile' || !preferences.autoUpdateCheck) return undefined;

      return startMobileUpdatePolling({
        check: checkForMobileUpdate,
        onFound: (found) => {
          update = found;
        },
        intervalMs: 300_000,
        visibility: document,
      });
    });

    return {
      get priority(): Priority {
        if (update !== null && update.version !== dismissedVersion) {
          return {
            level: 'update',
            icon: ArrowCircleUpIcon,
          };
        } else {
          return null;
        }
      },

      dismiss() {
        dismissedVersion = update?.version ?? null;
      },

      get update() {
        return update;
      },
    };
  }
</script>

<script lang="ts">
  import { i18n } from '#lib/i18n.js';
  import {
    checkForMobileUpdate,
    updatePlatform,
    type MobileUpdate,
  } from '#lib/platform/updates.js';
  import { preferences } from '#lib/settings/preferences.svelte.js';
  import { startMobileUpdatePolling } from '#lib/platform/mobile-update-poller.js';
  import AlertBanner from '#lib/ui/primitives/AlertBanner.svelte';
  import Button from '#lib/ui/primitives/Button.svelte';
  import LinkButton from '#lib/ui/primitives/LinkButton.svelte';
  import type { Priority, PriorityProvider } from '#lib/features/sidebar/alerts.js';
  import ArrowCircleUpIcon from 'phosphor-svelte/lib/ArrowCircleUpIcon';

  let { dismiss, update }: PriorityProvider<{ update: MobileUpdate | null; dismiss(): void }> =
    $props();
</script>

<AlertBanner icon={ArrowCircleUpIcon}>
  {#snippet title()}
    {i18n.t('settings.updateBannerTitle')}
  {/snippet}
  {#snippet body()}
    {i18n.t('settings.aboutMobileUpdateAvailable')}
    {#if update}{update.version}{/if}
  {/snippet}
  {#snippet actions()}
    <Button variant="ghost" size="small" onclick={() => dismiss()}>
      {i18n.t('settings.updateBannerLater')}
    </Button>
    {#if update}
      <LinkButton
        href={update.url}
        target="_blank"
        rel="noopener noreferrer"
        variant="primary"
        size="small"
      >
        {i18n.t('settings.aboutMobileUpdateDownload', { version: update.version })}
      </LinkButton>
    {/if}
  {/snippet}
</AlertBanner>
