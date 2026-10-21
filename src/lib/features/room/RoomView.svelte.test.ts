// @vitest-environment happy-dom

import { mount, tick, unmount } from 'svelte';
import { afterEach, expect, test, vi } from 'vitest';

import type { RoomSummary } from '#src/generated/protocol';
import type { UnreadCount } from '#lib/rooms/spaces.js';

const fixture = vi.hoisted(() => ({
  rooms: [] as RoomSummary[],
}));

const pending = vi.hoisted(() => () => new Promise<never>(() => {}));

const coreStub = vi.hoisted(() => {
  const commands = new Proxy(
    {},
    {
      get: () => pending,
    }
  );
  return { session: { user_id: '@me:example.org' }, commands, subscribeEvents: () => () => {} };
});

const component = vi.hoisted(() => () => ({}));

vi.mock('$app/state', () => ({
  page: { params: {}, url: new URL('https://app.test/rooms/!open:example.org'), state: {} },
}));
vi.mock('$app/navigation', () => ({ goto: vi.fn(() => Promise.resolve()) }));
vi.mock('#lib/core/context.js', () => ({ useCoreClient: () => coreStub }));
vi.mock('#lib/config/runtime-config.js', () => ({
  runtimeConfig: () => new Promise(() => {}),
}));
vi.mock('#lib/rooms/room-list.svelte.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useRoomList: () => ({
    get rooms() {
      return fixture.rooms;
    },
    notificationsFor: (room: RoomSummary): UnreadCount => ({
      unread: room.unread,
      highlight: room.highlight,
    }),
    typingUserIds: () => [],
    byId: (roomId: string) => fixture.rooms.find((room) => room.room_id === roomId),
    start: () => Promise.resolve(),
  }),
}));
vi.mock('#lib/rooms/timeline.svelte.js', () => ({
  activeRoomTimeline: () => ({
    timeline: {
      items: [],
      mode: 'live',
      label: '',
      subscriptionId: null,
      unknownTyping: 0,
      oneTyping: '',
      twoTyping: '',
      threeTyping: '',
      manyTyping: '',
    },
    start: pending,
    stop: () => Promise.resolve(),
  }),
}));
vi.mock('./bookmarks.svelte.js', () => ({
  useBookmarks: () => ({ load: () => Promise.resolve() }),
}));
vi.mock('#lib/personas/personas.svelte.js', () => ({ usePersonaStore: () => ({}) }));
vi.mock('#lib/features/call/call-session.svelte.js', () => ({
  useCallSession: () => ({ active: null, failure: null, roomId: null, lifecycle: 'idle' }),
}));
vi.mock('./ConversationComposer.svelte', () => ({ default: component }));
vi.mock('#lib/features/widgets/WidgetsPanel.svelte', () => ({ default: component }));
vi.mock('#lib/features/composer/ScheduledMessages.svelte', () => ({ default: component }));
vi.mock('#lib/ui/primitives/BottomSheet.svelte', () => ({ default: component }));
vi.mock('#lib/ui/primitives/DialogFrame.svelte', () => ({ default: component }));
vi.mock('#lib/ui/primitives/IconButton.svelte', () => ({ default: component }));
vi.mock('#lib/features/call/CallDevicePreview.svelte', () => ({ default: component }));
vi.mock('#lib/features/call/VoiceLobby.svelte', () => ({ default: component }));
vi.mock('./JumpToTimeDialog.svelte', () => ({ default: component }));
vi.mock('./LeaveRoomDialog.svelte', () => ({ default: component }));
vi.mock('./MembersDrawer.svelte', () => ({ default: component }));
vi.mock('./ThreadPanel.svelte', () => ({ default: component }));
vi.mock('./MentionProfile.svelte', () => ({ default: component }));
vi.mock('./RoomHeader.svelte', () => ({ default: component }));
vi.mock('./RoomHeaderMenu.svelte', () => ({ default: component }));
vi.mock('./RoomInviteDialog.svelte', () => ({ default: component }));
vi.mock('./RoomPinMenu.svelte', () => ({ default: component }));
vi.mock('./RoomPredecessorNotice.svelte', () => ({ default: component }));
vi.mock('./RoomTombstoneBanner.svelte', () => ({ default: component }));
vi.mock('./RoomTopicViewer.svelte', () => ({ default: component }));
vi.mock('./RoomReadReceipts.svelte', () => ({ default: component }));
vi.mock('./RoomSettingsDialog.svelte', () => ({ default: component }));
vi.mock('./TimelineList.svelte', () => ({ default: component }));
vi.mock('./MediaViewer.svelte', () => ({ default: component }));

import { mergedRooms } from '#lib/rooms/merged-rooms.svelte.js';

import RoomView from './RoomView.svelte';

afterEach(() => {
  mergedRooms.replace({});
  document.body.replaceChildren();
});

function room(overrides: Partial<RoomSummary> & { room_id: string }): RoomSummary {
  return {
    name: null,
    state: 'joined',
    is_space: false,
    is_direct: false,
    unread: 0,
    highlight: 0,
    marked_unread: false,
    space_children: [],
    ...overrides,
  } as RoomSummary;
}

test('the window title leaves out mentions from rooms inside a muted merge', async () => {
  fixture.rooms = [
    room({ room_id: '!open:example.org', name: 'Open Room', highlight: 3, unread: 3 }),
    room({ room_id: '!a:example.org', is_direct: true, highlight: 5, unread: 5 }),
    room({ room_id: '!b:example.org', is_direct: true, highlight: 7, unread: 7 }),
  ];
  mergedRooms.replace({
    merge1: {
      name: 'Jane Doe',
      primary: '!a:example.org',
      children: [
        { roomId: '!a:example.org', icon: null },
        { roomId: '!b:example.org', icon: null },
      ],
      autoFollow: true,
      lastManualTarget: '!a:example.org',
      notifications: 'mute',
    },
  });

  const instance = mount(RoomView, {
    target: document.body,
    props: { roomId: '!open:example.org', room: fixture.rooms[0] },
  });
  await tick();

  expect(document.title).toBe('(3) Open Room - Sable');
  await unmount(instance);
});
