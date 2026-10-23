// @vitest-environment happy-dom

import { afterEach, beforeEach, expect, test, vi } from "vitest";

import type {
  NotificationView,
  RoomListItemView,
} from "#src/generated/protocol";

const mocks = vi.hoisted(() => ({
  retire: vi.fn().mockResolvedValue(undefined),
  retireRead: vi.fn().mockResolvedValue(undefined),
  setReadRoom: vi.fn().mockResolvedValue(undefined),
  ackWebPusher: vi.fn().mockResolvedValue(undefined),
  watchNativePushMessages: vi.fn().mockResolvedValue(() => {}),
  sound: vi.fn().mockResolvedValue(undefined),
  // Media loading (fetch, blob URLs) is not available here, and mocking it keeps
  // the merge icon (`mergeAvatar`) deterministic.
  loadMediaUrl: vi.fn(() => Promise.resolve("mocked-icon-url")),
}));

vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => false }));
vi.mock("#lib/platform/native-notifications.js", () => ({
  watchNativePushMessages: mocks.watchNativePushMessages,
}));
vi.mock("./retire", () => ({
  retireRoomAlerts: mocks.retire,
  retireReadAlerts: mocks.retireRead,
}));
vi.mock("./sound", () => ({ playNotificationSound: mocks.sound }));
vi.mock("#lib/ui/media-url.js", () => ({ loadMediaUrl: mocks.loadMediaUrl }));

import type { CoreClient } from "#lib/core/client.svelte.js";

import { mergedRooms, type Merge } from "#lib/rooms/merged-rooms.svelte.js";
import { withCounts } from "#lib/rooms/summary-fixtures.js";
import { preferences } from "#lib/settings/preferences.svelte.js";

import { NotificationCenter } from "./notifications.svelte";
import { roomTag } from "./tag";

class FakeNotification {
  static permission: NotificationPermission = "granted";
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
    for (const callback of this.#listeners.get("close") ?? []) callback();
  }

