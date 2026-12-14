// @vitest-environment happy-dom

import { render, screen } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import { afterEach, expect, test, vi } from 'vitest';

import type { RoomListItemView } from '#src/generated/protocol';

vi.mock('#lib/core/context.js');

const mocks = vi.hoisted(() => ({
  afterOverlayPops: vi.fn(() => Promise.resolve()),
  rooms: [] as RoomListItemView[],
  draftKeys: [] as ['read' | 'inject', string][],
}));

vi.mock('$app/navigation', () => import('#lib/test-support/app-navigation.js'));

import { goto } from '#lib/test-support/app-navigation.js';
vi.mock('$app/state', () => import('#lib/test-support/app-state.js'));
vi.mock('#lib/platform/overlay-back.svelte.js', () => ({
  afterOverlayPops: mocks.afterOverlayPops,
  holdOverlayBack: () => {},
}));
vi.mock('#lib/rooms/room-list.svelte.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('#lib/rooms/room-list.svelte.js')>()),
  useRoomList: () => ({
    rooms: mocks.rooms,
    badgeUnreadFor: () => undefined,
    whenListed: () => Promise.resolve(),
    byId: (roomId: string) => mocks.rooms.find((room) => room.room_id === roomId),
  }),
}));
vi.mock('#lib/composer/composer-drafts.svelte.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('#lib/composer/composer-drafts.svelte.js')>();
  return {
    ...actual,
    readDraft: (key: string, accountId = '') => {
      mocks.draftKeys.push(['read', key]);
      return actual.readDraft(key, accountId);
    },
    injectDraft: (key: string, draft: Parameters<typeof actual.injectDraft>[1], accountId = '') => {
      mocks.draftKeys.push(['inject', key]);
      actual.injectDraft(key, draft, accountId);
    },
  };
});

import { core } from '#lib/core/__mocks__/context.js';
import { mergedRooms } from '#lib/rooms/merged-rooms.svelte.js';

import type { ShareInbox } from './share-inbox.svelte.js';
import ShareTargetSheet from './ShareTargetSheet.svelte';

afterEach(() => {
  mocks.rooms.length = 0;
  mocks.draftKeys.length = 0;
  mergedRooms.merges = {};
  mocks.afterOverlayPops.mockReset();
  vi.mocked(goto).mockClear();
  core.session = null;
  core.accounts = [];
});

function joined(roomId: string, name: string): void {
  mocks.rooms.push({
    room_id: roomId,
    name,
    state: 'joined',
    latest_event: null,
    display_name: name,
  } as unknown as RoomListItemView);
}

function targetedInbox(roomId: string, clear = vi.fn(() => Promise.resolve())) {
  return {
    pending: true,
    text: 'hello',
    fileCount: 0,
    target: { userId: '@other:example.org', roomId },
    files: () => Promise.resolve([]),
    clear,
  } as unknown as ShareInbox;
}

/** A share carrying one file, aimed straight at a conversation. */
function fileInbox(roomId: string) {
  return {
    pending: true,
    text: 'notes',
    fileCount: 1,
    target: { userId: '@other:example.org', roomId },
    files: () => Promise.resolve([new File(['x'], 'holiday.png', { type: 'image/png' })]),
    clear: () => Promise.resolve(),
  } as unknown as ShareInbox;
}

function mergedAs(mergeId: string, childRoomIds: string[]): void {
  mergedRooms.merges = {
    [mergeId]: {
      name: 'Merged',
      primary: childRoomIds[0],
      children: childRoomIds.map((roomId) => ({ roomId, icon: null })),
      autoFollow: true,
      lastManualTarget: childRoomIds[0],
    },
  };
}

/** The sheet only stages under the account that owns the shared user id. */
function sharingAsOther(): void {
  Object.assign(core, {
    session: { account_id: 'other', user_id: '@other:example.org' },
    accounts: [{ account_id: 'other', user_id: '@other:example.org' }],
  });
}

test('a conversation picked in the system share sheet opens on its account without the picker', async () => {
  joined('!picked:example.org', 'Picked');
  mocks.afterOverlayPops.mockResolvedValue(undefined);
  const switchAccount = vi.fn((accountId: string) => {
    core.session = { account_id: accountId, user_id: '@other:example.org' };
    return Promise.resolve();
  });
  Object.assign(core, {
    session: { account_id: 'me', user_id: '@me:example.org' },
    accounts: [
      { account_id: 'me', user_id: '@me:example.org' },
      { account_id: 'other', user_id: '@other:example.org' },
    ],
    switchAccount,
  });
  const clear = vi.fn(() => Promise.resolve());

  render(ShareTargetSheet, { inbox: targetedInbox('!picked:example.org', clear) });

  await vi.waitFor(() => {
    expect(goto).toHaveBeenCalledWith(expect.stringContaining('/rooms/'), { replace: true });
  });
  expect(switchAccount).toHaveBeenCalledWith('other');
  expect(clear).toHaveBeenCalled();
  expect(screen.queryByRole('option')).toBeNull();
});

