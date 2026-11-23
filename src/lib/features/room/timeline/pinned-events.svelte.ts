import { createContext } from 'svelte';
import { SvelteSet } from 'svelte/reactivity';

import { isCoreError } from '#src/transport';
import type { Rpc, TimelineItemView } from '#src/generated/protocol';
import { t } from '#lib/i18n.js';

export type PinnedEventCommands = Pick<Rpc['timeline'], 'pinnedEvents' | 'setPinned'>;

export function pinErrorMessage(cause: unknown): string {
  return isCoreError(cause, 'denied') ? t('room.pinDenied') : t('errors.actionFailed');
}

export function latestPinChange(
  items: readonly Pick<TimelineItemView, 'id' | 'content'>[]
): string | null {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const { id, content } = items[index];
    if (content.kind === 'state_event' && content.change?.kind === 'pinned_events') return id;
  }
  return null;
}

export class PinnedEvents {
  readonly #ids = new SvelteSet<string>();
  // Per-room pinned ids, unioned into #ids below. Tracked per-room (not a
  // flat set) so loadMany/toggle can drop one room's ids without
  // discarding another's. Safe to union since event ids are globally unique.
  //
  // loadMany/toggle read and write this synchronously before their first
  // await, inside whatever $effect called them. A SvelteMap here caused an
  // infinite self-retriggering loop.
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- see above
  readonly #byRoom = new Map<string, readonly string[]>();
  #generation = 0;

  constructor(private readonly commands: PinnedEventCommands) {}

  has(eventId: string | null | undefined): boolean {
    return eventId !== null && eventId !== undefined && this.#ids.has(eventId);
  }

  // Single-room case, a thin wrapper over loadMany.
  async load(roomId: string): Promise<void> {
    await this.loadMany([roomId]);
  }

  // Fetches and unions every given room's pinned ids into one flat set.
  // Dropping a room clears its contribution immediately, before the new
  // fetch resolves, rather than leaving stale pins visible.
  async loadMany(roomIds: readonly string[]): Promise<void> {
    const generation = ++this.#generation;
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- a throwaway local used only to dedupe `roomIds`
    const unique = [...new Set(roomIds)];
    const unchanged =
      unique.length === this.#byRoom.size && unique.every((roomId) => this.#byRoom.has(roomId));

    if (!unchanged) {
      for (const roomId of [...this.#byRoom.keys()]) {
        if (!unique.includes(roomId)) this.#byRoom.delete(roomId);
      }
      this.#recompute();
    }

    const results = await Promise.allSettled(
      unique.map(async (roomId): Promise<readonly [string, readonly string[]]> => [
        roomId,
        await this.commands.pinnedEvents({ room_id: roomId }),
      ])
    );
    if (generation !== this.#generation) return;

    for (const result of results) {
      if (result.status === 'fulfilled') {
        this.#byRoom.set(result.value[0], result.value[1]);
      } else {
        console.warn('[sable timeline] pinned events unavailable', result.reason);
      }
    }
    this.#recompute();
  }

  // Synchronous population from a payload the caller already fetched (e.g.
  // room-open), skipping a redundant `pinnedEvents` round-trip.
  set(roomId: string, ids: readonly string[]): void {
    this.#generation += 1;
    this.#byRoom.set(roomId, ids);
    this.#recompute();
  }

  async toggle(roomId: string, eventId: string): Promise<void> {
    const generation = ++this.#generation;
    const ids = await this.commands.setPinned({
      room_id: roomId,
      event_id: eventId,
      pinned: !this.has(eventId),
    });
    if (generation !== this.#generation || !this.#byRoom.has(roomId)) return;
    this.#byRoom.set(roomId, ids);
    this.#recompute();
  }

  #recompute(): void {
    this.#ids.clear();
    for (const ids of this.#byRoom.values()) {
      for (const id of ids) this.#ids.add(id);
    }
  }
}

export const [usePinnedEvents, providePinnedEvents] = createContext<PinnedEvents>();
