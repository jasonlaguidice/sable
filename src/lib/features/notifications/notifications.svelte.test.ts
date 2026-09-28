// @vitest-environment happy-dom

import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import type { NotificationView, RoomSummary } from '#src/generated/protocol';

const mocks = vi.hoisted(() => ({
  retire: vi.fn().mockResolvedValue(undefined),
  setReadRoom: vi.fn().mockResolvedValue(undefined),
  ackWebPusher: vi.fn().mockResolvedValue(undefined),
  watchNativePushMessages: vi.fn().mockResolvedValue(() => {}),
  sound: vi.fn().mockResolvedValue(undefined),
  // Media loading (fetch, blob URLs) isn't available in this test
  // environment. Mocked so icon resolution (`avatar`/`mergeAvatar`) is
  // deterministic.
  loadMediaUrl: vi.fn(() => Promise.resolve('mocked-icon-url')),
}));

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => false }));
vi.mock('#lib/platform/native-notifications.js', () => ({
  watchNativePushMessages: mocks.watchNativePushMessages,
}));
vi.mock('./retire', () => ({ retireRoomAlerts: mocks.retire }));
vi.mock('./sound', () => ({ playNotificationSound: mocks.sound }));
vi.mock('#lib/ui/media-url.js', () => ({ loadMediaUrl: mocks.loadMediaUrl }));

import type { CoreClient } from '#lib/core/client.svelte.js';

import { mergedRooms } from '#lib/rooms/merged-rooms.svelte.js';

import { NotificationCenter } from './notifications.svelte';
import { preferences } from '#lib/settings/preferences.svelte.js';

class FakeNotification {
  static permission: NotificationPermission = 'granted';
  static instances: FakeNotification[] = [];
  readonly title: string;
  readonly options: NotificationOptions;
  #listeners = new Map<string, (() => void)[]>();

  constructor(title: string, options: NotificationOptions = {}) {
    this.title = title;
    this.options = options;
    FakeNotification.instances.push(this);
  }

  addEventListener(type: string, callback: () => void): void {
    const list = this.#listeners.get(type) ?? [];
    list.push(callback);
    this.#listeners.set(type, list);
  }

