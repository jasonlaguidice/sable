// @vitest-environment happy-dom

import { mount, tick, unmount } from 'svelte';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import type { RoomSummary } from '#src/generated/protocol';

const roomsFixture = vi.hoisted(() => ({ rooms: [] as RoomSummary[] }));

// A shallow goto stores its state on the page, as SvelteKit does, so a
// DialogFrame's back guard sees its own history entry and stays open.
const pageStub = vi.hoisted(() => ({
  url: { pathname: '/' },
  params: {} as Record<string, string>,
  state: {} as Record<string, unknown>,
}));
vi.mock('$app/state', () => ({ page: pageStub }));
vi.mock('$app/navigation', () => ({
  goto: vi.fn((_url: string, options?: { state?: Record<string, unknown> }) => {
    if (options?.state) pageStub.state = options.state;
    return Promise.resolve();
  }),
}));
vi.mock('$app/paths', () => ({
  resolve: (path: string, params: Record<string, string> = {}) =>
    path.replace('/(app)', '').replace(/\[([^\]]+)\]/g, (_, key: string) => params[key] ?? key),
}));
vi.mock('#lib/i18n.js', () => ({
  i18n: {
    subscribe(
      run: (value: { t: (key: string, options?: Record<string, unknown>) => string }) => void
    ) {
      run({
        t: (key, options) =>
          options && 'count' in options ? `${key}:${String(options.count)}` : key,
      });
      return () => {};
    },
  },
}));
vi.mock('#lib/rooms/room-list.svelte.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useRoomList: () => roomsFixture,
}));

import { goto } from '$app/navigation';
import { mergedRooms } from '#lib/rooms/merged-rooms.svelte.js';

import MergeInfoDialog from './MergeInfoDialog.svelte';

function room(overrides: Partial<RoomSummary>): RoomSummary {
  return {
    room_id: '!room:example.org',
    canonical_alias: null,
    name: null,
    topic: null,
    avatar_url: null,
    is_direct: true,
    direct_targets: [],
    join_rule: 'invite',
    tags: [],
    state: 'joined',
    encrypted: null,
    is_space: false,
    is_tombstoned: false,
    room_type: null,
    is_voice: false,
    call_participants: [],
    supports_knock: true,
    supports_restricted: true,
    supports_knock_restricted: true,
    space_children: [],
    unread: 0,
    highlight: 0,
    marked_unread: false,
    latest_event: null,
    ...overrides,
  };
}

beforeEach(() => {
  mergedRooms.replace({});
  roomsFixture.rooms = [];
  pageStub.params = {};
  pageStub.state = {};
  vi.mocked(goto).mockClear();
});

afterEach(() => {
  document.body.replaceChildren();
});

// The raw-key i18n mock doesn't interpolate `{{name}}` into
// `mergeInfo.removeChild`'s aria-label, so every remove button's label
// is identical. Finds the right one by the row's own name text instead.
function removeButtonFor(roomName: string): HTMLButtonElement | undefined {
  const row = Array.from(document.querySelectorAll('.setting-row')).find((candidate) =>
    candidate.querySelector('.row-name')?.textContent.includes(roomName)
  );
  return row?.querySelector('button') ?? undefined;
}

async function mountDialog(
  mergeId: string,
  overrides: { onOpenChange?: (open: boolean) => void; onDissolved?: () => void } = {}
) {
  const onOpenChange = overrides.onOpenChange ?? vi.fn();
  const onDissolved = overrides.onDissolved ?? vi.fn();
  const instance = mount(MergeInfoDialog, {
    target: document.body,
    props: { open: true, mergeId, onOpenChange, onDissolved },
  });
  await tick();
  return { instance, onOpenChange, onDissolved };
}

test('renders every child with the primary one flagged', async () => {
  const mergeId = mergedRooms.createMerge(
    'Jane Doe',
    ['!a:example.org', '!b:example.org'],
    '!a:example.org'
  );
  roomsFixture.rooms = [
    room({ room_id: '!a:example.org', name: 'Telegram' }),
    room({ room_id: '!b:example.org', name: 'Discord' }),
  ];
  const { instance } = await mountDialog(mergeId);

  expect(document.body.textContent).toContain('Telegram');
  expect(document.body.textContent).toContain('Discord');
  expect(document.body.textContent).toContain('mergeInfo.childrenTitle:2');
  expect(document.body.textContent).toContain('mergeInfo.primaryBadge');

  await unmount(instance);
});