  click(): void {
    for (const callback of this.#listeners.get("click") ?? []) callback();
  }
}

const MERGE_ID = "merge1";
const PRIMARY = "!a:example.org";
const SIBLING = "!b:example.org";

beforeEach(() => {
  mocks.retire.mockClear();
  mocks.retireRead.mockClear();
  mocks.setReadRoom.mockClear();
  mocks.ackWebPusher.mockClear();
  mocks.watchNativePushMessages.mockClear();
  mocks.sound.mockClear();
  mocks.loadMediaUrl.mockClear();
  preferences.systemNotifications = true;
  preferences.notificationContent = true;
  preferences.notificationSounds = true;
  preferences.notifyOnce = true;
  preferences.clearNotificationsOnRead = true;
  mergedRooms.replace({});
  FakeNotification.instances = [];
  vi.stubGlobal("Notification", FakeNotification);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function merge(overrides: Partial<Merge> = {}): Merge {
  return {
    name: "Jane Doe",
    primary: PRIMARY,
    children: [
      { roomId: PRIMARY, icon: null },
      { roomId: SIBLING, icon: null },
    ],
    autoFollow: true,
    lastManualTarget: PRIMARY,
    notifications: "all",
    ...overrides,
  };
}

function room(
  roomId: string,
  unread: number,
  overrides: Partial<RoomListItemView> = {},
): RoomListItemView {
  return withCounts({
    room_id: roomId,
    state: "joined",
    unread,
    notifying: unread,
    highlight: 0,
    marked_unread: false,
    ...overrides,
  } as RoomListItemView);
}

function message(overrides: Partial<NotificationView> = {}): NotificationView {
  return {
    user_id: "@me:example.org",
    room_id: PRIMARY,
    event_id: "$1",
    room_name: "Telegram",
    room_avatar_url: null,
    is_direct: true,
    encrypted: false,
    sender: "@alice:example.org",
    sender_name: "Alice",
    sender_avatar_url: null,
    body: "hi",
    mention: false,
    noisy: true,
    ...overrides,
  };
}

function center(): NotificationCenter {
  const notifications = new NotificationCenter();
  notifications.start(
    {
      session: { account_id: "a1", user_id: "@me:example.org" },
      rpc: {
        push: { ackWebPusher: mocks.ackWebPusher },
        session: { setReadRoom: mocks.setReadRoom },
      },
      subscribeEvents: () => () => {},
    } as unknown as CoreClient,
    () => {},
  );
  return notifications;
}

test("a child's message is posted as its merge, under the merge name, tag and icon", async () => {
  mergedRooms.replace({ [MERGE_ID]: merge() });
  const notifications = center();
  notifications.retireRead([
    room(PRIMARY, 0, { avatar_url: "mxc://example.org/avatar" }),
    room(SIBLING, 0),
  ]);

  notifications.present(message({ room_id: SIBLING }));

  await vi.waitFor(() => {
    expect(FakeNotification.instances).toHaveLength(1);
  });
  const posted = FakeNotification.instances[0];
  expect(posted.title).toBe("Jane Doe");
  expect(posted.options.tag).toBe(roomTag("@me:example.org", MERGE_ID));
  expect(posted.options.icon).toBe("mocked-icon-url");
});

test("a merge with no listed primary child keeps the fallback icon", async () => {
  mergedRooms.replace({ [MERGE_ID]: merge() });
  const notifications = center();

  notifications.present(message({ room_id: SIBLING }));

  await vi.waitFor(() => {
    expect(FakeNotification.instances).toHaveLength(1);
  });
  expect(FakeNotification.instances[0].options.icon).toBe("/favicon.png");
});

test("messages from two children of one merge share a single conversation", async () => {
  mergedRooms.replace({ [MERGE_ID]: merge() });
  const notifications = center();

  notifications.present(message({ room_id: PRIMARY, body: "from telegram" }));
  await vi.waitFor(() => {
    expect(FakeNotification.instances).toHaveLength(1);
  });

  notifications.present(
    message({ room_id: SIBLING, event_id: "$2", body: "from discord" }),
  );
  await vi.waitFor(() => {
    expect(FakeNotification.instances).toHaveLength(2);
  });

  const [first, second] = FakeNotification.instances;
  expect(second.title).toBe("Jane Doe");
  expect(second.options.tag).toBe(first.options.tag);
  expect(second.options.body).toContain("from telegram");
  expect(second.options.body).toContain("from discord");
});

test("a muted merge posts nothing for its children and a mentions-only merge only mentions", async () => {
  mergedRooms.replace({ [MERGE_ID]: merge({ notifications: "mute" }) });
  const muted = center();
  muted.present(message({ room_id: PRIMARY }));
  muted.present(message({ room_id: SIBLING, event_id: "$2" }));

  mergedRooms.replace({ [MERGE_ID]: merge({ notifications: "mentions" }) });
  const mentions = center();
  mentions.present(message({ room_id: PRIMARY }));
  mentions.present(message({ room_id: SIBLING, event_id: "$2" }));

  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(FakeNotification.instances).toHaveLength(0);

  mentions.present(
    message({ room_id: SIBLING, event_id: "$3", mention: true }),
  );
  await vi.waitFor(() => {
    expect(FakeNotification.instances).toHaveLength(1);
  });
});

test("reading a merge dismisses its alert, retires the children and suppresses new ones", async () => {
  mergedRooms.replace({ [MERGE_ID]: merge() });
  const notifications = center();

  notifications.present(message({ room_id: SIBLING, event_id: "$s" }));
  await vi.waitFor(() => {
    expect(FakeNotification.instances).toHaveLength(1);
  });
  const closed = vi.fn();
  FakeNotification.instances[0].addEventListener("close", closed);

  notifications.readMerge(MERGE_ID, [PRIMARY, SIBLING]);

  expect(mocks.setReadRoom).toHaveBeenCalledWith({ room_id: null });
  expect(mocks.retire).toHaveBeenCalledWith("@me:example.org", [
    PRIMARY,
    SIBLING,
  ]);
  expect(closed).toHaveBeenCalledOnce();

  // Still inside the merge: neither child raises another alert.
  notifications.retireRead([room(PRIMARY, 0), room(SIBLING, 0)]);
  notifications.present(message({ room_id: PRIMARY, event_id: "$p" }));
  notifications.present(message({ room_id: SIBLING, event_id: "$s2" }));
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(FakeNotification.instances).toHaveLength(1);
});

test("reading a child dismisses the merge alert only once no sibling stays unread", async () => {
  mergedRooms.replace({ [MERGE_ID]: merge() });
  const notifications = center();

  notifications.present(message({ room_id: PRIMARY, event_id: "$1" }));
  await vi.waitFor(() => {
    expect(FakeNotification.instances).toHaveLength(1);
  });
  const closed = vi.fn();
  FakeNotification.instances[0].addEventListener("close", closed);

  // The sibling keeps unread messages, so the merge's shared alert stands.
  notifications.retireRead([room(PRIMARY, 0), room(SIBLING, 2)]);
  expect(closed).not.toHaveBeenCalled();

  notifications.retireRead([room(PRIMARY, 0), room(SIBLING, 0)]);
  expect(closed).toHaveBeenCalledOnce();
});

test("opening a merge retires its shared alert with the same batch", async () => {
  mergedRooms.replace({ [MERGE_ID]: merge() });
  const notifications = center();

  notifications.present(message({ room_id: SIBLING, event_id: "$s" }));
  await vi.waitFor(() => {
    expect(FakeNotification.instances).toHaveLength(1);
  });
  const closed = vi.fn();
  FakeNotification.instances[0].addEventListener("close", closed);

  notifications.readMerge(MERGE_ID, [PRIMARY, SIBLING]);

  expect(closed).toHaveBeenCalledOnce();
});

test("a room outside any merge keeps its own name, tag and avatar", async () => {
  mergedRooms.replace({ [MERGE_ID]: merge() });
  const notifications = center();

  notifications.present(
    message({ room_id: "!unrelated:example.org", room_name: "Some Room" }),
  );

  await vi.waitFor(() => {
    expect(FakeNotification.instances).toHaveLength(1);
  });
  const posted = FakeNotification.instances[0];
  expect(posted.title).toBe("Some Room");
  expect(posted.options.tag).toBe(
    roomTag("@me:example.org", "!unrelated:example.org"),
  );
  expect(posted.options.tag).not.toBe(roomTag("@me:example.org", MERGE_ID));
  expect(mocks.retire).not.toHaveBeenCalled();
});

test("a child read on its own keeps its sibling's alert standing", async () => {
  mergedRooms.replace({ [MERGE_ID]: merge() });
  const open = vi.fn();
  const notifications = new NotificationCenter();
  notifications.start(
    {
      session: { account_id: "a1", user_id: "@me:example.org" },
      rpc: {
        push: { ackWebPusher: mocks.ackWebPusher },
        session: { setReadRoom: mocks.setReadRoom },
      },
      subscribeEvents: () => () => {},
    } as unknown as CoreClient,
    open,
  );

  notifications.present(message({ room_id: SIBLING, event_id: "$s" }));
  await vi.waitFor(() => {
    expect(FakeNotification.instances).toHaveLength(1);
  });

  const closed = vi.fn();
  FakeNotification.instances[0].addEventListener("close", closed);

  // Reading the other child leaves the merge's alert standing while a sibling
  // still holds unread messages, and clicks still reach the real child room.
  notifications.readRoom(PRIMARY);
  expect(mocks.retire).toHaveBeenCalledWith("@me:example.org", [PRIMARY]);
  expect(closed).not.toHaveBeenCalled();

  FakeNotification.instances[0].click();
  expect(open).toHaveBeenCalledWith(SIBLING, "$s");
});
