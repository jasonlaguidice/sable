import type { NotificationModeView } from '#src/generated/protocol';

const MIN_CHILDREN = 2;
const NOTIFICATION_MODES: readonly NotificationModeView[] = ['all', 'mentions', 'mute'];

export interface MergeChild {
  roomId: string;
  // `mxc://` URI, or `null` to fall through to the parent-space/Sable-default icon.
  icon: string | null;
}

export interface Merge {
  name: string;
  // primary is tracked as its own field since array position shifts once
  // children can be removed. See removeChild below.
  primary: string;
  children: MergeChild[];
  // true = the send-target picker follows whichever child most recently
  // received a message (computed live elsewhere, never written back here).
  // false = the picker stays pinned to `lastManualTarget`.
  autoFollow: boolean;
  // The last room the user *deliberately* picked (send picker or a reply-to
  // auto-lock), seeded from `primary` at creation. Only an explicit user
  // action writes this field.
  lastManualTarget: string;
  notifications: NotificationModeView;
}

export interface MergedRoom extends Merge {
  id: string;
}

function dedupe(roomIds: readonly string[]): string[] {
  return [...new Set(roomIds)];
}

function parseChild(value: unknown): MergeChild | null {
  if (value === null || typeof value !== 'object') return null;

  const { roomId, icon } = value as Record<string, unknown>;
  if (typeof roomId !== 'string' || roomId === '') return null;
  if (icon !== null && icon !== undefined && typeof icon !== 'string') return null;

  return { roomId, icon: typeof icon === 'string' ? icon : null };
}

function parseMerge(value: unknown): Merge | null {
  if (value === null || typeof value !== 'object') return null;

  const { name, primary, children, autoFollow, lastManualTarget, notifications } = value as Record<
    string,
    unknown
  >;
  if (typeof name !== 'string') return null;
  if (typeof primary !== 'string') return null;
  if (!Array.isArray(children)) return null;
  if (typeof autoFollow !== 'boolean') return null;
  if (typeof lastManualTarget !== 'string') return null;

  const mode = NOTIFICATION_MODES.find((candidate) => candidate === notifications);
  if (mode === undefined) return null;

  const parsedChildren = children
    .map(parseChild)
    .filter((child): child is MergeChild => child !== null);
  if (parsedChildren.length < MIN_CHILDREN) return null;
  if (!parsedChildren.some((child) => child.roomId === primary)) return null;

  return {
    name,
    primary,
    children: parsedChildren,
    autoFollow,
    lastManualTarget,
    notifications: mode,
  };
}

// Finds the merge (if any) that has roomId as a hidden child. A room may
// belong to more than one merge. This returns the first match, with no
// defined priority among them.
export function mergeIdForChildRoom(merges: Record<string, Merge>, roomId: string): string | null {
  for (const [id, merge] of Object.entries(merges)) {
    if (merge.children.some((child) => child.roomId === roomId)) return id;
  }
  return null;
}

// Drops any malformed merge entry rather than failing the whole document.
export function parseMerges(value: unknown): Record<string, Merge> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return {};

  const result: Record<string, Merge> = {};
  for (const [id, entry] of Object.entries(value as Record<string, unknown>)) {
    const merge = parseMerge(entry);
    if (merge !== null) result[id] = merge;
  }
  return result;
}

export class MergedRoomsStore {
  merges = $state<Record<string, Merge>>({});
  // The room that takes over each dissolved merge's conversation, for a
  // route that still points at the merge.
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- written alongside merges, which carries the reactivity
  private readonly successors = new Map<string, string>();

  get list(): MergedRoom[] {
    return Object.entries(this.merges).map(([id, merge]) => ({ id, ...merge }));
  }

  // Replaces the whole map, used to adopt a freshly-synced document.
  replace(merges: Record<string, Merge>): void {
    for (const [id, merge] of Object.entries(this.merges)) {
      if (!(id in merges)) this.successors.set(id, merge.primary);
    }
    this.merges = merges;
  }

  successorOf(mergeId: string): string | null {
    return this.successors.get(mergeId) ?? null;
  }

