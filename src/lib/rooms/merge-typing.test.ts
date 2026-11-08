import { expect, test } from 'vitest';

import type { MemberView } from '#src/generated/protocol';

import { mergeTypingNames } from './merge-typing.js';

function member(userId: string, displayName: string | null): MemberView {
  return {
    user_id: userId,
    display_name: displayName,
    avatar_url: null,
    power_level: 0,
    membership: 'join',
    member_ts: null,
    kicked: false,
    service: false,
    real_name: null,
    real_avatar_url: null,
  };
}

test('lists each typing user once, named from a child they are typing in', () => {
  const typing: Record<string, string[]> = {
    '!a:example.org': ['@jane:example.org', '@signal_1:example.org'],
    '!b:example.org': ['@jane:example.org', '@discord_2:example.org'],
  };
  const members: Record<string, MemberView[]> = {
    '!a:example.org': [member('@jane:example.org', null), member('@signal_1:example.org', 'Jo')],
    '!b:example.org': [
      member('@jane:example.org', 'Jane'),
      member('@discord_2:example.org', 'Jo (Discord)'),
    ],
  };

  expect(
    mergeTypingNames(
      ['!a:example.org', '!b:example.org'],
      (roomId) => typing[roomId] ?? [],
      (roomId) => members[roomId] ?? []
    )
  ).toEqual(['Jane', 'Jo', 'Jo (Discord)']);
});

test('keeps an unknown name for a typing user no child has loaded', () => {
  expect(
    mergeTypingNames(
      ['!a:example.org'],
      () => ['@stranger:example.org'],
      () => []
    )
  ).toEqual([null]);
});
