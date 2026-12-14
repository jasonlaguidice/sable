<script lang="ts">
  import type { ComponentProps } from 'svelte';

  import { useCoreClient } from '#lib/core/context.js';
  import { roomPermissionsFor } from '#lib/rooms/room-permissions.svelte.js';
  import { useRoomList } from '#lib/rooms/room-list.svelte.js';
  import type { MemberView, TimelineItemView } from '#src/generated/protocol';

  import ThreadView from './conversation/ThreadView.svelte';

  type ThreadProps = ComponentProps<typeof ThreadView>;

  interface Props {
    roomId: string;
    rootEventId: string;
    focusEventId?: string | null;
    sidePanel?: boolean;
    rootMessage?: TimelineItemView | null;
    members: readonly MemberView[];
    onClose: () => void;
    onRead?: ThreadProps['onRead'];
    onSenderProfile?: ThreadProps['onSenderProfile'];
    onMatrixLink?: ThreadProps['onMatrixLink'];
    onCopyLink?: ThreadProps['onCopyLink'];
  }

  let {
    roomId,
    rootEventId,
    focusEventId = null,
    sidePanel = false,
    rootMessage = null,
    members,
    onClose,
    onRead,
    onSenderProfile,
    onMatrixLink,
    onCopyLink,
  }: Props = $props();

  const core = useCoreClient();
  const roomList = useRoomList();
  const permissionStore = roomPermissionsFor(core);

  let room = $derived(roomList.byId(roomId));
  let roomName = $derived(room ? room.display_name : roomId);
  let permissions = $derived(permissionStore.get(roomId));
  let canPost = $derived(permissions?.can_post ?? true);
  let canReact = $derived(permissions?.can_react ?? true);
  let canRedactOwn = $derived(permissions?.can_redact_own ?? true);
  let canRedactOthers = $derived(permissions?.can_redact_others ?? false);
  let canPin = $derived(permissions?.can_pin ?? false);

  $effect(() => {
    const id = roomId;
    permissionStore.load(id).catch((error: unknown) => {
      console.debug('[sable merged thread] permissions unavailable', error);
    });
  });
</script>

<!-- The thread's own child room supplies the name, encryption state and permissions. -->
{#key `${roomId}\n${rootEventId}`}
  <ThreadView
    {roomId}
    {rootEventId}
    {focusEventId}
    {roomName}
    {rootMessage}
    {sidePanel}
    {members}
    readOnly={!canPost}
    {canRedactOwn}
    {canRedactOthers}
    {canReact}
    {canPin}
    encrypted={room?.encrypted ?? null}
    {onClose}
    {onRead}
    {onSenderProfile}
    {onMatrixLink}
    {onCopyLink}
  />
{/key}
