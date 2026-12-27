<script lang="ts">
  import type { MemberView } from '#src/generated/protocol';
  import { i18n } from '#lib/i18n.js';

  import ThreadList from './conversation/ThreadList.svelte';
  import RoomSidePanel from './RoomSidePanel.svelte';

  interface ThreadsChild {
    roomId: string;
    name: string;
  }

  interface Props {
    children: readonly ThreadsChild[];
    membersFor: (roomId: string) => readonly MemberView[];
    onOpenThread: (roomId: string, rootEventId: string) => void;
    modal?: boolean;
    onClose: () => void;
  }

  let { children, membersFor, onOpenThread, modal = false, onClose }: Props = $props();
</script>

<RoomSidePanel
  title={i18n.t('timeline.threadsTitle')}
  closeLabel={i18n.t('timeline.threadsClose')}
  resizeLabel={i18n.t('timeline.threadsResize')}
  widthKey="sable-thread-list-width"
  width={22}
  body="flush"
  {modal}
  {onClose}
>
  {#each children as child (child.roomId)}
    <!-- The keyed each gives each child its own ThreadList instance, so each
         child keeps its own all/unread filter state. -->
    <section class="child-threads">
      <h3 class="child-name">{child.name}</h3>
      <ThreadList
        roomId={child.roomId}
        members={membersFor(child.roomId)}
        onOpenThread={(rootId) => onOpenThread(child.roomId, rootId)}
      />
    </section>
  {/each}
</RoomSidePanel>

<style>
  .child-threads + .child-threads {
    border-top: var(--border-width) solid var(--bg-container-line);
  }

  .child-name {
    color: var(--surface-var-on-container);
    font-weight: var(--font-weight-bold);
    margin: 0;
    padding: var(--space-250) var(--space-300);
  }
</style>