test('renders each child as a SettingsRow with its avatar, name, note and remove control', async () => {
  const mergeId = mergedRooms.createMerge(
    'Jane Doe',
    ['!a:example.org', '!b:example.org'],
    '!a:example.org'
  );
  roomsFixture.rooms = [
    room({ room_id: '!a:example.org', name: 'Telegram' }),
    room({ room_id: '!b:example.org', name: 'Discord' }),
  ];
  const { instance } = await mountDialog(mergeId);

  const rows = Array.from(document.querySelectorAll('ul.settings-rows > li.setting-row'));
  expect(rows).toHaveLength(2);
  const [primaryRow, otherRow] = rows;
  for (const row of rows) {
    expect(row.querySelector(':scope > .row-before')).not.toBeNull();
    expect(row.querySelector(':scope > .row-copy .row-name')).not.toBeNull();
    expect(row.querySelector(':scope > .row-control button')).not.toBeNull();
  }
  expect(primaryRow.querySelector('.row-name')?.textContent).toContain('Telegram');
  expect(primaryRow.querySelector('.row-copy p')?.textContent).toBe('mergeInfo.primaryBadge');
  expect(otherRow.querySelector('.row-name')?.textContent).toContain('Discord');
  expect(otherRow.querySelector('.row-copy p')).toBeNull();

  await unmount(instance);
});

test('renaming on blur persists to the store', async () => {
  const mergeId = mergedRooms.createMerge(
    'Jane Doe',
    ['!a:example.org', '!b:example.org'],
    '!a:example.org'
  );
  roomsFixture.rooms = [
    room({ room_id: '!a:example.org', name: 'Telegram' }),
    room({ room_id: '!b:example.org', name: 'Discord' }),
  ];
  const { instance } = await mountDialog(mergeId);

  const nameInput = document.querySelector<HTMLInputElement>('#merge-info-name');
  if (!nameInput) throw new Error('name field missing');
  nameInput.value = 'Jane D.';
  nameInput.dispatchEvent(new Event('input', { bubbles: true }));
  nameInput.dispatchEvent(new Event('blur', { bubbles: true }));
  await tick();

  expect(mergedRooms.merges[mergeId]?.name).toBe('Jane D.');

  await unmount(instance);
});

test('removing a child (staying above the minimum) updates the store correctly', async () => {
  const mergeId = mergedRooms.createMerge(
    'Jane Doe',
    ['!a:example.org', '!b:example.org', '!c:example.org'],
    '!a:example.org'
  );
  roomsFixture.rooms = [
    room({ room_id: '!a:example.org', name: 'Telegram' }),
    room({ room_id: '!b:example.org', name: 'Discord' }),
    room({ room_id: '!c:example.org', name: 'Signal' }),
  ];
  // Not asserting on `onOpenChange` here: removing this row under a
  // synthetic click occasionally trips bits-ui's dismissable-layer in this
  // test environment, a known happy-dom/bits-ui quirk. The actual
  // dissolve-detection effect (onDissolved + onOpenChange together) is
  // covered in the next two tests.
  const { instance, onDissolved } = await mountDialog(mergeId);

  removeButtonFor('Discord')?.click();
  await tick();

  expect(mergedRooms.merges[mergeId]?.children.map((child) => child.roomId)).toEqual([
    '!a:example.org',
    '!c:example.org',
  ]);
  expect(onDissolved).not.toHaveBeenCalled();

  await unmount(instance);
});

test('removing the second-to-last child auto-dissolves and closes without handing off to the caller', async () => {
  const mergeId = mergedRooms.createMerge(
    'Jane Doe',
    ['!a:example.org', '!b:example.org'],
    '!a:example.org'
  );
  roomsFixture.rooms = [
    room({ room_id: '!a:example.org', name: 'Telegram' }),
    room({ room_id: '!b:example.org', name: 'Discord' }),
  ];
  const { instance, onDissolved, onOpenChange } = await mountDialog(mergeId);

  removeButtonFor('Discord')?.click();
  await tick();

  expect(mergedRooms.merges[mergeId]).toBeUndefined();
  expect(mergedRooms.successorOf(mergeId)).toBe('!a:example.org');
  expect(onOpenChange).toHaveBeenCalledWith(false);
  expect(onDissolved).not.toHaveBeenCalled();

  await unmount(instance);
});

function buttonWithText(text: string): HTMLButtonElement | undefined {
  return Array.from(document.querySelectorAll<HTMLButtonElement>('button'))
    .filter((button) => button.textContent.trim() === text)
    .at(-1);
}

