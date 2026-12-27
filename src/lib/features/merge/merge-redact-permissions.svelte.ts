import { useCoreClient } from '#lib/core/context.js';
import { roomPermissionsFor } from '#lib/rooms/room-permissions.svelte.js';

/** Redact rights in one room, as the message rows, dialogs and batch bar read them. */
export type ChildRedactPermissions = {
  canRedactOwn: boolean;
  canRedactOthers: boolean;
};

/**
 * Builds the per-child-room redact resolver a merged timeline hands its
 * renderers. Each query answers from the item's own child room and tracks that
 * room's permission view, so a late permission change repaints the rows that
 * read it. A room with no fetched view answers with the timeline defaults
 * (own `true`, others `false`) and its first query starts the cold fetch.
 */
export function mergedRedactPermissions(): (roomId: string) => ChildRedactPermissions {
  const permissions = roomPermissionsFor(useCoreClient());
  // Rooms whose cold fetch already ran. A fetch ledger, not render state.
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- a ledger nothing renders from
  const fetched = new Set<string>();
  return (roomId) => {
    if (!fetched.has(roomId)) {
      fetched.add(roomId);
      void permissions.load(roomId).catch((error: unknown) => {
        console.debug('[sable merged timeline] permissions unavailable', error);
      });
    }
    const view = permissions.get(roomId);
    return {
      canRedactOwn: view?.can_redact_own ?? true,
      canRedactOthers: view?.can_redact_others ?? false,
    };
  };
}
