import { expect, test, vi } from 'vitest';

import type { RoomPermissionsView } from '#src/generated/protocol';

type ChildRedactResolver = (roomId: string) => { canRedactOwn: boolean; canRedactOthers: boolean };

const coreFixture = vi.hoisted(() => {
  const permissions = vi.fn<(args: { room_id: string }) => Promise<RoomPermissionsView>>(
    (_args: { room_id: string }) => Promise.reject(new Error('no permission view mocked'))
  );
  return {
    permissions,
    newCore() {
      return {
        session: null,
        subscribeEvents: () => {},
        rpc: { members: { permissions } },
      };
    },
  };
});

vi.mock('#lib/core/context.js', () => ({
  useCoreClient: () => coreFixture.newCore(),
}));

import { mergedRedactPermissions } from './merge-redact-permissions.svelte.js';

function permissionsView(overrides: Partial<RoomPermissionsView> = {}): RoomPermissionsView {
  return {
    own_power_level: 0,
    can_post: true,
    can_react: true,
    can_redact_own: true,
    can_redact_others: false,
    can_invite: true,
    can_kick: false,
    can_ban: false,
    can_change_settings: true,
    can_pin: true,
    can_change_join_rule: false,
    can_change_power_levels: true,
    can_manage_children: false,
    ...overrides,
  };
}

/** Builds a resolver whose rpc answers each room from `views` and records every fetch in `fetches`. */
function resolverFor(
  views: Record<string, RoomPermissionsView | undefined>,
  fetches: string[]
): ChildRedactResolver {
  coreFixture.permissions.mockReset();
  coreFixture.permissions.mockImplementation((args: { room_id: string }) => {
    fetches.push(args.room_id);
    const view = views[args.room_id];
    if (view === undefined) return Promise.reject(new Error(`no view mocked for ${args.room_id}`));
    return Promise.resolve(view);
  });
  // Each resolver gets a fresh core, so RoomPermissions' view cache starts empty.
  return mergedRedactPermissions();
}

/** Drains enough microtasks for the cold fetch promise chain to settle. */
async function settle(): Promise<void> {
  for (let tick = 0; tick < 8; tick += 1) await Promise.resolve();
}

test('defaults to own-only redaction before the view loads', async () => {
  const fetches: string[] = [];
  const resolver = resolverFor({}, fetches);

  expect(resolver('!a:example.org')).toEqual({ canRedactOwn: true, canRedactOthers: false });
  await settle();

  // The rejected fetch leaves no view, so the timeline defaults stay.
  expect(fetches).toEqual(['!a:example.org']);
  expect(resolver('!a:example.org')).toEqual({ canRedactOwn: true, canRedactOthers: false });
});

test('answers each child room from its own loaded view', async () => {
  const fetches: string[] = [];
  const resolver = resolverFor(
    {
      '!a:example.org': permissionsView({ can_redact_own: false, can_redact_others: true }),
      '!b:example.org': permissionsView({ can_redact_own: false, can_redact_others: false }),
    },
    fetches
  );

  // Nothing has loaded yet, so both rooms answer with the defaults.
  expect(resolver('!a:example.org')).toEqual({ canRedactOwn: true, canRedactOthers: false });
  expect(resolver('!b:example.org')).toEqual({ canRedactOwn: true, canRedactOthers: false });
  await settle();

  expect(resolver('!a:example.org')).toEqual({ canRedactOwn: false, canRedactOthers: true });
  expect(resolver('!b:example.org')).toEqual({ canRedactOwn: false, canRedactOthers: false });
});

test('fetches each room once, however often it is queried', async () => {
  const fetches: string[] = [];
  const resolver = resolverFor(
    {
      '!a:example.org': permissionsView(),
      '!b:example.org': permissionsView(),
    },
    fetches
  );

  resolver('!a:example.org');
  await settle();
  resolver('!a:example.org');
  resolver('!b:example.org');
  await settle();
  resolver('!a:example.org');
  resolver('!b:example.org');

  expect(fetches).toEqual(['!a:example.org', '!b:example.org']);
});
