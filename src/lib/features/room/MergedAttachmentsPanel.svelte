<script lang="ts">
  import type { MemberView } from '#src/generated/protocol';
  import { provideMergedAttachments } from '#lib/features/merge/merge-attachments-source.js';
  import type { MatrixLink } from '#lib/rooms/matrix-link.js';

  import RoomAttachmentsPanel from './RoomAttachmentsPanel.svelte';

  interface Props {
    primaryRoomId: string;
    childRoomIds: readonly string[];
    members: readonly MemberView[];
    onJump: (eventId: string, roomId: string | undefined) => void;
    onMatrixLink?: (link: MatrixLink, anchor: HTMLAnchorElement) => void;
    modal?: boolean;
    onClose: () => void;
  }

  let {
    primaryRoomId,
    childRoomIds,
    members,
    onJump,
    onMatrixLink,
    modal = false,
    onClose,
  }: Props = $props();

  // The feed outlives this panel: a jump fired after the panel closes still
  // gets the child room the listed attachment came from.
  const feed = provideMergedAttachments(() => childRoomIds);
</script>

<RoomAttachmentsPanel
  roomId={primaryRoomId}
  {members}
  {modal}
  onJump={(eventId: string) => onJump(eventId, feed.roomOf(eventId))}
  {onMatrixLink}
  {onClose}
/>
