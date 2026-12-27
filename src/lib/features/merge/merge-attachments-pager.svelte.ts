import type { RoomAttachmentKind } from '#src/generated/protocol';

import type { CoreClient } from '#lib/core/client.svelte.js';
import type { RoomAttachmentOf } from '#lib/features/room/media/room-attachments.js';
import { RoomAttachmentsPager } from '#lib/features/room/media/room-attachments-pager.svelte.js';

// An attachment and the child room it comes from.
export type MergedAttachment<K extends RoomAttachmentKind> = RoomAttachmentOf<K> & {
  roomId: string;
};

interface Child<K extends RoomAttachmentKind> {
  readonly roomId: string;
  readonly pager: RoomAttachmentsPager<K>;
  // How many of the pager's items are in the merged list.
  taken: number;
}

interface Merged<K extends RoomAttachmentKind> {
  readonly children: readonly Child<K>[];
  items: MergedAttachment<K>[];
}

// The timestamp below which a child can still produce an item: +Infinity while it
// holds nothing, -Infinity once it is exhausted.
function reach<K extends RoomAttachmentKind>({ pager }: Child<K>): number {
  if (pager.exhausted) return Number.NEGATIVE_INFINITY;
  return pager.items.at(-1)?.timestamp ?? Number.POSITIVE_INFINITY;
}

// One newest-first attachment list over several rooms, with a RoomAttachmentsPager
// paging each room.
export class MergeAttachmentsPager<K extends RoomAttachmentKind> {
  // null until the first sync and after dispose.
  #merged = $state.raw<Merged<K> | null>(null);

  constructor(
    private readonly core: CoreClient,
    readonly kind: K
  ) {}

  // Only items at or above the frontier are listed, so each batch belongs below the
  // ones already listed. The list is extended on read and memoized by hand, because
  // a $derived in a class freezes with the effect that creates it.
  get items(): MergedAttachment<K>[] {
    const merged = this.#merged;
    if (merged === null) return [];
    const frontier = Math.max(Number.NEGATIVE_INFINITY, ...merged.children.map(reach));
    const batch: MergedAttachment<K>[] = [];
    for (const child of merged.children) {
      const items = child.pager.items;
      while (child.taken < items.length && items[child.taken].timestamp >= frontier) {
        batch.push({ ...items[child.taken], roomId: child.roomId });
        child.taken += 1;
      }
    }
    if (batch.length > 0) {
      batch.sort((a, b) => b.timestamp - a.timestamp);
      merged.items = [...merged.items, ...batch];
    }
    return merged.items;
  }

  get loading(): boolean {
    return this.#merged?.children.some((child) => child.pager.loading) ?? true;
  }

  get failed(): boolean {
    return this.#merged?.children.some((child) => child.pager.failed) ?? false;
  }

  get exhausted(): boolean {
    return this.#merged?.children.every((child) => child.pager.exhausted) ?? false;
  }

  sync(roomIds: readonly string[]): void {
    const unique = roomIds.filter((roomId, index) => roomIds.indexOf(roomId) === index);
    const current = this.#merged?.children;
    if (
      current?.length === unique.length &&
      current.every((child, index) => child.roomId === unique[index])
    ) {
      return;
    }
    this.dispose();
    const children = unique.map((roomId) => {
      const pager = new RoomAttachmentsPager(this.core, this.kind);
      pager.sync(roomId);
      return { roomId, pager, taken: 0 };
    });
    this.#merged = { children, items: [] };
  }

  // Pages only the children that hold the frontier.
  loadMore(): void {
    const children = this.#merged?.children;
    if (!children || this.loading || this.failed || this.exhausted) return;
    const frontier = Math.max(...children.map(reach));
    for (const child of children.filter((entry) => reach(entry) === frontier)) {
      child.pager.loadMore();
    }
  }

  retry(): void {
    if (this.loading) return;
    for (const child of this.#merged?.children ?? []) {
      if (child.pager.failed) child.pager.retry();
    }
  }

  dispose(): void {
    for (const child of this.#merged?.children ?? []) child.pager.dispose();
    this.#merged = null;
  }
}
