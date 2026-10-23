// @vitest-environment happy-dom

import { render, screen, within } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import { tick } from 'svelte';
import { beforeEach, expect, test, vi } from 'vitest';

import type { NotificationModeView, RoomListItemView } from '#src/generated/protocol';

import { mergedRooms, type MergedRoom } from '#lib/rooms/merged-rooms.svelte.js';
import { withCounts } from '#lib/rooms/summary-fixtures.js';

import RoomOptionsMenu from './RoomOptionsMenu.svelte';

// A shallow goto stores its state on the page, as SvelteKit does, so a
// DialogFrame's back guard sees its own history entry and stays open.
const pageStub = vi.hoisted(() => ({
  url: { pathname: '/' },
  params: {} as Record<string, string>,
  state: {} as Record<string, unknown>,
}));

// RoomOptionsMenu reads these off the room list context, so the mock below
// hands out a room list backed by the same helpers the real one uses.
const roomsFixture = vi.hoisted(() => ({
  rooms: [] as RoomListItemView[],
  modes: {} as Record<string, NotificationModeView>,
}));

const coreStub = vi.hoisted(() => ({
  rpc: {
    timeline: {
      markRead: vi.fn(() => Promise.resolve(null)),
      markUnread: vi.fn(() => Promise.resolve(null)),
    },
  },
}));

vi.mock('$app/state', () => ({ page: pageStub }));
vi.mock('$app/navigation', () => ({
  goto: vi.fn(() => Promise.resolve()),
}));
vi.mock('$app/paths', () => ({
  resolve: (path: string, params: Record<string, string> = {}) => {
    const resolved = (path.startsWith('/') ? path : `/${path}`).replace(
      /\[([^\]]+)\]/g,
      (_, key: string) => params[key] ?? key
    );
    return resolved.startsWith('/(app)') ? resolved.slice('/(app)'.length) : resolved;
  },
}));

vi.mock('#lib/core/context.js', () => ({ useCoreClient: () => coreStub }));
vi.mock('#lib/i18n.js', () => ({ i18n: { t: (key: string) => key } }));
vi.mock('#lib/ui/toasts.svelte.js', () => ({ toasts: { error: vi.fn() } }));

vi.mock('#lib/rooms/room-list.svelte.js', async (importOriginal) => {
  const { mergeUnread } = await import('#lib/rooms/merge-unread.js');
  const { roomUnread } = await import('#lib/rooms/unread.js');
  return {
    ...(await importOriginal<object>()),
    useRoomList: () => ({
      rooms: roomsFixture.rooms,
      byId: (roomId: string | null | undefined) =>
        roomsFixture.rooms.find((room) => room.room_id === roomId),
      labelFor: (roomId: string) => {
        const room = roomsFixture.rooms.find((room) => room.room_id === roomId);
        return room ? (room.name ?? room.room_id) : roomId;
      },
      quietRoomIds: new Set<string>(),
      // RoomList.unreadForMerge, rebuilt from the fixture's per-room modes.
      unreadForMerge: (merge: { children: { roomId: string }[]; notifications: string }) =>
        mergeUnread(
          { children: merge.children, notifications: merge.notifications as NotificationModeView },
          (roomId) => roomsFixture.rooms.find((room) => room.room_id === roomId),
          (room) => roomUnread(room, roomsFixture.modes[room.room_id] ?? null)
        ),
    }),
  };
});
