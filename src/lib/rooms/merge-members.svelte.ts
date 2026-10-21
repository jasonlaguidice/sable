import { SvelteMap } from 'svelte/reactivity';

import type { MemberView } from '#src/generated/protocol';

import { RoomMemberLoader } from './room-members.svelte.js';

const NO_MEMBERS: readonly MemberView[] = [];

// One RoomMemberLoader per child room of a merge, so each child's members
// load and cache exactly the way a single room's do.
export class MergeMemberLoader {
  private readonly loaders = new SvelteMap<string, RoomMemberLoader>();

  async load(
    roomIds: readonly string[],
    fetchMembers: (roomId: string) => Promise<MemberView[]>
  ): Promise<void> {
    for (const roomId of [...this.loaders.keys()]) {
      if (!roomIds.includes(roomId)) this.loaders.delete(roomId);
    }
    await Promise.all(
      roomIds.map((roomId) => {
        let loader = this.loaders.get(roomId);
        if (!loader) {
          loader = new RoomMemberLoader();
          this.loaders.set(roomId, loader);
        }
        return loader.load(roomId, fetchMembers);
      })
    );
  }

  readonly membersFor = (roomId: string): readonly MemberView[] =>
    this.loaders.get(roomId)?.members ?? NO_MEMBERS;

  // A user id names the same account in every child, so the first child
  // that knows a display name for it answers.
  readonly displayName = (userId: string): string | null => {
    for (const loader of this.loaders.values()) {
      const name = loader.members.find((member) => member.user_id === userId)?.display_name;
      if (name) return name;
    }
    return null;
  };
}
