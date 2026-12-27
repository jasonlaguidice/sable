import type { MemberView, TimelineItemView } from '#src/generated/protocol';

/** How a timeline resolves one message's own room and that room's member list. */
export interface DialogTargetResolve {
  roomId: string;
  members: readonly MemberView[];
  /** Present only on merged timelines: maps one item to the child room it lives in. */
  roomOf?: (item: TimelineItemView) => string | undefined;
  membersFor?: (roomId: string) => readonly MemberView[];
}

/** The room one open dialog acts in and the member list that names people in it. */
export interface DialogTarget {
  /** The room to act in. An unresolvable room leaves the empty string, marked
   * by `blocked`, so no room-scoped action or dialog aims at the empty id. */
  roomId: string;
  members: readonly MemberView[];
  /** True when a merged timeline cannot place the item in any child room and
   * the timeline carries no container room either. A timeline without `roomOf`
   * is never blocked: its container room, empty or not, is the acting room. */
  blocked: boolean;
}

/**
 * The room one message's dialog acts in, with that room's member list. A
 * merged timeline resolves each item to its own child room through `roomOf`
 * (clone-safe, the merged feed keys per identity and event id) and blocks an
 * item it cannot place; every other timeline leaves `roomOf` unset and acts
 * in the timeline-wide `roomId`, the empty string included.
 */
export function dialogTarget(item: TimelineItemView, resolve: DialogTargetResolve): DialogTarget {
  if (resolve.roomOf === undefined) {
    return { roomId: resolve.roomId, members: resolve.members, blocked: false };
  }
  const roomId = resolve.roomOf(item) ?? resolve.roomId;
  if (roomId === '') {
    return { roomId: '', members: resolve.members, blocked: true };
  }
  return { roomId, members: resolve.membersFor?.(roomId) ?? resolve.members, blocked: false };
}
