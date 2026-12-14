// @vitest-environment happy-dom

import { mount, tick, unmount } from 'svelte';
import { afterEach, expect, test, vi } from 'vitest';

import type { RoomListItemView } from '#src/generated/protocol';

const roomsFixture = vi.hoisted(() => ({ rooms: [] as RoomListItemView[] }));

vi.mock('#lib/i18n.js', () => ({
  i18n: {
    t: (key: string, options?: Record<string, unknown>) =>
      options && 'count' in options ? `${key}:${String(options.count)}` : key,
  },
}));
vi.mock('#lib/rooms/room-list.svelte.js', () => ({ useRoomList: () => roomsFixture }));

import MergeAddChildDialog from './MergeAddChildDialog.svelte';
import { withCounts } from '#lib/rooms/summary-fixtures.js';

function room(overrides: Partial<RoomListItemView>): RoomListItemView {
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
    is_tombstoned: false,
    room_kind: 'text',
    call_participants: [],
    screen_sharers: [],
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

function checklistNames(): string[] {
  return Array.from(document.querySelectorAll('.targets .name')).map((node) => node.textContent);
}

async function mountDialog(props: {
  excludeRoomIds?: readonly string[];
  onAdd?: (roomIds: string[]) => void;
}) {
  const onAdd = props.onAdd ?? vi.fn();
  const instance = mount(MergeAddChildDialog, {
    target: document.body,
    props: { open: true, excludeRoomIds: [], onAdd, ...props },
  });
  await tick();
  return { instance, onAdd };
}

afterEach(() => {
  document.body.replaceChildren();
});

test('lists joined DMs, excluding the current children', async () => {
  roomsFixture.rooms = [
    room({ room_id: '!a:example.org', name: 'Alice', is_direct: true }),
    room({ room_id: '!b:example.org', name: 'Bob', is_direct: true }),
  ];
  const { instance } = await mountDialog({ excludeRoomIds: ['!a:example.org'] });

  expect(checklistNames()).toEqual(['Bob']);
  await unmount(instance);
});

test('excludes non-direct rooms and rooms the account has not joined', async () => {
  roomsFixture.rooms = [
    room({ room_id: '!group:example.org', name: 'Group chat', is_direct: false }),
    room({ room_id: '!invited:example.org', name: 'Pending', is_direct: true, state: 'invited' }),
    room({ room_id: '!ok:example.org', name: 'Carol', is_direct: true }),
  ];
  const { instance } = await mountDialog({});

  expect(checklistNames()).toEqual(['Carol']);
  await unmount(instance);
});

test('does not exclude a room already in a different merge', async () => {
  roomsFixture.rooms = [
    room({ room_id: '!c:example.org', name: 'Already elsewhere', is_direct: true }),
  ];
  const { instance } = await mountDialog({ excludeRoomIds: [] });

  expect(checklistNames()).toEqual(['Already elsewhere']);
  await unmount(instance);
});

test('a search filters the checklist by name', async () => {
  roomsFixture.rooms = [
    room({ room_id: '!a:example.org', name: 'Alice', is_direct: true }),
    room({ room_id: '!b:example.org', name: 'Bob', is_direct: true }),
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

test('confirming a selection calls onAdd with exactly the selected room ids', async () => {
  roomsFixture.rooms = [
    room({ room_id: '!a:example.org', name: 'Alice', is_direct: true }),
    room({ room_id: '!b:example.org', name: 'Bob', is_direct: true }),
  ];
  const onAdd = vi.fn();
  const { instance } = await mountDialog({ onAdd });

  const rows = Array.from(document.querySelectorAll<HTMLButtonElement>('.targets button'));
  rows.find((row) => row.textContent.includes('Bob'))?.click();
  await tick();

  const confirm = Array.from(document.querySelectorAll<HTMLButtonElement>('.actions button')).find(
    (button) => button.textContent.includes('common.add')
  );
  expect(confirm?.disabled).toBe(false);
  confirm?.click();
  await tick();

  expect(onAdd).toHaveBeenCalledWith(['!b:example.org']);
  await unmount(instance);
});

test('the confirm button is disabled until at least one room is selected', async () => {
  roomsFixture.rooms = [room({ room_id: '!a:example.org', name: 'Alice', is_direct: true })];
  const { instance } = await mountDialog({});

  const confirm = Array.from(document.querySelectorAll<HTMLButtonElement>('.actions button')).find(
    (button) => button.textContent.includes('common.add')
  );
  expect(confirm?.disabled).toBe(true);
  await unmount(instance);
});

test('cancel closes without calling onAdd', async () => {
  roomsFixture.rooms = [room({ room_id: '!a:example.org', name: 'Alice', is_direct: true })];
  const onAdd = vi.fn();
  const { instance } = await mountDialog({ onAdd });

  const rows = Array.from(document.querySelectorAll<HTMLButtonElement>('.targets button'));
  rows[0]?.click();
  await tick();

  const cancel = Array.from(document.querySelectorAll<HTMLButtonElement>('.actions button')).find(
    (button) => button.textContent.includes('common.cancel')
  );
  cancel?.click();
  await tick();

  expect(onAdd).not.toHaveBeenCalled();
  await unmount(instance);
});