  close(): void {
    for (const callback of this.#listeners.get('close') ?? []) callback();
  }

  click(): void {
    for (const callback of this.#listeners.get('click') ?? []) callback();
  }
}

beforeEach(() => {
  mocks.retire.mockClear();
  mocks.setReadRoom.mockClear();
  mocks.ackWebPusher.mockClear();
  mocks.watchNativePushMessages.mockClear();
  mocks.sound.mockClear();
  mocks.loadMediaUrl.mockClear();
  preferences.systemNotifications = false;
  preferences.notificationSounds = true;
  preferences.notifyOnce = true;
  preferences.clearNotificationsOnRead = true;
  mergedRooms.replace({});
  FakeNotification.instances = [];
  vi.stubGlobal('Notification', FakeNotification);
});

afterEach(() => vi.unstubAllGlobals());

function room(unread: number): RoomSummary {
  return {
    room_id: '!room:example.org',
    state: 'joined',
    unread,
    highlight: 0,
    marked_unread: false,
    avatar_url: null,
  } as RoomSummary;
}

function center(rooms: () => readonly RoomSummary[] = () => []): NotificationCenter {
  const notifications = new NotificationCenter();
  notifications.start(
    {
      session: { account_id: 'a1', user_id: '@me:example.org' },
      commands: { setReadRoom: mocks.setReadRoom, ackWebPusher: mocks.ackWebPusher },
      subscribeEvents: () => () => {},
    } as unknown as CoreClient,
    () => {},
    rooms
  );
  return notifications;
}

test('a room read after it was unread retires its alerts', () => {
  const notifications = center();

  notifications.retireRead([room(2)]);
  expect(mocks.retire).not.toHaveBeenCalled();

  notifications.retireRead([room(0)]);
  expect(mocks.retire).toHaveBeenCalledWith('@me:example.org', '!room:example.org');
});

test('a room already read on another device retires a cold notification', () => {
  const notifications = center();

  notifications.retireRead([room(0)]);
  notifications.retireRead([room(0)]);

  expect(mocks.retire).toHaveBeenCalledExactlyOnceWith('@me:example.org', '!room:example.org');
});

test('opening a room retires its alerts and tells the core to skip it', () => {
  const notifications = center();

  notifications.readRoom('!room:example.org');

  expect(mocks.setReadRoom).toHaveBeenCalledWith('!room:example.org');
  expect(mocks.retire).toHaveBeenCalledWith('@me:example.org', '!room:example.org');
});

test('leaving a room clears the core-side gate', () => {
  const notifications = center();

  notifications.readRoom('!room:example.org');
  notifications.readRoom(null);

  expect(mocks.setReadRoom).toHaveBeenLastCalledWith(null);
});

test('an Android push for the room being read is immediately retired', () => {
  const notifications = center();
  notifications.readRoom('!room:example.org');
  mocks.retire.mockClear();

  const handler = mocks.watchNativePushMessages.mock.calls[0]?.[0] as
    | ((message: { message: string }) => void)
    | undefined;
  handler?.({ message: JSON.stringify({ notification: { room_id: '!room:example.org' } }) });

  expect(mocks.retire).toHaveBeenCalledExactlyOnceWith('@me:example.org', '!room:example.org');
});

test('a native MSC4174 validation push without native handling is acknowledged without an alert', async () => {
  center();
  const handler = mocks.watchNativePushMessages.mock.calls[0]?.[0] as
    | ((message: { message: string }) => void)
    | undefined;

  handler?.({ message: JSON.stringify({ app_id: 'moe.sable.webpush', ack_token: 'token' }) });

  await vi.waitFor(() => {
    expect(mocks.ackWebPusher).toHaveBeenCalledWith('moe.sable.webpush', 'token');
  });
  expect(mocks.retire).not.toHaveBeenCalled();
});

test('native activation work is not acknowledged a second time by JavaScript', () => {
  center();
  const handler = mocks.watchNativePushMessages.mock.calls[0]?.[0] as
    | ((message: { message: string; nativeActivation: boolean }) => void)
    | undefined;
  handler?.({
    message: JSON.stringify({ app_id: 'moe.sable.webpush', ack_token: 'token' }),
    nativeActivation: true,
  });
  expect(mocks.ackWebPusher).not.toHaveBeenCalled();
  expect(mocks.retire).not.toHaveBeenCalled();
});

function invite(): NotificationView {
  return {
    user_id: '@me:example.org',
    room_id: '!room:example.org',
    event_id: null,
    room_name: 'Alice',
    room_avatar_url: null,
    is_direct: true,
    encrypted: false,
    sender: '@alice:example.org',
    sender_name: 'Alice',
    sender_avatar_url: null,
    body: 'invited you',
    mention: false,
    noisy: false,
  };
}

test('shows ordinary channel messages when browser notifications are enabled', async () => {
  const show = vi.fn();
  class BrowserNotification {
    static permission = 'granted';
    constructor(title: string, options: NotificationOptions) {
      show(title, options);
    }
    addEventListener() {}
    close() {}
  }
  vi.stubGlobal('Notification', BrowserNotification);
  preferences.systemNotifications = true;
  preferences.notificationContent = true;
  const notifications = center();
  notifications.present({
    ...invite(),
    event_id: '$message',
    is_direct: false,
    room_name: 'General',
    body: 'Hello everyone',
  });
  await vi.waitFor(() => {
    expect(show).toHaveBeenCalledWith(
      'General',
      expect.objectContaining({
        body: 'Alice: Hello everyone',
        tag: '@me:example.org !room:example.org',
      })
    );
  });
  notifications.stop();
});

test.each(['joined', 'left', 'banned'] as const)(
  'an invite survives unrelated updates until its membership becomes %s',
  (state) => {
    const notifications = center();
    notifications.present(invite());
    notifications.retireRead([]);
    notifications.retireRead([{ ...room(0), state: 'invited' }]);
    notifications.retireRead([
      { ...room(0), state: 'invited' },
      { ...room(2), room_id: '!other:example.org', state: 'joined' },
    ]);
    expect(mocks.retire).not.toHaveBeenCalled();

    notifications.retireRead([{ ...room(0), state }]);
    expect(mocks.retire).toHaveBeenCalledExactlyOnceWith('@me:example.org', '!room:example.org');
  }
);

test('rejecting an invite removes its entry from the SDK non-left room list', () => {
  const notifications = center();
  notifications.present(invite());
  notifications.retireRead([{ ...room(0), state: 'invited' }]);
  notifications.retireRead([]);
  expect(mocks.retire).toHaveBeenCalledExactlyOnceWith('@me:example.org', '!room:example.org');
});

function plainMessage(eventId: string): NotificationView {
  return { ...invite(), event_id: eventId, body: 'Hello', noisy: true };
}

test('a second message in a room with a standing alert does not sound again', () => {
  const notifications = center();

  notifications.present(plainMessage('$one'));
  expect(mocks.sound).toHaveBeenCalledTimes(1);

  notifications.present(plainMessage('$two'));
  expect(mocks.sound).toHaveBeenCalledTimes(1);

  notifications.retireRead([room(0)]);
  notifications.present(plainMessage('$three'));
  expect(mocks.sound).toHaveBeenCalledTimes(2);
});

test('every message sounds while only notifying once is off', () => {
  preferences.notifyOnce = false;
  const notifications = center();

  notifications.present(plainMessage('$one'));
  notifications.present(plainMessage('$two'));

  expect(mocks.sound).toHaveBeenCalledTimes(2);
});

// Notification identity for a merge's hidden children
// Foreground/in-app only

function message(overrides: Partial<NotificationView> = {}): NotificationView {
  return {
    user_id: '@me:example.org',
    room_id: '!a:example.org',
    event_id: '$1',
    room_name: 'Telegram',
    room_avatar_url: null,
    is_direct: true,
    encrypted: false,
    sender: '@alice:example.org',
    sender_name: 'Alice',
    sender_avatar_url: null,
    body: 'hi',
    mention: false,
    noisy: true,
    ...overrides,
  };
}

function makeMerge(overrides: Record<string, unknown> = {}) {
  return {
    name: 'Jane Doe',
    primary: '!a:example.org',
    children: [
      { roomId: '!a:example.org', icon: null },
      { roomId: '!b:example.org', icon: null },
    ],
    autoFollow: true,
    lastManualTarget: '!a:example.org',
    notifications: 'all' as const,
    ...overrides,
  };
}

test("a child's notification identifies as its merge, not the real room", async () => {
  preferences.systemNotifications = true;
  mergedRooms.replace({ merge1: makeMerge() });
  const notifications = center();

  notifications.present(message());

  await vi.waitFor(() => {
    expect(FakeNotification.instances).toHaveLength(1);
  });
  expect(FakeNotification.instances[0].title).toBe('Jane Doe');
});

test('messages from two different children of the same merge share one OS notification', async () => {
  preferences.systemNotifications = true;
  preferences.notificationContent = true;
  mergedRooms.replace({ merge1: makeMerge() });
  const notifications = center();

  notifications.present(message({ room_id: '!a:example.org', body: 'from telegram' }));
  await vi.waitFor(() => {
    expect(FakeNotification.instances).toHaveLength(1);
  });

  notifications.present(
    message({ room_id: '!b:example.org', body: 'from discord', event_id: '$2' })
  );
  await vi.waitFor(() => {
    expect(FakeNotification.instances).toHaveLength(2);
  });

  const [first, second] = FakeNotification.instances;
  expect(second.options.tag).toBe(first.options.tag);
  expect(second.options.body).toContain('from telegram');
  expect(second.options.body).toContain('from discord');
});

test('a real (unmerged) room keeps identifying as itself', async () => {
  preferences.systemNotifications = true;
  mergedRooms.replace({ merge1: makeMerge() });
  const notifications = center();

  notifications.present(message({ room_id: '!unrelated:example.org', room_name: 'Some Room' }));

  await vi.waitFor(() => {
    expect(FakeNotification.instances).toHaveLength(1);
  });
  expect(FakeNotification.instances[0].title).toBe('Some Room');
});

test('a muted merge shows no notification for any of its children', async () => {
  preferences.systemNotifications = true;
  mergedRooms.replace({ merge1: makeMerge({ notifications: 'mute' }) });
  const notifications = center();

  notifications.present(message());
  // Wait for a settle window. Confirm this stays empty
  await new Promise((resolve) => setTimeout(resolve, 20));

  expect(FakeNotification.instances).toHaveLength(0);
});

test('a mentions-only merge only shows a mention, not an ordinary message', async () => {
  preferences.systemNotifications = true;
  mergedRooms.replace({ merge1: makeMerge({ notifications: 'mentions' }) });
  const notifications = center();

  notifications.present(message({ mention: false }));
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(FakeNotification.instances).toHaveLength(0);

  notifications.present(message({ mention: true, event_id: '$2' }));
  await vi.waitFor(() => {
    expect(FakeNotification.instances).toHaveLength(1);
  });
});

test('opening a merge suppresses in-app popups for its children, like opening a real room', async () => {
  preferences.systemNotifications = true;
  mergedRooms.replace({ merge1: makeMerge() });
  const notifications = center();

  notifications.readMerge('merge1', ['!a:example.org', '!b:example.org']);
  notifications.present(message({ room_id: '!b:example.org' }));
  await new Promise((resolve) => setTimeout(resolve, 20));

  expect(FakeNotification.instances).toHaveLength(0);
});

test("a message in an open merge's child plays no sound", () => {
  mergedRooms.replace({ merge1: makeMerge() });
  const notifications = center();

  notifications.readMerge('merge1', ['!a:example.org', '!b:example.org']);
  notifications.present(message({ room_id: '!a:example.org' }));
  notifications.present(message({ room_id: '!b:example.org', event_id: '$2' }));

  expect(mocks.sound).not.toHaveBeenCalled();
});

test('opening a merge leaves the core gate open and retires every child', async () => {
  preferences.systemNotifications = true;
  mergedRooms.replace({ merge1: makeMerge() });
  const notifications = center(() => [
    { room_id: '!a:example.org', unread: 2 } as RoomSummary,
    { room_id: '!b:example.org', unread: 3 } as RoomSummary,
  ]);
  notifications.present(message({ room_id: '!a:example.org' }));
  await vi.waitFor(() => {
    expect(FakeNotification.instances).toHaveLength(1);
  });
  const closed = vi.fn();
  FakeNotification.instances[0].addEventListener('close', closed);

  notifications.readMerge('merge1', ['!a:example.org', '!b:example.org']);

  expect(mocks.setReadRoom).toHaveBeenLastCalledWith(null);
  expect(mocks.retire).toHaveBeenCalledWith('@me:example.org', '!a:example.org');
  expect(mocks.retire).toHaveBeenCalledWith('@me:example.org', '!b:example.org');
  expect(closed).toHaveBeenCalledOnce();
});

test("an Android push for an open merge's child is immediately retired", () => {
  const notifications = center();
  notifications.readMerge('merge1', ['!a:example.org', '!b:example.org']);
  mocks.retire.mockClear();

  const handler = mocks.watchNativePushMessages.mock.calls[0]?.[0] as
    | ((message: { message: string }) => void)
    | undefined;
  handler?.({ message: JSON.stringify({ notification: { room_id: '!b:example.org' } }) });

  expect(mocks.retire).toHaveBeenCalledExactlyOnceWith('@me:example.org', '!b:example.org');
});

test('leaving a merge lets its children alert again', () => {
  mergedRooms.replace({ merge1: makeMerge() });
  const notifications = center();

  notifications.readMerge('merge1', ['!a:example.org', '!b:example.org']);
  notifications.readRoom(null);
  notifications.present(message({ room_id: '!a:example.org' }));

  expect(mocks.sound).toHaveBeenCalledOnce();
});

test('a click still opens the real child room/event', async () => {
  preferences.systemNotifications = true;
  mergedRooms.replace({ merge1: makeMerge() });
  const openSpy = vi.fn();
  const notifications = new NotificationCenter();
  notifications.start(
    {
      session: { account_id: 'a1', user_id: '@me:example.org' },
      commands: { setReadRoom: mocks.setReadRoom, ackWebPusher: mocks.ackWebPusher },
      subscribeEvents: () => () => {},
    } as unknown as CoreClient,
    openSpy
  );

  notifications.present(message({ room_id: '!b:example.org', event_id: '$evt' }));
  await vi.waitFor(() => {
    expect(FakeNotification.instances).toHaveLength(1);
  });
  FakeNotification.instances[0].click();

  expect(openSpy).toHaveBeenCalledWith('!b:example.org', '$evt');
});

test("resolves a merge's icon from its primary child's own avatar", async () => {
  preferences.systemNotifications = true;
  mergedRooms.replace({ merge1: makeMerge() });
  mocks.loadMediaUrl.mockClear();
  mocks.loadMediaUrl.mockResolvedValueOnce('resolved-icon-url');
  const notifications = center(() => [
    { room_id: '!a:example.org', avatar_url: 'mxc://example.org/avatar' } as RoomSummary,
  ]);

  notifications.present(message());

  await vi.waitFor(() => {
    expect(FakeNotification.instances).toHaveLength(1);
  });
  expect(mocks.loadMediaUrl).toHaveBeenCalledWith(
    expect.anything(),
    'mxc://example.org/avatar',
    expect.any(Number),
    expect.any(Number)
  );
  expect(FakeNotification.instances[0].options.icon).toBe('resolved-icon-url');
});

test('a merge notification only retires once every child has caught up, not the first one', async () => {
  preferences.systemNotifications = true;
  preferences.notificationContent = true;
  preferences.clearNotificationsOnRead = true;
  mergedRooms.replace({ merge1: makeMerge() });
  const notifications = center(() => [
    { room_id: '!a:example.org', unread: 0 } as RoomSummary,
    { room_id: '!b:example.org', unread: 3 } as RoomSummary,
  ]);

  notifications.present(message({ room_id: '!a:example.org', body: 'first', event_id: '$1' }));
  await vi.waitFor(() => {
    expect(FakeNotification.instances).toHaveLength(1);
  });

  notifications.retireRead([
    { room_id: '!a:example.org', unread: 3 } as RoomSummary,
    { room_id: '!b:example.org', unread: 3 } as RoomSummary,
  ]);
  notifications.retireRead([
    { room_id: '!a:example.org', unread: 0 } as RoomSummary,
    { room_id: '!b:example.org', unread: 3 } as RoomSummary,
  ]);

  expect(mocks.retire).toHaveBeenCalledExactlyOnceWith('@me:example.org', '!a:example.org');

  notifications.present(message({ room_id: '!b:example.org', body: 'second', event_id: '$2' }));
  await vi.waitFor(() => {
    expect(FakeNotification.instances).toHaveLength(2);
  });
  const latest = FakeNotification.instances.at(-1);
  expect(latest?.options.body).toContain('first');
  expect(latest?.options.body).toContain('second');
});
