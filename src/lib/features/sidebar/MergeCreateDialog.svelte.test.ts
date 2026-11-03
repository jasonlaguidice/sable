// @vitest-environment happy-dom

import { mount, tick, unmount } from 'svelte';
import { expect, test, vi } from 'vitest';

import type { RoomListItemView } from '#src/generated/protocol';

const roomsFixture = vi.hoisted(() => ({ rooms: [] as RoomListItemView[] }));

// A shallow goto stores its state on the page, as SvelteKit does, so a
// DialogFrame's back guard sees its own history entry and stays open.
const pageStub = vi.hoisted(() => ({
  url: { pathname: '/' },
  params: {} as Record<string, string>,
  state: {} as Record<string, unknown>,
}));
vi.mock('$app/navigation', () => ({
  goto: vi.fn((_url: string, options?: { state?: Record<string, unknown> }) => {
    if (options?.state) pageStub.state = options.state;
    return Promise.resolve();
  }),
}));
vi.mock('$app/state', () => ({ page: pageStub }));
vi.mock('#lib/i18n.js', () => ({
  i18n: {
    t: (key: string, options?: Record<string, unknown>) =>
      options && 'count' in options ? `${key}:${String(options.count)}` : key,
  },
}));
vi.mock('#lib/rooms/room-list.svelte.js', () => ({ useRoomList: () => roomsFixture }));

import MergeCreateDialog from './MergeCreateDialog.svelte';
import { withCounts } from '#lib/rooms/summary-fixtures.js';

function makeRoom(overrides: Partial<RoomListItemView>): RoomListItemView {
  return withCounts({
    room_id: '!room:example.org',
    canonical_alias: null,
    name: null,
    topic: null,
    topic_html: null,
    avatar_url: null,
    is_direct: false,
    direct_targets: [],
    join_rule: 'invite',
    tags: [],
    state: 'joined',
    encrypted: null,
    room_kind: 'text',
    is_tombstoned: false,
    screen_sharers: [],
    call_participants: [],
    supports_knock: true,
    supports_restricted: true,
    supports_knock_restricted: true,
    space_children: [],
    unread: 0,
    notifying: 0,
    highlight: 0,
    marked_unread: false,
    latest_event: null,
    ...overrides,
  });
}

const fromRoom = makeRoom({ room_id: '!from:example.org', name: 'From Room', is_direct: true });

function checklistNames(): string[] {
  return Array.from(document.querySelectorAll('.targets .name')).map((node) => node.textContent);
}

async function mountDialog(props: {
  open?: boolean;
  fromRoom?: RoomListItemView;
  onCreate?: (childRoomIds: string[]) => void | Promise<void>;
}) {
  const onCreate = props.onCreate ?? vi.fn();
  const instance = mount(MergeCreateDialog, {
    target: document.body,
    props: { open: true, fromRoom, onCreate, ...props },
  });
  await tick();
  return { instance, onCreate };
}

test('lists other joined DMs, excluding the room the flow was started from', async () => {
  roomsFixture.rooms = [
    fromRoom,
    makeRoom({ room_id: '!a:example.org', name: 'Alice', is_direct: true }),
    makeRoom({ room_id: '!b:example.org', name: 'Bob', is_direct: true }),
  ];
  const { instance } = await mountDialog({});

  expect(checklistNames()).toEqual(['Alice', 'Bob']);
  await unmount(instance);
});

test('excludes non-direct rooms and rooms the account has not joined', async () => {
  roomsFixture.rooms = [
    fromRoom,
    makeRoom({ room_id: '!group:example.org', name: 'Group chat', is_direct: false }),
    makeRoom({
      room_id: '!invited:example.org',
      name: 'Pending',
      is_direct: true,
      state: 'invited',
    }),
    makeRoom({ room_id: '!ok:example.org', name: 'Carol', is_direct: true }),
  ];
  const { instance } = await mountDialog({});

  expect(checklistNames()).toEqual(['Carol']);
  await unmount(instance);
});

test('does not exclude a room already merged elsewhere', async () => {
  roomsFixture.rooms = [
    fromRoom,
    makeRoom({ room_id: '!already:example.org', name: 'Already merged', is_direct: true }),
  ];
  const { instance } = await mountDialog({});

  expect(checklistNames()).toEqual(['Already merged']);
  await unmount(instance);
});

