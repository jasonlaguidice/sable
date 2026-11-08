import { expect, test } from 'vitest';

import type { MemberView } from '#src/generated/protocol';

import { combineMergeMembers } from './merge-member-list';

function member(userId: string, overrides: Partial<MemberView> = {}): MemberView {
  return {
    user_id: userId,
    display_name: null,
    avatar_url: null,
    power_level: 0,
    membership: 'join',
    real_name: null,
    real_avatar_url: null,
    member_ts: null,
    kicked: false,
    service: false,
    ...overrides,
  };
}

test('lists each user once across every child, in child order', () => {
  const combined = combineMergeMembers([
    [member('@alice:example.org'), member('@me:example.org')],
    [member('@me:example.org'), member('@bob:example.org')],
  ]);

  expect(combined.map((entry) => entry.user_id)).toEqual([
    '@alice:example.org',
    '@me:example.org',
    '@bob:example.org',
  ]);
});

test("a user's joined entry wins over their entry in another membership state", () => {
  const combined = combineMergeMembers([
    [member('@alice:example.org', { membership: 'leave', display_name: 'Old Alice' })],
    [member('@alice:example.org', { display_name: 'Alice' })],
  ]);

  expect(combined).toHaveLength(1);
  expect(combined[0].display_name).toBe('Alice');
});