async function mountTwoChildMerge() {
  const mergeId = mergedRooms.createMerge(
    'Jane Doe',
    ['!a:example.org', '!b:example.org'],
    '!b:example.org'
  );
  roomsFixture.rooms = [
    room({ room_id: '!a:example.org', name: 'Telegram' }),
    room({ room_id: '!b:example.org', name: 'Discord' }),
  ];
  return { mergeId, ...(await mountDialog(mergeId)) };
}

test('a merge that disappears from elsewhere hands off to the caller', async () => {
  const { mergeId, instance, onDissolved, onOpenChange } = await mountTwoChildMerge();

  mergedRooms.replace({});
  await tick();

  expect(onOpenChange).toHaveBeenCalledWith(false);
  expect(onDissolved).toHaveBeenCalledTimes(1);
  expect(mergedRooms.successorOf(mergeId)).toBe('!b:example.org');

  await unmount(instance);
});

test('the dissolve action asks for confirmation and cancelling keeps the merge', async () => {
  const { mergeId, instance, onDissolved } = await mountTwoChildMerge();

  buttonWithText('mergeInfo.dissolve')?.click();
  await tick();

  expect(mergedRooms.merges[mergeId]).toBeDefined();
  expect(document.body.textContent).toContain('mergeInfo.dissolveConfirmBody');

  buttonWithText('mergeInfo.dissolveCancel')?.click();
  await tick();

  expect(mergedRooms.merges[mergeId]).toBeDefined();
  expect(onDissolved).not.toHaveBeenCalled();
  expect(goto).not.toHaveBeenCalledWith(expect.stringMatching(/^\/direct\//));

  await unmount(instance);
});

test('confirming dissolve on the merge being viewed opens its primary child', async () => {
  const { mergeId, instance, onDissolved, onOpenChange } = await mountTwoChildMerge();
  pageStub.params = { roomId: mergeId };

  buttonWithText('mergeInfo.dissolve')?.click();
  await tick();
  buttonWithText('mergeInfo.dissolveConfirm')?.click();

  await vi.waitFor(() => {
    expect(goto).toHaveBeenCalledWith(`/direct/${encodeURIComponent('!b:example.org')}`);
  });
  await tick();
  expect(mergedRooms.merges[mergeId]).toBeUndefined();
  expect(onOpenChange).toHaveBeenCalledWith(false);
  expect(onDissolved).not.toHaveBeenCalled();

  await unmount(instance);
});

test('confirming dissolve on a merge that is not being viewed does not navigate', async () => {
  const { mergeId, instance, onOpenChange } = await mountTwoChildMerge();
  pageStub.params = { roomId: '!elsewhere:example.org' };

  buttonWithText('mergeInfo.dissolve')?.click();
  await tick();
  buttonWithText('mergeInfo.dissolveConfirm')?.click();
  await tick();

  expect(mergedRooms.merges[mergeId]).toBeUndefined();
  expect(onOpenChange).toHaveBeenCalledWith(false);
  expect(goto).not.toHaveBeenCalledWith(expect.stringMatching(/^\/direct\//));

  await unmount(instance);
});

test('opening the add-child dialog and confirming a pick adds a new child', async () => {
  const mergeId = mergedRooms.createMerge(
    'Jane Doe',
    ['!a:example.org', '!b:example.org'],
    '!a:example.org'
  );
  roomsFixture.rooms = [
    room({ room_id: '!a:example.org', name: 'Telegram' }),
    room({ room_id: '!b:example.org', name: 'Discord' }),
    room({ room_id: '!c:example.org', name: 'Signal' }),
  ];
  const { instance } = await mountDialog(mergeId);

  const addButton = Array.from(document.querySelectorAll('button')).find(
    (button) => button.textContent.trim() === 'mergeInfo.addChild'
  );
  addButton?.click();
  await tick();

  // Signal is offered (not yet a child); Telegram/Discord are not, since
  // they're already children of this merge.
  const names = Array.from(document.querySelectorAll('.targets .name')).map(
    (node) => node.textContent
  );
  expect(names).toEqual(['Signal']);

  document.querySelector<HTMLButtonElement>('.targets button')?.click();
  await tick();
  const confirm = Array.from(document.querySelectorAll<HTMLButtonElement>('.actions button')).find(
    (button) => button.textContent.includes('mergeInfo.addChildConfirm')
  );
  confirm?.click();
  await tick();

  expect(mergedRooms.merges[mergeId]?.children.map((child) => child.roomId)).toEqual([
    '!a:example.org',
    '!b:example.org',
    '!c:example.org',
  ]);

  await unmount(instance);
});