test('a search filters the checklist by name', async () => {
  roomsFixture.rooms = [
    fromRoom,
    makeRoom({ room_id: '!a:example.org', name: 'Alice', is_direct: true }),
    makeRoom({ room_id: '!b:example.org', name: 'Bob', is_direct: true }),
  ];
  const { instance } = await mountDialog({});

  const input = document.querySelector<HTMLInputElement>('input.text-input');
  if (!input) throw new Error('search input missing');
  input.value = 'ali';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await tick();

  expect(checklistNames()).toEqual(['Alice']);
  await unmount(instance);
});

test('confirming with a selection calls onCreate with exactly the selected room ids', async () => {
  roomsFixture.rooms = [
    fromRoom,
    makeRoom({ room_id: '!a:example.org', name: 'Alice', is_direct: true }),
    makeRoom({ room_id: '!b:example.org', name: 'Bob', is_direct: true }),
  ];
  const onCreate = vi.fn();
  const { instance } = await mountDialog({ onCreate });

  const rows = Array.from(document.querySelectorAll<HTMLButtonElement>('.targets button'));
  rows.find((row) => row.textContent.includes('Bob'))?.click();
  await tick();

  const apply = Array.from(document.querySelectorAll<HTMLButtonElement>('.actions button')).find(
    (button) => button.textContent.includes('room.mergeCreateApply')
  );
  expect(apply?.disabled).toBe(false);
  apply?.click();
  await tick();

  expect(onCreate).toHaveBeenCalledWith(['!b:example.org']);
  await unmount(instance);
});

test('the apply button is disabled until at least one room is selected', async () => {
  roomsFixture.rooms = [
    fromRoom,
    makeRoom({ room_id: '!a:example.org', name: 'Alice', is_direct: true }),
  ];
  const { instance } = await mountDialog({});

  const apply = Array.from(document.querySelectorAll<HTMLButtonElement>('.actions button')).find(
    (button) => button.textContent.includes('room.mergeCreateApply')
  );
  expect(apply?.disabled).toBe(true);
  await unmount(instance);
});

test('supports an async onCreate that resolves after a delay, still passing the right ids', async () => {
  // The real race (DialogFrame's holdOverlayBack undoing an in-flight
  // navigation if the dialog closes too early) can't be reproduced by this
  // file's mocked `$app/navigation`/`$app/state` (same limitation as
  // `MergeInfoDialog.svelte.test.ts`'s dissolve-detection test). This test
  // only locks in that a genuinely async `onCreate` doesn't break anything
  // (a fire-and-forget call would silently swallow a rejected promise).
  roomsFixture.rooms = [
    fromRoom,
    makeRoom({ room_id: '!a:example.org', name: 'Alice', is_direct: true }),
  ];
  const onCreate = vi.fn(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
  const { instance } = await mountDialog({ onCreate });

  const rows = Array.from(document.querySelectorAll<HTMLButtonElement>('.targets button'));
  rows[0]?.click();
  await tick();

  const apply = Array.from(document.querySelectorAll<HTMLButtonElement>('.actions button')).find(
    (button) => button.textContent.includes('room.mergeCreateApply')
  );
  apply?.click();

  await vi.waitFor(() => {
    expect(onCreate).toHaveBeenCalledWith(['!a:example.org']);
  });
  await unmount(instance);
});

test('cancel closes without calling onCreate', async () => {
  roomsFixture.rooms = [
    fromRoom,
    makeRoom({ room_id: '!a:example.org', name: 'Alice', is_direct: true }),
  ];
  const onCreate = vi.fn();
  const { instance } = await mountDialog({ onCreate });

  const rows = Array.from(document.querySelectorAll<HTMLButtonElement>('.targets button'));
  rows[0]?.click();
  await tick();

  const cancel = Array.from(document.querySelectorAll<HTMLButtonElement>('.actions button')).find(
    (button) => button.textContent.includes('common.cancel')
  );
  cancel?.click();
  await tick();

  expect(onCreate).not.toHaveBeenCalled();
  await unmount(instance);
});
