// @vitest-environment happy-dom

import { mount, tick, unmount } from 'svelte';
import { afterEach, expect, test, vi } from 'vitest';

import type { RoomListItemView } from '#src/generated/protocol';
import type { MergeChild } from '#lib/rooms/merged-rooms.svelte.js';
import { withCounts } from '#lib/rooms/summary-fixtures.js';

import { BREAKPOINTS } from '#lib/ui/breakpoints.js';

import MergeTargetPicker from './MergeTargetPicker.svelte';

vi.mock('#lib/i18n.js', () => import('#lib/test-support/i18n.js'));

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

function stubDesktop(): void {
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      matches: query === BREAKPOINTS.wide,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }))
  );
}

function room(overrides: Partial<RoomListItemView>): RoomListItemView {
  return withCounts({
    room_id: '!r:example.org',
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
  } as unknown as RoomListItemView);
}

// icon is normally an mxc:// URI. A plain https:// URL here dodges
// Avatar's MediaImage/core-context path (unmocked in this file), same
// tradeoff as RoomNav.svelte.test.ts's own merge-avatar test.
const children: MergeChild[] = [
  { roomId: '!telegram:example.org', icon: 'https://example.org/tg-icon.png' },
  { roomId: '!discord:example.org', icon: 'https://example.org/dc-icon.png' },
];

const rooms: RoomListItemView[] = [
  room({ room_id: '!telegram:example.org', name: 'Telegram Bridge' }),
  room({ room_id: '!discord:example.org', name: 'Discord Bridge' }),
];

async function openPicker(): Promise<void> {
  document.querySelector<HTMLButtonElement>('.merge-target-button')?.click();
  await tick();
}

test('the trigger shows the currently active target', async () => {
  const instance = mount(MergeTargetPicker, {
    target: document.body,
    props: {
      children,
      rooms,
      activeRoomId: '!telegram:example.org',
      autoFollow: true,
      onPick: vi.fn(),
      onToggleAutoFollow: vi.fn(),
    },
  });
  await tick();

  expect(document.querySelector('.merge-target-button')?.getAttribute('aria-label')).toContain(
    'Telegram Bridge'
  );
  expect(document.querySelector('.merge-target-button img')?.getAttribute('src')).toBe(
    'https://example.org/tg-icon.png'
  );

  await unmount(instance);
});

test('lists every child and highlights the active one', async () => {
  const instance = mount(MergeTargetPicker, {
    target: document.body,
    props: {
      children,
      rooms,
      activeRoomId: '!discord:example.org',
      autoFollow: true,
      onPick: vi.fn(),
      onToggleAutoFollow: vi.fn(),
    },
  });
  await tick();
  await openPicker();

  const options = document.querySelectorAll('.merge-target-option');
  expect(options).toHaveLength(2);
  expect(options[0].textContent).toContain('Telegram Bridge');
  expect(options[0].getAttribute('aria-pressed')).toBe('false');
  expect(options[1].textContent).toContain('Discord Bridge');
  expect(options[1].getAttribute('aria-pressed')).toBe('true');

  await unmount(instance);
});

test('tapping a child calls onPick with that child room id', async () => {
  const onPick = vi.fn();
  const instance = mount(MergeTargetPicker, {
    target: document.body,
    props: {
      children,
      rooms,
      activeRoomId: '!telegram:example.org',
      autoFollow: true,
      onPick,
      onToggleAutoFollow: vi.fn(),
    },
  });
  await tick();
  await openPicker();

  document.querySelectorAll<HTMLButtonElement>('.merge-target-option')[1]?.click();

  expect(onPick).toHaveBeenCalledWith('!discord:example.org');
  await unmount(instance);
});

test('the auto-follow switch reflects and toggles the current mode', async () => {
  const onToggleAutoFollow = vi.fn();
  const instance = mount(MergeTargetPicker, {
    target: document.body,
    props: {
      children,
      rooms,
      activeRoomId: '!telegram:example.org',
      autoFollow: true,
      onPick: vi.fn(),
      onToggleAutoFollow,
    },
  });
  await tick();
  await openPicker();

  const toggle = document.querySelector<HTMLButtonElement>(
    '.merge-target-auto-follow [role="switch"]'
  );
  expect(toggle?.getAttribute('aria-checked')).toBe('true');

  toggle?.click();

  expect(onToggleAutoFollow).toHaveBeenCalledWith(false);
  await unmount(instance);
});

test('falls back to the room id when a child has no resolvable name', async () => {
  const instance = mount(MergeTargetPicker, {
    target: document.body,
    props: {
      children: [{ roomId: '!unknown:example.org', icon: null }],
      rooms: [],
      activeRoomId: '!unknown:example.org',
      autoFollow: true,
      onPick: vi.fn(),
      onToggleAutoFollow: vi.fn(),
    },
  });
  await tick();
  await openPicker();

  expect(document.querySelector('.merge-target-option-name')?.textContent).toBe(
    '!unknown:example.org'
  );
  // No manual icon and no parent space to resolve from. Falls all the way
  // through the chain to the generic merge glyph, never a broken image.
  expect(document.querySelector('.merge-target-option img')).toBeNull();
  expect(document.querySelector('.merge-target-option svg')).not.toBeNull();

  await unmount(instance);
});

test('the desktop popover renders the same menu content and selection behavior', async () => {
  stubDesktop();
  const onPick = vi.fn();
  const instance = mount(MergeTargetPicker, {
    target: document.body,
    props: {
      children,
      rooms,
      activeRoomId: '!telegram:example.org',
      autoFollow: true,
      onPick,
      onToggleAutoFollow: vi.fn(),
    },
  });
  await tick();

  document.querySelector<HTMLButtonElement>('.merge-target-button')?.click();
  await tick();

  expect(document.querySelector('.merge-target-popover')).not.toBeNull();
  const options = document.querySelectorAll<HTMLButtonElement>('.merge-target-option');
  expect(options).toHaveLength(2);

  options[1].click();
  expect(onPick).toHaveBeenCalledWith('!discord:example.org');

  await unmount(instance);
});
