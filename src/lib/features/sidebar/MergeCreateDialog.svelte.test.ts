// @vitest-environment happy-dom

import { mount, tick, unmount } from 'svelte';
import { beforeEach, expect, test, vi } from 'vitest';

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
const coreStub = vi.hoisted(() => ({
  rpc: { notifications: { setRoomsNotificationMode: vi.fn(() => Promise.resolve(null)) } },
}));
vi.mock('#lib/core/context.js', () => ({ useCoreClient: () => coreStub }));
const toastStub = vi.hoisted(() => ({ error: vi.fn(), undoable: vi.fn() }));
vi.mock('#lib/ui/toasts.svelte.js', () => ({ toasts: toastStub }));
vi.mock('#lib/rooms/room-list.svelte.js', () => ({
  useRoomList: () => ({
    get rooms() {
      return roomsFixture.rooms;
    },
    byId: (roomId: string) => roomsFixture.rooms.find((room) => room.room_id === roomId),
  }),
}));

import MergeCreateDialog from './MergeCreateDialog.svelte';
import { mergedRooms } from '#lib/rooms/merged-rooms.svelte.js';
import { withCounts } from '#lib/rooms/summary-fixtures.js';

beforeEach(() => {
  document.body.replaceChildren();
  mergedRooms.replace({});
  coreStub.rpc.notifications.setRoomsNotificationMode.mockClear();
  toastStub.undoable.mockClear();
  pageStub.state = {};
});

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
    group_members: [],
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
    can_manage_children: false,
    bridge: null,
    media_previews: null,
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
  onCreate?: (mergeId: string) => void | Promise<void>;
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

test('confirming with a selection creates the merge and hands its id to onCreate', async () => {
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

  expect(mergedRooms.list).toHaveLength(1);
  expect(mergedRooms.list[0]?.children.map((child) => child.roomId)).toEqual([
    '!from:example.org',
    '!b:example.org',
  ]);
  expect(mergedRooms.list[0]?.primary).toBe('!from:example.org');
  expect(onCreate).toHaveBeenCalledWith(mergedRooms.list[0]?.id);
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

test('supports an async onCreate that resolves after a delay, still handing over the merge id', async () => {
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
    expect(onCreate).toHaveBeenCalledWith(mergedRooms.list[0]?.id);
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
  expect(mergedRooms.list).toHaveLength(0);
  expect(coreStub.rpc.notifications.setRoomsNotificationMode).not.toHaveBeenCalled();
  await unmount(instance);
});

const MUTED: RoomListItemView['notification'] = { room: 'mute', default: 'all' };

function modeTrigger(): HTMLButtonElement {
  const trigger = Array.from(
    document.querySelectorAll<HTMLButtonElement>('.merge-create .form-field button.select')
  ).at(-1);
  if (!trigger) throw new Error('the notification mode select is missing');
  return trigger;
}

async function pickMode(label: string): Promise<void> {
  modeTrigger().click();
  await vi.waitFor(() => {
    expect(document.querySelector('[role="option"]')).not.toBeNull();
  });
  const option = Array.from(document.querySelectorAll<HTMLElement>('[role="option"]')).find(
    (item) => item.textContent.includes(label)
  );
  if (!option) throw new Error(`no mode option ${label}`);
  option.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerType: 'mouse' }));
  option.click();
  await tick();
}

async function clickApply(): Promise<void> {
  await tick();
  Array.from(document.querySelectorAll<HTMLButtonElement>('.actions button'))
    .find((button) => button.textContent.includes('room.mergeCreateApply'))
    ?.click();
}

test('the notification mode starts at the primary room mode', async () => {
  roomsFixture.rooms = [
    makeRoom({ ...fromRoom, notification: MUTED }),
    makeRoom({ room_id: '!a:example.org', name: 'Alice', is_direct: true }),
  ];
  const { instance } = await mountDialog({ fromRoom: roomsFixture.rooms[0] });

  expect(modeTrigger().textContent).toContain('room.notifyMute');
  await unmount(instance);
});

test('confirming creates the merge and writes the chosen mode to every joined child', async () => {
  const from = makeRoom({ ...fromRoom, notification: MUTED });
  roomsFixture.rooms = [
    from,
    makeRoom({ room_id: '!a:example.org', name: 'Alice', is_direct: true }),
    makeRoom({ room_id: '!b:example.org', name: 'Bob', is_direct: true }),
  ];
  const { instance } = await mountDialog({ fromRoom: from });

  await pickMode('room.notifyMentions');
  document.querySelectorAll<HTMLButtonElement>('.targets button').forEach((button) => {
    button.click();
  });
  await clickApply();

  await vi.waitFor(() => {
    expect(coreStub.rpc.notifications.setRoomsNotificationMode).toHaveBeenCalledTimes(1);
  });
  expect(mergedRooms.list).toHaveLength(1);
  expect(coreStub.rpc.notifications.setRoomsNotificationMode).toHaveBeenCalledWith({
    room_ids: ['!from:example.org', '!a:example.org', '!b:example.org'],
    mode: 'mentions',
  });
  await vi.waitFor(() => {
    expect(toastStub.undoable).toHaveBeenCalledWith(
      'room.mergeModeApplied:3',
      expect.objectContaining({ label: 'common.undo' })
    );
  });
  await unmount(instance);
});

test('the mode follows a changed primary until the user picks one', async () => {
  const props = $state({
    open: true,
    fromRoom,
    onCreate: vi.fn(),
  });
  roomsFixture.rooms = [fromRoom];
  const instance = mount(MergeCreateDialog, { target: document.body, props });
  await tick();
  expect(modeTrigger().textContent).toContain('room.notifyAll');

  props.fromRoom = makeRoom({ ...fromRoom, notification: MUTED });
  await tick();
  expect(modeTrigger().textContent).toContain('room.notifyMute');

  await pickMode('room.notifyMentions');
  props.fromRoom = makeRoom({ ...fromRoom, notification: { room: null, default: 'all' } });
  await tick();
  expect(modeTrigger().textContent).toContain('room.notifyMentions');
  await unmount(instance);
});
