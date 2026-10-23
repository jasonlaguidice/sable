import type { MemberView } from '#src/generated/protocol';

// One entry per user typing in any child room, named from the members of a
// child they are typing in. A user typing in several children appears once.
export function mergeTypingUsers(
  childRoomIds: readonly string[],
  typingUserIds: (roomId: string) => readonly string[],
  membersFor: (roomId: string) => readonly MemberView[]
): { userId: string; name: string | null }[] {
  const names = new Map<string, string | null>();
  for (const roomId of childRoomIds) {
    for (const userId of typingUserIds(roomId)) {
      if (names.get(userId)) continue;
      const member = membersFor(roomId).find((candidate) => candidate.user_id === userId);
      names.set(userId, member?.display_name ?? null);
    }
  }
  return [...names].map(([userId, name]) => ({ userId, name }));
}

export function mergeTypingNames(
  childRoomIds: readonly string[],
  typingUserIds: (roomId: string) => readonly string[],
  membersFor: (roomId: string) => readonly MemberView[]
): (string | null)[] {
  return mergeTypingUsers(childRoomIds, typingUserIds, membersFor).map((user) => user.name);
}