  createMerge(name: string, childRoomIds: readonly string[], primaryRoomId: string): string {
    const children = dedupe(childRoomIds);
    if (children.length < MIN_CHILDREN) {
      throw new Error(`a merge needs at least ${String(MIN_CHILDREN)} child rooms`);
    }
    if (!children.includes(primaryRoomId)) {
      throw new Error('the primary room must be one of the merged child rooms');
    }

    const id = crypto.randomUUID();
    this.merges = {
      ...this.merges,
      [id]: {
        name,
        primary: primaryRoomId,
        children: children.map((roomId) => ({ roomId, icon: null })),
        autoFollow: true,
        lastManualTarget: primaryRoomId,
        notifications: 'all',
      },
    };
    return id;
  }

  // A room may belong to more than one merge at once.
  addChild(mergeId: string, roomId: string, icon: string | null = null): void {
    const merge = this.require(mergeId);
    if (merge.children.some((child) => child.roomId === roomId)) return;

    this.update(mergeId, { ...merge, children: [...merge.children, { roomId, icon }] });
  }

  removeChild(mergeId: string, roomId: string): void {
    if (!(mergeId in this.merges)) return;

    const merge = this.merges[mergeId];
    if (!merge.children.some((child) => child.roomId === roomId)) return;

    const children = merge.children.filter((child) => child.roomId !== roomId);
    if (children.length < MIN_CHILDREN) {
      // A merge auto-dissolves rather than persisting a degenerate
      // one-child "merge", handing its conversation to the child left over.
      this.dissolveMerge(mergeId, children[0].roomId);
      return;
    }

    // Removing the primary room reassigns primary to the first remaining
    // child (array order).
    const primary = merge.primary === roomId ? children[0].roomId : merge.primary;
    const lastManualTarget = merge.lastManualTarget === roomId ? primary : merge.lastManualTarget;

    this.update(mergeId, { ...merge, children, primary, lastManualTarget });
  }

  // successor defaults to the merge's primary child.
  dissolveMerge(mergeId: string, successor?: string): void {
    if (!(mergeId in this.merges)) return;

    this.successors.set(mergeId, successor ?? this.merges[mergeId].primary);
    this.merges = Object.fromEntries(Object.entries(this.merges).filter(([id]) => id !== mergeId));
  }

  rename(mergeId: string, name: string): void {
    this.update(mergeId, { ...this.require(mergeId), name });
  }

  setPrimary(mergeId: string, roomId: string): void {
    const merge = this.require(mergeId);
    this.assertChild(merge, roomId);
    this.update(mergeId, { ...merge, primary: roomId });
  }

  setAutoFollow(mergeId: string, enabled: boolean): void {
    this.update(mergeId, { ...this.require(mergeId), autoFollow: enabled });
  }

  pickManualTarget(mergeId: string, roomId: string): void {
    const merge = this.require(mergeId);
    this.assertChild(merge, roomId);
    this.update(mergeId, { ...merge, lastManualTarget: roomId });
  }

  setNotifications(mergeId: string, mode: NotificationModeView): void {
    this.update(mergeId, { ...this.require(mergeId), notifications: mode });
  }

  setChildIcon(mergeId: string, roomId: string, icon: string | null): void {
    const merge = this.require(mergeId);
    this.assertChild(merge, roomId);
    this.update(mergeId, {
      ...merge,
      children: merge.children.map((child) =>
        child.roomId === roomId ? { ...child, icon } : child
      ),
    });
  }

  private require(mergeId: string): Merge {
    if (!(mergeId in this.merges)) throw new Error(`no merge with id ${mergeId}`);
    return this.merges[mergeId];
  }

  private assertChild(merge: Merge, roomId: string): void {
    if (!merge.children.some((child) => child.roomId === roomId)) {
      throw new Error("roomId must be one of the merge's children");
    }
  }

  private update(mergeId: string, merge: Merge): void {
    this.merges = { ...this.merges, [mergeId]: merge };
  }
}

export const mergedRooms = new MergedRoomsStore();