test('a picked conversation the account no longer has falls back to the picker', async () => {
  joined('!kept:example.org', 'Kept');
  Object.assign(core, {
    session: { account_id: 'other', user_id: '@other:example.org' },
    accounts: [{ account_id: 'other', user_id: '@other:example.org' }],
  });

  render(ShareTargetSheet, { inbox: targetedInbox('!left:example.org') });

  expect(await screen.findByRole('option', { name: /Kept/ })).toBeTruthy();
  expect(goto).not.toHaveBeenCalled();
});

test('picking a room navigates there only once the sheet has popped its history entry', async () => {
  mocks.rooms.push({
    room_id: '!a:example.org',
    name: 'Alpha',
    state: 'joined',
    latest_event: null,
    display_name: 'Alpha',
  } as unknown as RoomListItemView);
  let popped!: () => void;
  mocks.afterOverlayPops.mockReturnValue(
    new Promise<void>((resolve) => {
      popped = resolve;
    })
  );
  const clear = vi.fn(() => Promise.resolve());
  const inbox = {
    pending: true,
    text: '',
    fileCount: 1,
    files: () => Promise.resolve([new File(['x'], 'holiday.png', { type: 'image/png' })]),
    clear,
  } as unknown as ShareInbox;

  const user = userEvent.setup();
  render(ShareTargetSheet, { inbox });

  await user.click(await screen.findByRole('option', { name: /Alpha/ }));
  await vi.waitFor(() => {
    expect(mocks.afterOverlayPops).toHaveBeenCalled();
  });
  expect(clear).toHaveBeenCalled();
  expect(goto).not.toHaveBeenCalled();

  popped();
  await vi.waitFor(() => {
    expect(goto).toHaveBeenCalledWith(expect.stringContaining('/rooms/'), {
      replace: true,
    });
  });
});

test('a file shared to a merge child stages under the merge, not the child room', async () => {
  mocks.rooms.push({
    room_id: '!child:example.org',
    name: 'Child',
    state: 'joined',
    latest_event: null,
    display_name: 'Child',
    is_direct: true,
    is_tombstoned: false,
    space_children: [],
  } as unknown as RoomListItemView);
  mergedAs('merge1', ['!child:example.org', '!sibling:example.org']);
  sharingAsOther();

  render(ShareTargetSheet, { inbox: fileInbox('!child:example.org') });

  await vi.waitFor(() => {
    expect(goto).toHaveBeenCalledWith(expect.stringContaining('/direct/'), { replace: true });
  });
  expect(mocks.draftKeys).toEqual([
    ['read', 'merge1'],
    ['inject', 'merge1'],
  ]);
});

test('a file shared to a merge child opened through its space stages under the room id', async () => {
  mocks.rooms.push(
    {
      room_id: '!space:example.org',
      name: 'Team',
      state: 'joined',
      latest_event: null,
      display_name: 'Team',
      room_kind: 'space',
      is_tombstoned: false,
      space_children: [{ room_id: '!inner:example.org' }],
    } as unknown as RoomListItemView,
    {
      room_id: '!inner:example.org',
      name: 'Inner',
      state: 'joined',
      latest_event: null,
      display_name: 'Inner',
      is_tombstoned: false,
      space_children: [],
    } as unknown as RoomListItemView
  );
  mergedAs('merge1', ['!inner:example.org', '!sibling:example.org']);
  sharingAsOther();

  render(ShareTargetSheet, { inbox: fileInbox('!inner:example.org') });

  await vi.waitFor(() => {
    expect(goto).toHaveBeenCalledWith(expect.stringContaining('/space/'), { replace: true });
  });
  expect(mocks.draftKeys).toEqual([
    ['read', '!inner:example.org'],
    ['inject', '!inner:example.org'],
  ]);
});

test('a file shared to a room outside any merge stages under the room id', async () => {
  joined('!plain:example.org', 'Plain');
  sharingAsOther();

  render(ShareTargetSheet, { inbox: fileInbox('!plain:example.org') });

  await vi.waitFor(() => {
    expect(goto).toHaveBeenCalledWith(expect.stringContaining('/rooms/'), { replace: true });
  });
  expect(mocks.draftKeys).toEqual([
    ['read', '!plain:example.org'],
    ['inject', '!plain:example.org'],
  ]);
});
