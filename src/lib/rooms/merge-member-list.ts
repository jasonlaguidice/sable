import type { MemberView } from '#src/generated/protocol';

// One entry per user across every child's member list, in child order. A
// joined entry takes precedence over the same user's entry in any other
// membership state.
export function combineMergeMembers(lists: readonly (readonly MemberView[])[]): MemberView[] {
  const byUser = new Map<string, MemberView>();
  for (const members of lists) {
    for (const member of members) {
      const existing = byUser.get(member.user_id);
      if (!existing || (existing.membership !== 'join' && member.membership === 'join')) {
        byUser.set(member.user_id, member);
      }
    }
  }
  return [...byUser.values()];
}
