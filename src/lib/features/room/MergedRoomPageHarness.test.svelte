<script lang="ts">
  import { type ComponentProps } from 'svelte';

  import { useCoreClient } from '#lib/core/context.js';
  import TooltipProvider from '#lib/ui/primitives/TooltipProvider.svelte';

  import MergedRoomPage from './MergedRoomPage.svelte';
  import { EventItems, provideEventItems } from './messages/event-items.svelte.js';
  import { RoomScopes, provideRoomScopes } from './messages/message-scope.svelte.js';
  import MessageContextMenu from './messages/MessageContextMenu.svelte';
  import { OpenMessageMenu } from './messages/message-menu-open.svelte.js';
  import {
    provideRoomMediaPreviews,
    RoomMediaPreviews,
  } from './media/room-media-previews.svelte.js';
  import { provideMediaViewerOpener } from './media/media-viewer-opener.svelte.js';
  import { provideSenderRoles } from './members/sender-roles.js';
  import { RoomAbbreviations, provideRoomAbbreviations } from './room-abbreviations.svelte.js';
  import { RoomCosmetics, provideRoomCosmetics } from '#lib/rooms/room-cosmetics.svelte.js';

  let { mergeId }: ComponentProps<typeof MergedRoomPage> = $props();

  const core = useCoreClient();

  // `TimelineItem` needs `EventItems`, `RoomCosmetics`, media previews and
  // sender roles as context, or every row crashes: the real app hands the
  // first two down from `(app)/+layout.svelte` + `MessageScope.svelte`.
  provideEventItems(new EventItems(core.rpc.timeline, () => core.session?.user_id ?? null));
  const roomScopes = new RoomScopes(core);
  provideRoomScopes(roomScopes);
  provideRoomCosmetics(new RoomCosmetics(core));
  provideRoomMediaPreviews(new RoomMediaPreviews(() => null));
  // The page hosts no MediaViewer of its own: a row hands the opened event
  // to `MediaImage`, which looks the item up through this context.
  provideMediaViewerOpener(() => {});
  provideRoomAbbreviations(new RoomAbbreviations(core.rpc));
  provideSenderRoles(() => null);

  // `TimelineList` provides its own `OpenMessageMenu` to its rows; the page
  // renders no `MessageContextMenu`, so this one only has to exist.
  const messageMenu = new OpenMessageMenu();
</script>

<TooltipProvider>
  <MergedRoomPage {mergeId} />
  <MessageContextMenu menu={messageMenu} />
</TooltipProvider>
