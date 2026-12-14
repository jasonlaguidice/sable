// @vitest-environment happy-dom

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import userEvent from '@testing-library/user-event';
import { mount, tick, unmount } from 'svelte';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import type {
  MemberView,
  NotificationModeView,
  RoomListItemView,
  TimelineItemView,
  UrlPreviewView,
} from '#src/generated/protocol';
import type { MergeUnreadSource } from '#lib/rooms/merge-unread.js';
import type { UnreadCount } from '#lib/rooms/unread.js';

const pageState = vi.hoisted(() => ({
  url: { pathname: '/direct', searchParams: new URLSearchParams() },
  params: {} as Record<string, string>,
  state: {},
}));

const roomsFixture = vi.hoisted(() => ({
  rooms: [] as RoomListItemView[],
  modes: {} as Record<string, NotificationModeView>,
  notificationsFor: (_room: RoomListItemView): UnreadCount => ({ unread: 0, highlight: 0 }),
  unreadForMerge: (_merge: MergeUnreadSource): UnreadCount => ({ unread: 0, highlight: 0 }),
  badgeUnreadForMerge: (_merge: MergeUnreadSource): UnreadCount => ({ unread: 0, highlight: 0 }),
  byId(roomId: string | null | undefined): RoomListItemView | undefined {
    return this.rooms.find((candidate) => candidate.room_id === roomId);
  },
  typing: {} as Record<string, string[]>,
  typingUserIds(roomId: string): readonly string[] {
    return this.typing[roomId] ?? [];
  },
}));

// `GalleryItemView` carries no `id`, so each tile is spelled out in full.
function galleryTile(name: string) {
  return {
    kind: 'image' as const,
    filename: `${name}.png`,
    caption: `${name}.png`,
    source: `https://example.org/${name}.png`,
    mime: 'image/png',
    width: 800,
    height: 600,
    size: null,
    blurhash: null,
    thumbnail: null,
    spoiler: null,
  };
}

const coreStub = (() => {
  const stub = createCoreStub();
  const legacy = {
    // Resolves so the coalesced `onRead` call in the fan-out tests below
    // doesn't hang.
    markRead: vi.fn((..._args: unknown[]) => Promise.resolve()),
    fetchMedia: vi.fn((): Promise<Uint8Array> => new Promise(() => {})),
    userProfile: vi.fn(() => Promise.reject(new Error('no profile'))),
    userRelations: vi.fn(() => Promise.resolve({ mutual_rooms: [], ignored: false })),
    // MergedRoomPage calls pinnedEvents.loadMany on mount, needed so a
    // real PinnedEvents(core.commands) doesn't throw.
    pinnedEvents: vi.fn((..._args: unknown[]) => Promise.resolve<string[]>([])),
    setPinned: vi.fn(() => Promise.resolve<string[]>([])),
    // RoomComposer + Conversation's command surface, present so mounting
    // a real composer doesn't throw on its own mount-time effects (member
    // loading, permissions).
    roomPermissions: vi.fn((..._args: unknown[]) =>
      Promise.resolve({
        can_post: true,
        can_invite: true,
        can_redact_others: false,
        can_pin: true,
        can_change_settings: false,
      })
    ),
    roomMembers: vi.fn((_roomId: string, ..._rest: unknown[]): Promise<MemberView[]> =>
      Promise.resolve([])
    ),
    urlPreview: vi.fn((_url: string): Promise<UrlPreviewView | null> => Promise.resolve(null)),
    sendMessage: vi.fn(() => Promise.resolve()),
    editMessage: vi.fn((..._args: unknown[]) => Promise.resolve()),
    sendAttachment: vi.fn(() => Promise.resolve()),
    sendGallery: vi.fn(() => Promise.resolve()),
    sendSticker: vi.fn(() => Promise.resolve()),
    sendGif: vi.fn(() => Promise.resolve()),
    createPoll: vi.fn(() => Promise.resolve()),
    sendLocation: vi.fn(() => Promise.resolve()),
    scheduleMessage: vi.fn(() => Promise.resolve()),
    // MergedRoomPage's <ScheduledMessages roomIds={...}> fetches
    // account-wide. An empty resolve is enough to mount without throwing;
    // aggregation is covered by ScheduledMessages.svelte.test.ts directly.
    scheduledMessages: vi.fn(() => Promise.resolve([])),
    setTyping: vi.fn(() => Promise.resolve()),
    retrySend: vi.fn((..._args: unknown[]) => Promise.resolve(null)),
    cancelSend: vi.fn((..._args: unknown[]) => Promise.resolve(null)),
    toggleReaction: vi.fn((..._args: unknown[]) => Promise.resolve(null)),
    votePoll: vi.fn((..._args: unknown[]) => Promise.resolve(null)),
    endPoll: vi.fn((..._args: unknown[]) => Promise.resolve(null)),
    redact: vi.fn((..._args: unknown[]) => Promise.resolve(null)),
    roomViaServers: vi.fn((..._args: unknown[]) => Promise.resolve<string[]>([])),
    markUnread: vi.fn((..._args: unknown[]) => Promise.resolve()),
    fetchEventDetails: vi.fn((..._args: unknown[]) => Promise.resolve()),
    // MediaImage's media-progress effect subscribes to core events.
    subscribeEvents: () => () => {},
    session: null,
  };
  return Object.assign(stub, legacy, { commands: legacy });
})();

// The page talks to the typed RPC. These forwarders call the flat legacy mocks
// above with their old positional arguments, so the assertions below keep
// proving that each action reached the right ROOM (the point of this file).
{
  type Params = Record<string, unknown>;
  const text = (value: unknown): string => value as string;
  const orNull = <T>(value: T | null | undefined): T | null => value ?? null;
  const rpc = coreStub.rpc as unknown as Record<string, Record<string, unknown>>;
  Object.assign(rpc.messages, {
    react: vi.fn((p: Params) =>
      coreStub.toggleReaction(
        text(p.room_id),
        text(p.event_id),
        text(p.key),
        orNull(p.source_pack),
        orNull(p.thread_root)
      )
    ),
    retrySend: vi.fn((p: Params) =>
      coreStub.retrySend(text(p.room_id), text(p.transaction_id), orNull(p.thread_root))
    ),
    cancelSend: vi.fn((p: Params) =>
      coreStub.cancelSend(text(p.room_id), text(p.transaction_id), orNull(p.thread_root))
    ),
    redact: vi.fn((p: Params) =>
      coreStub.redact(text(p.room_id), text(p.event_id), orNull(p.reason))
    ),
    edit: vi.fn((p: Params) =>
      coreStub.editMessage(text(p.room_id), text(p.event_id), text(p.body), p)
    ),
    urlPreview: vi.fn((p: Params) => coreStub.urlPreview(text(p.url))),
    // Staging an attachment first asks for the homeserver's upload limit.
    mediaConfig: vi.fn(() => Promise.resolve({ upload_size: 100_000_000 })),
  });
  Object.assign(rpc.timeline, {
    // `timeline.mark_read` params carry no per-call private-receipt flag: the
    // transport resolves the receipt type from the core-wide flag, so the mock
    // unwraps the routing pair only.
    markRead: vi.fn((p: Params) => coreStub.markRead(text(p.room_id), orNull(p.event_id))),
    markUnread: vi.fn((p: Params) => coreStub.markUnread(text(p.room_id), orNull(p.read_marker))),
    pinnedEvents: vi.fn((p: Params) => coreStub.pinnedEvents(text(p.room_id))),
    fetchEventDetails: vi.fn((p: Params) =>
      coreStub.fetchEventDetails(text(p.room_id), text(p.event_id), orNull(p.thread_root))
    ),
  });
  Object.assign(rpc.members, {
    list: vi.fn((p: Params) => coreStub.roomMembers(text(p.room_id), p.memberships)),
    permissions: vi.fn((p: Params) => coreStub.roomPermissions(text(p.room_id))),
  });
  Object.assign(rpc.rooms, {
    viaServers: vi.fn((p: Params) => coreStub.roomViaServers(text(p.room_id))),
  });
}

const activeMergedTimelineMock = vi.hoisted(() => vi.fn());
const gotoSpy = vi.hoisted(() => vi.fn(() => Promise.resolve()));
const setPageStateSpy = vi.hoisted(() =>
  vi.fn((_state: App.PageState, _replace?: boolean) => Promise.resolve())
);

vi.mock('$app/state', () => ({ page: pageState }));
vi.mock('$app/navigation', () => ({ goto: gotoSpy }));
// `setPageState` only forwards to `goto` above, so the page's own page-state
// write is watched on this spy instead.
vi.mock('#lib/platform/page-state.js', () => ({ setPageState: setPageStateSpy }));
// The viewer's back-button guard pushes history entries and closes on the
// resulting pops, which jsdom never settles; it is covered by its own tests.
vi.mock('#lib/platform/overlay-back.svelte.js', () => ({
  holdOverlayBack: () => {},
  afterOverlayPops: () => Promise.resolve(),
}));
vi.mock('$app/paths', () => ({
  resolve: (path: string, params?: Record<string, string>) => {
    const stripped = path.startsWith('/(app)') ? path.slice('/(app)'.length) : path;
    return params
      ? stripped.replace(/\[(\w+)\]/g, (whole, key: string) => params[key] ?? whole)
      : stripped;
  },
  asset: (path: string) => path,
}));
// Deliberately not mocking #lib/i18n.js: TimelineItem reads more off the
// live i18n store (resolvedLanguage, pronoun formatting, ...) than a
// `t`-only stub provides, matching TimelineList.svelte.test.ts's choice.
vi.mock('#lib/core/context.js', () => ({ useCoreClient: () => coreStub }));
// Only useRoomList itself is faked; findRoomByPathId/roomPathParam(FromId)
// stay real, since roomSectionPath (exercised by the matrix.to link test)
// imports them directly off this module rather than through useRoomList().
vi.mock('#lib/rooms/room-list.svelte.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('#lib/rooms/room-list.svelte.js')>();
  const { roomNotifications, roomUnread } = await import('#lib/rooms/unread.js');
  const { mergeUnread } = await import('#lib/rooms/merge-unread.js');
  const { withCounts } = await import('#lib/rooms/summary-fixtures.js');
  // The per-room notification mode now arrives on the room itself, so each
  // fixture room is rebuilt with the mode the test asked for.
  const withMode = (room: RoomListItemView): RoomListItemView =>
    withCounts({
      ...room,
      notification: { room: roomsFixture.modes[room.room_id] ?? null, default: 'all' },
    });
  roomsFixture.notificationsFor = (room) => roomNotifications(withMode(room));
  roomsFixture.unreadForMerge = (merge) =>
    mergeUnread(
      merge,
      (roomId) => roomsFixture.rooms.find((candidate) => candidate.room_id === roomId),
      (room) => roomUnread(withMode(room))
    );
  roomsFixture.badgeUnreadForMerge = (merge) =>
    mergeUnread(
      merge,
      (roomId) => roomsFixture.rooms.find((candidate) => candidate.room_id === roomId),
      (room) => roomUnread(withMode(room))
    );
  return { ...actual, useRoomList: () => roomsFixture };
});
vi.mock('#lib/rooms/presence.svelte.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('#lib/rooms/presence.svelte.js')>()),
  usePresenceStore: () => ({ get: () => null, peek: () => null }),
}));
vi.mock('#lib/rooms/merged-timeline.svelte.js', () => ({
  activeMergedTimeline: activeMergedTimelineMock,
}));
vi.mock('#lib/personas/personas.svelte.js', () => ({
  usePersonaStore: () => ({
    personas: [],
    load: () => Promise.resolve(),
    selectionFor: () => null,
    associationFor: () => undefined,
  }),
}));
// `Bookmarks` (`bookmarks.svelte.js`) is normally provided by the real
// `(app)/+layout.svelte`, not mounted here, so stub the module instead of
// a real provider. Bookmark status is unaffected by the merge/single-room
// distinction (see MergedRoomPage's own comment).
vi.mock('#lib/rooms/bookmarks.svelte.js', () => ({
  useBookmarks: () => ({
    has: () => false,
    load: () => Promise.resolve(),
  }),
}));

import { createCoreStub } from '#lib/core/__mocks__/context.js';
import { mergedRooms } from '#lib/rooms/merged-rooms.svelte.js';
import { withCounts } from '#lib/rooms/summary-fixtures.js';
import { preferences } from '#lib/settings/preferences.svelte.js';

import { roomSectionPath } from '#lib/rooms/permalink.js';
import { TimelineWindow } from '#lib/timeline/timeline-window.js';
import { withRowFields } from '#lib/features/room/timeline/row-fixtures.js';
import { textDoc } from '#lib/features/composer/editor/serialize.js';
import { writeDraft } from '#lib/composer/composer-drafts.svelte.js';

import MergedRoomPageHarness from './MergedRoomPageHarness.test.svelte';

function room(overrides: Partial<RoomListItemView>): RoomListItemView {
  return withCounts({
    room_id: '!r:example.org',
    canonical_alias: null,
    name: null,
    topic: null,
    topic_html: null,
    avatar_url: null,
    is_direct: true,
    direct_targets: [],
    group_members: [],
    join_rule: 'invite',
    tags: [],
    state: 'joined',
    encrypted: null,
    room_kind: 'text',
    is_tombstoned: false,
    call_participants: [],
    screen_sharers: [],
    supports_knock: true,
    supports_restricted: true,
    supports_knock_restricted: true,
    space_children: [],
    can_manage_children: false,
    unread: 0,
    highlight: 0,
    marked_unread: false,
    bridge: null,
    media_previews: null,
    latest_event: null,
    ...overrides,
    notifying: overrides.notifying ?? overrides.unread ?? 0,
  });
}

function messageItem(id: string): TimelineItemView {
  return withRowFields({
    id,
    event_id: `$${id}`,
    transaction_id: null,
    send_state: null,
    sender: '@alice:example.org',
    sender_name: 'Alice',
    sender_avatar: null,
    timestamp: 0,
    content: {
      kind: 'message',
      body: id,
      html: id,
      msgtype: 'text',
      edited: false,
      jumbo: null,
    },
    in_reply_to: null,
    thread_root: null,
    thread_summary: null,
    reactions: [],
    is_own: false,
    read_by: [],
    read_timestamps: {},
    per_message_profile: null,
    bundled_link_previews: [],
    mention: 'none',
    forwarded: null,
    forum_title: null,
    link_previews_removed: null,
    shield: null,
    shared_by: null,
    redacted_on_ban: null,
  });
}

interface FakeTimeline {
  items: TimelineItemView[];
  itemRoomIds: WeakMap<TimelineItemView, string>;
  loading: boolean;
  hasSnapshot: boolean;
  backwardPagination: 'idle' | 'loading' | 'end';
  forwardPagination: 'idle' | 'loading' | 'end';
  error: string | null;
  mode: { kind: 'live' };
  paginateBackward: ReturnType<typeof vi.fn>;
  paginateForward: ReturnType<typeof vi.fn>;
}

function fakeTimeline(overrides: Partial<FakeTimeline> = {}): FakeTimeline {
  return {
    items: [],
    itemRoomIds: new WeakMap(),
    loading: false,
    hasSnapshot: true,
    backwardPagination: 'end',
    forwardPagination: 'end',
    error: null,
    mode: { kind: 'live' },
    paginateBackward: vi.fn(() => Promise.resolve(true)),
    paginateForward: vi.fn(() => Promise.resolve(true)),
    ...overrides,
  };
}

function fakeActive(timeline: FakeTimeline) {
  return {
    timeline,
    start: vi.fn((_owner: symbol, _childRoomIds: readonly string[], _hiddenEvents?: boolean) =>
      Promise.resolve()
    ),
    stop: vi.fn((_owner: symbol) => Promise.resolve()),
  };
}

let animationFrames: FrameRequestCallback[] = [];

beforeEach(() => {
  roomsFixture.rooms = [];
  roomsFixture.modes = {};
  roomsFixture.typing = {};
  coreStub.fetchEventDetails.mockClear();
  mergedRooms.replace({});
  activeMergedTimelineMock.mockReset();
  pageState.url = { pathname: '/direct', searchParams: new URLSearchParams() };
  pageState.params = {};
  pageState.state = {};
  coreStub.markRead.mockClear();
  coreStub.pinnedEvents.mockClear();
  coreStub.roomMembers.mockReset();
  coreStub.roomMembers.mockImplementation(() => Promise.resolve([]));
  coreStub.urlPreview.mockClear();
  coreStub.roomViaServers.mockClear();
  coreStub.markUnread.mockClear();
  coreStub.sendAttachment.mockClear();
  coreStub.sendGallery.mockClear();
  gotoSpy.mockClear();

  // happy-dom ships no Web Animations API, and the skeleton fades out through it.
  Element.prototype.animate = () =>
    ({
      cancel: () => {},
      effect: null,
      onfinish: null,
      playState: 'finished',
    }) as unknown as Animation;
  animationFrames = [];
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement
  ) {
    const viewport = document.querySelector<HTMLElement>('.viewport');
    const content = document.querySelector<HTMLElement>('.window-rows');
    const rows = Array.from(content?.children ?? []) as HTMLElement[];
    const heights = rows.map((row) => row.offsetHeight || 72);
    const total = heights.reduce((sum, height) => sum + height, 0);
    if (this === content) return new DOMRect(0, 0, 300, total);
    const index = rows.indexOf(this);
    if (index >= 0) {
      const top =
        Number.parseFloat((content?.parentElement as HTMLElement | null)?.style.height ?? '0') -
        Number.parseFloat(content?.style.bottom ?? '0') -
        total +
        heights.slice(0, index).reduce((sum, value) => sum + value, 0) -
        (viewport?.scrollTop ?? 0);
      return new DOMRect(0, top, 300, heights[index]);
    }
    return new DOMRect(0, 0, 300, viewport?.clientHeight ?? 100);
  });
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    animationFrames.push(callback);
    return animationFrames.length;
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Reflect.deleteProperty(HTMLElement.prototype, 'offsetHeight');
  document.body.replaceChildren();
});

async function runAnimationFrames(): Promise<void> {
  for (let index = 0; index < 10; index += 1) {
    await Promise.resolve();
    for (const callback of animationFrames.splice(0)) callback(0);
    // Svelte's async-mode `tick` races a (faked) setTimeout, so under fake
    // timers it has to be driven by the clock instead.
    if (vi.isFakeTimers()) await vi.advanceTimersByTimeAsync(0);
    else await tick();
  }
}

function buttonsWithText(text: string): HTMLButtonElement[] {
  return Array.from(document.querySelectorAll('button')).filter(
    (button) => button.textContent.trim() === text
  );
}

function menuItem(text: string): HTMLElement | undefined {
  return Array.from(document.querySelectorAll<HTMLElement>('.menu-surface .menu-item')).find(
    (item) => item.textContent.trim() === text
  );
}

async function openHeaderMenu(): Promise<void> {
  document.querySelector<HTMLButtonElement>('.merged-room-header .room-menu-button')?.click();
  await tick();
}

function viewport(): HTMLDivElement {
  const element = document.querySelector('.viewport');
  if (!(element instanceof HTMLDivElement)) throw new Error('timeline viewport not found');
  Object.defineProperties(element, {
    clientHeight: { configurable: true, value: 100 },
    scrollHeight: { configurable: true, value: 100 },
  });
  return element;
}

test("renders the merge's name and the primary child's avatar", async () => {
  const mergeId = mergedRooms.createMerge(
    'Jane Doe',
    ['!a:example.org', '!b:example.org'],
    '!a:example.org'
  );
  // avatar_url is normally an mxc:// URI. A blob: URL here dodges Avatar's
  // MediaImage/mxc path (fetchMedia never resolves in this file), so the
  // assertion below can check the synchronous <img src> passthrough.
  roomsFixture.rooms = [
    room({ room_id: '!a:example.org', avatar_url: 'blob:https://example.org/a-avatar' }),
  ];
  activeMergedTimelineMock.mockReturnValue(fakeActive(fakeTimeline()));

  const instance = mount(MergedRoomPageHarness, { target: document.body, props: { mergeId } });
  await tick();

  expect(document.querySelector('h1')?.textContent).toBe('Jane Doe');
  expect(document.querySelector('.merged-room-avatar img')?.getAttribute('src')).toBe(
    'blob:https://example.org/a-avatar'
  );

  await unmount(instance);
});

test("sets the window title to the merge's own name, mirroring a real room", async () => {
  const mergeId = mergedRooms.createMerge(
    'Jane Doe',
    ['!a:example.org', '!b:example.org'],
    '!a:example.org'
  );
  roomsFixture.rooms = [room({ room_id: '!a:example.org' })];
  activeMergedTimelineMock.mockReturnValue(fakeActive(fakeTimeline()));

  const instance = mount(MergedRoomPageHarness, { target: document.body, props: { mergeId } });
  await tick();

  expect(document.title).toBe('Jane Doe - Sable');
  await unmount(instance);
});

test('prefixes the window title with the account-wide mention count, like a real room does', async () => {
  const mergeId = mergedRooms.createMerge(
    'Jane Doe',
    ['!a:example.org', '!b:example.org'],
    '!a:example.org'
  );
  roomsFixture.rooms = [room({ room_id: '!a:example.org', highlight: 3 })];
  activeMergedTimelineMock.mockReturnValue(fakeActive(fakeTimeline()));

  const instance = mount(MergedRoomPageHarness, { target: document.body, props: { mergeId } });
  await tick();

  expect(document.title).toBe('(3) Jane Doe - Sable');
  await unmount(instance);
});

test('falls back to the raw id for a merge not (yet) known locally', async () => {
  activeMergedTimelineMock.mockReturnValue(fakeActive(fakeTimeline()));

  const instance = mount(MergedRoomPageHarness, {
    target: document.body,
    props: { mergeId: 'not-a-known-merge' },
  });
  await tick();

  expect(document.querySelector('h1')?.textContent).toBe('not-a-known-merge');
  await unmount(instance);
});

test('starts the merged timeline with every child room id, owner-gated', async () => {
  const mergeId = mergedRooms.createMerge(
    'Jane Doe',
    ['!a:example.org', '!b:example.org'],
    '!a:example.org'
  );
  const active = fakeActive(fakeTimeline());
  activeMergedTimelineMock.mockReturnValue(active);

  const instance = mount(MergedRoomPageHarness, { target: document.body, props: { mergeId } });
  await tick();

  expect(active.start).toHaveBeenCalledTimes(1);
  const [owner, childRoomIds] = active.start.mock.calls[0];
  expect(typeof owner).toBe('symbol');
  expect([...childRoomIds].toSorted()).toEqual(['!a:example.org', '!b:example.org']);

  await unmount(instance);
  expect(active.stop).toHaveBeenCalledWith(owner);
});

test('wires history pagination through to the merged timeline', async () => {
  const mergeId = mergedRooms.createMerge(
    'Jane Doe',
    ['!a:example.org', '!b:example.org'],
    '!a:example.org'
  );
  const timeline = fakeTimeline({ items: [], hasSnapshot: true, backwardPagination: 'idle' });
  activeMergedTimelineMock.mockReturnValue(fakeActive(timeline));

  const instance = mount(MergedRoomPageHarness, { target: document.body, props: { mergeId } });
  viewport();
  await tick();
  await runAnimationFrames();

  expect(timeline.paginateBackward).toHaveBeenCalledWith(25);

  await unmount(instance);
});

test('badges a merged message using the per-child source data it computes', async () => {
  const mergeId = mergedRooms.createMerge(
    'Jane Doe',
    ['!a:example.org', '!b:example.org'],
    '!a:example.org'
  );
  roomsFixture.rooms = [
    room({ room_id: '!a:example.org', name: 'Signal Bridge', encrypted: false }),
    room({ room_id: '!b:example.org', name: 'Native DM', encrypted: true }),
  ];
  const message = messageItem('m1');
  const itemRoomIds = new WeakMap<TimelineItemView, string>([[message, '!b:example.org']]);
  const timeline = fakeTimeline({ items: [message], itemRoomIds, backwardPagination: 'end' });
  activeMergedTimelineMock.mockReturnValue(fakeActive(timeline));

  const instance = mount(MergedRoomPageHarness, { target: document.body, props: { mergeId } });
  viewport();
  await tick();
  await runAnimationFrames();

  const badge = document.querySelector('.message-source');
  expect(badge?.getAttribute('title')).toBe('Native DM');
  expect(document.querySelector('.message-encrypted')).not.toBeNull();

  await unmount(instance);
});

test('reading the merged view fans a read receipt out per child room', async () => {
  vi.useFakeTimers();
  const mergeId = mergedRooms.createMerge(
    'Jane Doe',
    ['!a:example.org', '!b:example.org'],
    '!a:example.org'
  );
  roomsFixture.rooms = [
    room({ room_id: '!a:example.org', name: 'Telegram' }),
    room({ room_id: '!b:example.org', name: 'Discord' }),
  ];
  const m1 = messageItem('m1');
  const m2 = messageItem('m2');
  const itemRoomIds = new WeakMap<TimelineItemView, string>([
    [m1, '!a:example.org'],
    [m2, '!b:example.org'],
  ]);
  const timeline = fakeTimeline({ items: [m1, m2], itemRoomIds, backwardPagination: 'end' });
  activeMergedTimelineMock.mockReturnValue(fakeActive(timeline));

  const instance = mount(MergedRoomPageHarness, { target: document.body, props: { mergeId } });
  viewport();
  await vi.advanceTimersByTimeAsync(0);
  await runAnimationFrames();
  await vi.advanceTimersByTimeAsync(1_000);

  expect(coreStub.markRead).toHaveBeenCalledWith('!a:example.org', '$m1');
  expect(coreStub.markRead).toHaveBeenCalledWith('!b:example.org', '$m2');

  await unmount(instance);
  vi.useRealTimers();
});

// --- Send-target picker, auto-follow, reply-lock, the seven per-item
// actions. The trigger logic itself (on-open computation, inbound-arrival
// detection, ties/edge cases) is covered in isolation by
// merge-auto-follow.test.ts and merge-target.svelte.test.ts; these tests
// verify MergedRoomPage's wiring instead: the real picker renders and
// calls back, a real reply routes through the same pickTarget path as a
// picker tap, and the eight callback props reach core.commands with the
// right room id in a mixed merged view. A live "new inbound message"
// trigger isn't simulated here, since it needs a reactive fake timeline
// this file's plain FakeTimeline isn't; merge-target.svelte.test.ts
// covers it directly.

function latest(timestamp: number, id = 'x'): RoomListItemView['latest_event'] {
  return {
    sender: null,
    own: false,
    sender_label: null,
    kind: 'text',
    body: '',
    emotes: [],
    timestamp,
    sending: false,
    event_id: `$${id}`,
  };
}

test('on open, auto-follow picks the child with the single most recent activity', async () => {
  const mergeId = mergedRooms.createMerge(
    'Jane Doe',
    ['!a:example.org', '!b:example.org'],
    '!a:example.org'
  );
  roomsFixture.rooms = [
    room({ room_id: '!a:example.org', name: 'Telegram', latest_event: latest(100) }),
    room({ room_id: '!b:example.org', name: 'Discord', latest_event: latest(500) }),
  ];
  activeMergedTimelineMock.mockReturnValue(fakeActive(fakeTimeline()));

  const instance = mount(MergedRoomPageHarness, { target: document.body, props: { mergeId } });
  await tick();
  await runAnimationFrames();

  expect(document.querySelector('.merge-target-button')?.getAttribute('aria-label')).toContain(
    'Discord'
  );

  await unmount(instance);
});

test('on open with no child activity yet, falls back to the primary child', async () => {
  const mergeId = mergedRooms.createMerge(
    'Jane Doe',
    ['!a:example.org', '!b:example.org'],
    '!a:example.org'
  );
  roomsFixture.rooms = [
    room({ room_id: '!a:example.org', name: 'Telegram' }),
    room({ room_id: '!b:example.org', name: 'Discord' }),
  ];
  activeMergedTimelineMock.mockReturnValue(fakeActive(fakeTimeline()));

  const instance = mount(MergedRoomPageHarness, { target: document.body, props: { mergeId } });
  await tick();
  await runAnimationFrames();

  expect(document.querySelector('.merge-target-button')?.getAttribute('aria-label')).toContain(
    'Telegram'
  );

  await unmount(instance);
});

test('auto-follow off freezes the picker on lastManualTarget regardless of activity', async () => {
  const mergeId = mergedRooms.createMerge(
    'Jane Doe',
    ['!a:example.org', '!b:example.org'],
    '!a:example.org'
  );
  mergedRooms.setAutoFollow(mergeId, false);
  roomsFixture.rooms = [
    room({ room_id: '!a:example.org', name: 'Telegram' }),
    room({ room_id: '!b:example.org', name: 'Discord', latest_event: latest(999) }),
  ];
  activeMergedTimelineMock.mockReturnValue(fakeActive(fakeTimeline()));

  const instance = mount(MergedRoomPageHarness, { target: document.body, props: { mergeId } });
  await tick();
  await runAnimationFrames();

  expect(document.querySelector('.merge-target-button')?.getAttribute('aria-label')).toContain(
    'Telegram'
  );

  await unmount(instance);
});

test('tapping a picker option updates the active target and persists it as lastManualTarget', async () => {
  const mergeId = mergedRooms.createMerge(
    'Jane Doe',
    ['!a:example.org', '!b:example.org'],
    '!a:example.org'
  );
  roomsFixture.rooms = [
    room({ room_id: '!a:example.org', name: 'Telegram' }),
    room({ room_id: '!b:example.org', name: 'Discord' }),
  ];
  activeMergedTimelineMock.mockReturnValue(fakeActive(fakeTimeline()));

  const instance = mount(MergedRoomPageHarness, { target: document.body, props: { mergeId } });
  await tick();
  await runAnimationFrames();

  document.querySelector<HTMLButtonElement>('.merge-target-button')?.click();
  await tick();
  const options = Array.from(document.querySelectorAll<HTMLButtonElement>('.merge-target-option'));
  const discord = options.find((option) => option.textContent.includes('Discord'));
  discord?.click();
  await tick();

  expect(mergedRooms.merges[mergeId]?.lastManualTarget).toBe('!b:example.org');
  // autoFollow is untouched by a manual pick.
  expect(mergedRooms.merges[mergeId]?.autoFollow).toBe(true);
  expect(document.querySelector('.merge-target-button')?.getAttribute('aria-label')).toContain(
    'Discord'
  );

  await unmount(instance);
});

test('a manual pick sticks across an unrelated merge-document edit', async () => {
  const mergeId = mergedRooms.createMerge(
    'Jane Doe',
    ['!a:example.org', '!b:example.org'],
    '!a:example.org'
  );
  roomsFixture.rooms = [
    room({ room_id: '!a:example.org', name: 'Telegram' }),
    room({ room_id: '!b:example.org', name: 'Discord' }),
  ];
  activeMergedTimelineMock.mockReturnValue(fakeActive(fakeTimeline()));

  const instance = mount(MergedRoomPageHarness, { target: document.body, props: { mergeId } });
  await tick();
  await runAnimationFrames();

  document.querySelector<HTMLButtonElement>('.merge-target-button')?.click();
  await tick();
  Array.from(document.querySelectorAll<HTMLButtonElement>('.merge-target-option'))
    .find((option) => option.textContent.includes('Discord'))
    ?.click();
  await tick();
  expect(document.querySelector('.merge-target-button')?.getAttribute('aria-label')).toContain(
    'Discord'
  );

  // Renaming the merge replaces `mergedRooms.merges` wholesale, an
  // unrelated edit that must not re-run the open-time computation.
  mergedRooms.rename(mergeId, 'Jane D.');
  await tick();

  expect(document.querySelector('.merge-target-button')?.getAttribute('aria-label')).toContain(
    'Discord'
  );

  await unmount(instance);
});

test('replying to a message locks the target to its own room, and it persists', async () => {
  const mergeId = mergedRooms.createMerge(
    'Jane Doe',
    ['!a:example.org', '!b:example.org'],
    '!a:example.org'
  );
  roomsFixture.rooms = [
    room({ room_id: '!a:example.org', name: 'Telegram' }),
    room({ room_id: '!b:example.org', name: 'Discord' }),
  ];
  const message = messageItem('m1');
  const itemRoomIds = new WeakMap<TimelineItemView, string>([[message, '!b:example.org']]);
  const timeline = fakeTimeline({ items: [message], itemRoomIds, backwardPagination: 'end' });
  activeMergedTimelineMock.mockReturnValue(fakeActive(timeline));

  const instance = mount(MergedRoomPageHarness, { target: document.body, props: { mergeId } });
  viewport();
  await tick();
  await runAnimationFrames();

  // Starts on Telegram (the primary; neither child has any latest_event).
  expect(document.querySelector('.merge-target-button')?.getAttribute('aria-label')).toContain(
    'Telegram'
  );

  const row = document.querySelector('.message');
  if (!row) throw new Error('message row not rendered');
  row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
  await tick();
  const replyRow = Array.from(document.querySelectorAll('.menu-item')).find((node) =>
    node.textContent.includes('Reply')
  );
  if (!(replyRow instanceof HTMLElement)) throw new Error('"Reply" menu row not found');
  replyRow.click();
  await tick();

  expect(mergedRooms.merges[mergeId]?.lastManualTarget).toBe('!b:example.org');
  expect(document.querySelector('.merge-target-button')?.getAttribute('aria-label')).toContain(
    'Discord'
  );

  // A real manual pick persists past an unrelated change, exactly like a
  // direct picker tap would (unlike a one-send-only reply-lock).
  mergedRooms.rename(mergeId, 'Renamed');
  await tick();
  expect(document.querySelector('.merge-target-button')?.getAttribute('aria-label')).toContain(
    'Discord'
  );

  await unmount(instance);
});

test('reacting to a message routes to its own room, not the picker target', async () => {
  const mergeId = mergedRooms.createMerge(
    'Jane Doe',
    ['!a:example.org', '!b:example.org'],
    '!a:example.org'
  );
  roomsFixture.rooms = [
    room({ room_id: '!a:example.org', name: 'Telegram' }),
    room({ room_id: '!b:example.org', name: 'Discord' }),
  ];
  const message = {
    ...messageItem('m1'),
    reactions: [{ key: '👍', senders: ['@bob:example.org'] }],
  };
  const itemRoomIds = new WeakMap<TimelineItemView, string>([[message, '!b:example.org']]);
  const timeline = fakeTimeline({ items: [message], itemRoomIds, backwardPagination: 'end' });
  activeMergedTimelineMock.mockReturnValue(fakeActive(timeline));

  const instance = mount(MergedRoomPageHarness, { target: document.body, props: { mergeId } });
  viewport();
  await tick();
  await runAnimationFrames();

  // The picker still shows Telegram (the primary/default); the message is
  // from Discord, so a routing bug would send this to Telegram.
  expect(document.querySelector('.merge-target-button')?.getAttribute('aria-label')).toContain(
    'Telegram'
  );

  document.querySelector<HTMLButtonElement>('.reaction')?.click();
  await tick();

  expect(coreStub.toggleReaction).toHaveBeenCalledWith('!b:example.org', '$m1', '👍', null, null);

  await unmount(instance);
});

test('retrying a failed send routes to its own room, not the picker target', async () => {
  const mergeId = mergedRooms.createMerge(
    'Jane Doe',
    ['!a:example.org', '!b:example.org'],
    '!a:example.org'
  );
  roomsFixture.rooms = [
    room({ room_id: '!a:example.org', name: 'Telegram' }),
    room({ room_id: '!b:example.org', name: 'Discord' }),
  ];
  const pending: TimelineItemView = {
    ...messageItem('m1'),
    event_id: null,
    transaction_id: 'tx-1',
    send_state: { status: 'failed', recoverable: false, error: 'offline', blocked: null },
  };
  const itemRoomIds = new WeakMap<TimelineItemView, string>([[pending, '!b:example.org']]);
  const timeline = fakeTimeline({ items: [pending], itemRoomIds, backwardPagination: 'end' });
  activeMergedTimelineMock.mockReturnValue(fakeActive(timeline));

  const instance = mount(MergedRoomPageHarness, { target: document.body, props: { mergeId } });
  viewport();
  await tick();
  await runAnimationFrames();

  await vi.waitFor(() => {
    document.querySelector<HTMLButtonElement>('.send-failure button')?.click();
    expect(coreStub.retrySend).toHaveBeenCalledWith('!b:example.org', 'tx-1', null);
  });

  await unmount(instance);
});

// --- onOpenMedia, onCopyLink and onMarkUnread. Unlike the eight actions
// above, TimelineItem hands these only an eventId (see its own comment on
// why just the eight take roomId first), so a merged view has to resolve
// each one's own child room itself. onOpenMedia needs no such resolution
// (MediaViewer keys off eventId alone), so its own coverage just confirms
// the prop reaches TimelineList/TimelineItem at all.

function imageItem(id: string): TimelineItemView {
  return {
    ...messageItem(id),
    content: {
      kind: 'image',
      html: null,
      caption: `${id}.png`,
      source: 'https://example.org/photo.png',
      external_url: null,
      filename: `${id}.png`,
      mime: 'image/png',
      width: 800,
      height: 600,
      size: null,
      blurhash: null,
      spoiler: null,
      thumbnail: null,
      animated: null,
    },
  };
}

test('clicking an image opens the media viewer, the reported bug this file exists to cover', async () => {
  const mergeId = mergedRooms.createMerge(
    'Jane Doe',
    ['!a:example.org', '!b:example.org'],
    '!a:example.org'
  );
  roomsFixture.rooms = [
    room({ room_id: '!a:example.org', name: 'Telegram' }),
    room({ room_id: '!b:example.org', name: 'Discord' }),
  ];
  const photo = { ...imageItem('m1'), sender_name: 'Bob' };
  const itemRoomIds = new WeakMap<TimelineItemView, string>([[photo, '!b:example.org']]);
  const timeline = fakeTimeline({ items: [photo], itemRoomIds, backwardPagination: 'end' });
  activeMergedTimelineMock.mockReturnValue(fakeActive(timeline));

  const instance = mount(MergedRoomPageHarness, { target: document.body, props: { mergeId } });
  viewport();
  await tick();
  await runAnimationFrames();

  expect(document.querySelector('.viewer')).toBeNull();

  document.querySelector<HTMLButtonElement>('button.media-image-activation')?.click();
  await tick();
  await runAnimationFrames();

  expect(document.querySelector('.viewer')).not.toBeNull();
  expect(document.querySelector('.viewer strong')?.textContent).toBe('Bob');

  await unmount(instance);
});

test('copying a message link resolves its own room, not the picker target', async () => {
  const mergeId = mergedRooms.createMerge(
    'Jane Doe',
    ['!a:example.org', '!b:example.org'],
    '!a:example.org'
  );
  roomsFixture.rooms = [
    room({
      room_id: '!a:example.org',
      name: 'Telegram',
      canonical_alias: '#telegram:example.org',
    }),
    room({ room_id: '!b:example.org', name: 'Discord', canonical_alias: '#discord:example.org' }),
  ];
  const message = messageItem('m1');
  const itemRoomIds = new WeakMap<TimelineItemView, string>([[message, '!b:example.org']]);
  const timeline = fakeTimeline({ items: [message], itemRoomIds, backwardPagination: 'end' });
  activeMergedTimelineMock.mockReturnValue(fakeActive(timeline));
  const writeText = vi.fn().mockResolvedValue(undefined);
  const clipboard = vi.spyOn(navigator.clipboard, 'writeText').mockImplementation(writeText);
  coreStub.roomViaServers.mockResolvedValueOnce(['example.org']);

  try {
    const instance = mount(MergedRoomPageHarness, { target: document.body, props: { mergeId } });
    viewport();
    await tick();
    await runAnimationFrames();

    // The picker still shows Telegram (the primary/default); the message is
    // from Discord, so a routing bug would build a link off Telegram's room.
    expect(document.querySelector('.merge-target-button')?.getAttribute('aria-label')).toContain(
      'Telegram'
    );

    const row = document.querySelector('.message');
    if (!row) throw new Error('message row not rendered');
    row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    await tick();
    const copyRow = Array.from(document.querySelectorAll('.menu-item')).find((node) =>
      /Copy (?:matrix|external) link/.test(node.textContent)
    );
    if (!(copyRow instanceof HTMLElement))
      throw new Error('"Copy matrix link" / "Copy external link" menu row not found');
    copyRow.click();

    await vi.waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(
        'https://link.sable.moe/#/!b%3Aexample.org/%24m1?via=example.org'
      );
    });
    expect(coreStub.roomViaServers).toHaveBeenCalledWith('!b:example.org');
    expect(coreStub.roomViaServers).not.toHaveBeenCalledWith('!a:example.org');

    await unmount(instance);
  } finally {
    clipboard.mockRestore();
  }
});

test("marking a message unread resolves the in-room predecessor, not the merged feed's interleaved neighbor", async () => {
  const mergeId = mergedRooms.createMerge(
    'Jane Doe',
    ['!a:example.org', '!b:example.org'],
    '!a:example.org'
  );
  roomsFixture.rooms = [
    room({ room_id: '!a:example.org', name: 'Telegram' }),
    room({ room_id: '!b:example.org', name: 'Discord' }),
  ];
  const a1 = messageItem('a1');
  const b1 = messageItem('b1');
  const a2 = messageItem('a2');
  const b2 = messageItem('b2');
  const itemRoomIds = new WeakMap<TimelineItemView, string>([
    [a1, '!a:example.org'],
    [b1, '!b:example.org'],
    [a2, '!a:example.org'],
    [b2, '!b:example.org'],
  ]);
  const timeline = fakeTimeline({
    items: [a1, b1, a2, b2],
    itemRoomIds,
    backwardPagination: 'end',
  });
  activeMergedTimelineMock.mockReturnValue(fakeActive(timeline));

  const instance = mount(MergedRoomPageHarness, { target: document.body, props: { mergeId } });
  viewport();
  await tick();
  await runAnimationFrames();

  const b2Row = Array.from(document.querySelectorAll('.message')).find((row) =>
    row.textContent.includes('b2')
  );
  if (!b2Row) throw new Error('b2 message row not rendered');
  b2Row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
  await tick();
  const markUnreadRow = Array.from(document.querySelectorAll('.menu-item')).find((node) =>
    node.textContent.includes('Mark as unread')
  );
  if (!(markUnreadRow instanceof HTMLElement)) {
    throw new Error('"Mark as unread" menu row not found');
  }
  markUnreadRow.click();
  await tick();

  // b1 is Discord's own previous message; a1/a2 (Telegram) sit in between in
  // the merged feed but must not be picked, and must not mark Telegram at all.
  expect(coreStub.markUnread).toHaveBeenCalledWith('!b:example.org', '$b1');
  expect(coreStub.markUnread).not.toHaveBeenCalledWith('!a:example.org', expect.anything());

  await unmount(instance);
});

test('a matrix.to room link navigates in-app instead of the browser default', async () => {
  const mergeId = mergedRooms.createMerge(
    'Jane Doe',
    ['!a:example.org', '!b:example.org'],
    '!a:example.org'
  );
  roomsFixture.rooms = [
    room({ room_id: '!a:example.org', name: 'Telegram' }),
    room({ room_id: '!b:example.org', name: 'Discord' }),
  ];
  const message = {
    ...messageItem('m1'),
    content: {
      kind: 'message' as const,
      body: 'Other room',
      html: '<a href="https://matrix.to/#/!other:example.org">Other room</a>',
      msgtype: 'text' as const,
      edited: false,
      jumbo: null,
    },
  };
  const itemRoomIds = new WeakMap<TimelineItemView, string>([[message, '!b:example.org']]);
  const timeline = fakeTimeline({ items: [message], itemRoomIds, backwardPagination: 'end' });
  activeMergedTimelineMock.mockReturnValue(fakeActive(timeline));
  const windowOpen = vi.spyOn(window, 'open').mockReturnValue(null);

  try {
    const instance = mount(MergedRoomPageHarness, { target: document.body, props: { mergeId } });
    viewport();
    await tick();
    await runAnimationFrames();

    const link = document.querySelector<HTMLAnchorElement>('.formatted-body a');
    if (!link) throw new Error('matrix.to link not rendered');
    link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
    await tick();

    expect(gotoSpy).toHaveBeenCalledWith(expect.stringContaining('other%3Aexample.org'));
    expect(windowOpen).not.toHaveBeenCalled();

    await unmount(instance);
  } finally {
    windowOpen.mockRestore();
  }
});

// --- Real cross-child pin aggregation, the room-info management panel,
// and the notification-click/deep-link target lock.

test('loads pinned events for every child room on open (real cross-child aggregation)', async () => {
  const mergeId = mergedRooms.createMerge(
    'Jane Doe',
    ['!a:example.org', '!b:example.org'],
    '!a:example.org'
  );
  activeMergedTimelineMock.mockReturnValue(fakeActive(fakeTimeline()));

  const instance = mount(MergedRoomPageHarness, { target: document.body, props: { mergeId } });
  await tick();

  expect(coreStub.pinnedEvents).toHaveBeenCalledWith('!a:example.org');
  expect(coreStub.pinnedEvents).toHaveBeenCalledWith('!b:example.org');

  await unmount(instance);
});

test('a `?child=` query param (a redirected notification/deep-link click) locks the picker to it', async () => {
  const mergeId = mergedRooms.createMerge(
    'Jane Doe',
    ['!a:example.org', '!b:example.org'],
    '!a:example.org'
  );
  roomsFixture.rooms = [
    room({ room_id: '!a:example.org', name: 'Telegram' }),
    room({ room_id: '!b:example.org', name: 'Discord' }),
  ];
  pageState.url = {
    pathname: '/direct',
    searchParams: new URLSearchParams({ child: '!b:example.org' }),
  };
  activeMergedTimelineMock.mockReturnValue(fakeActive(fakeTimeline()));

  const instance = mount(MergedRoomPageHarness, { target: document.body, props: { mergeId } });
  await tick();
  await runAnimationFrames();

  expect(document.querySelector('.merge-target-button')?.getAttribute('aria-label')).toContain(
    'Discord'
  );
  expect(mergedRooms.merges[mergeId]?.lastManualTarget).toBe('!b:example.org');

  await unmount(instance);
});

test('an unrecognized `?child=` value (a stale or bogus link) is ignored', async () => {
  const mergeId = mergedRooms.createMerge(
    'Jane Doe',
    ['!a:example.org', '!b:example.org'],
    '!a:example.org'
  );
  roomsFixture.rooms = [
    room({ room_id: '!a:example.org', name: 'Telegram' }),
    room({ room_id: '!b:example.org', name: 'Discord' }),
  ];
  pageState.url = {
    pathname: '/direct',
    searchParams: new URLSearchParams({ child: '!not-a-child:example.org' }),
  };
  activeMergedTimelineMock.mockReturnValue(fakeActive(fakeTimeline()));

  const instance = mount(MergedRoomPageHarness, { target: document.body, props: { mergeId } });
  await tick();
  await runAnimationFrames();

  // Falls back to the ordinary open-time auto-follow computation (no
  // activity yet -> primary), not the bogus id.
  expect(document.querySelector('.merge-target-button')?.getAttribute('aria-label')).toContain(
    'Telegram'
  );

  await unmount(instance);
});

// --- A notification tap that lands inside the merge: RoomOrForumPage.svelte
// redirects here with the event id in page state, which the feed focuses once
// before the id leaves page state again.

function feedFromChild(childRoomId: string, eventId: string): FakeTimeline {
  const first = messageItem('a1');
  const notified = messageItem(eventId.slice(1));
  return fakeTimeline({
    items: [first, notified],
    itemRoomIds: new WeakMap<TimelineItemView, string>([
      [first, '!a:example.org'],
      [notified, childRoomId],
    ]),
    backwardPagination: 'end',
  });
}

test('a notification tap focuses its event in the merged feed and clears the page state', async () => {
  const mergeId = mergedRooms.createMerge(
    'Jane Doe',
    ['!a:example.org', '!b:example.org'],
    '!a:example.org'
  );
  roomsFixture.rooms = [
    room({ room_id: '!a:example.org', name: 'Telegram' }),
    room({ room_id: '!b:example.org', name: 'Discord' }),
  ];
  // The redirect RoomOrForumPage issues for a hidden child room carries both
  // the child as `?child=` and the tapped event as page state.
  pageState.url = {
    pathname: '/direct',
    searchParams: new URLSearchParams({ child: '!b:example.org' }),
  };
  pageState.state = { notified: '$b1' };
  activeMergedTimelineMock.mockReturnValue(fakeActive(feedFromChild('!b:example.org', '$b1')));
  const jumps = vi.spyOn(TimelineWindow.prototype, 'jumpTo');

  const instance = mount(MergedRoomPageHarness, { target: document.body, props: { mergeId } });
  viewport();
  await tick();
  await runAnimationFrames();

  // The windowing engine is asked to centre the notified event's own row,
  // which is the only way the feed can bring the tapped message into view.
  expect(jumps.mock.calls.some(([key]) => key?.includes('b1'))).toBe(true);
  expect(document.querySelector('.message.highlighted')?.textContent).toContain('b1');

  const [state, replace] = setPageStateSpy.mock.calls[0] ?? [];
  expect(setPageStateSpy).toHaveBeenCalledTimes(1);
  expect(state.notified).toBeUndefined();
  expect(replace).toBe(true);

  await unmount(instance);
});

test('a merge opened without a notified event leaves the page state alone', async () => {
  const mergeId = mergedRooms.createMerge(
    'Jane Doe',
    ['!a:example.org', '!b:example.org'],
    '!a:example.org'
  );
  roomsFixture.rooms = [
    room({ room_id: '!a:example.org', name: 'Telegram' }),
    room({ room_id: '!b:example.org', name: 'Discord' }),
  ];
  activeMergedTimelineMock.mockReturnValue(fakeActive(feedFromChild('!b:example.org', '$b1')));

  const instance = mount(MergedRoomPageHarness, { target: document.body, props: { mergeId } });
  viewport();
  await tick();
  await runAnimationFrames();

  expect(setPageStateSpy).not.toHaveBeenCalled();
  expect(document.querySelector('.message.highlighted')).toBeNull();

  await unmount(instance);
});

test('the header menu button opens the room-info panel', async () => {
  const mergeId = mergedRooms.createMerge(
    'Jane Doe',
    ['!a:example.org', '!b:example.org'],
    '!a:example.org'
  );
  roomsFixture.rooms = [
    room({ room_id: '!a:example.org', name: 'Telegram' }),
    room({ room_id: '!b:example.org', name: 'Discord' }),
  ];
  activeMergedTimelineMock.mockReturnValue(fakeActive(fakeTimeline()));

  const instance = mount(MergedRoomPageHarness, { target: document.body, props: { mergeId } });
  await tick();

  document.querySelector<HTMLButtonElement>('.merge-info-button')?.click();
  await tick();

  expect(document.body.textContent).toContain('Telegram');
  expect(document.body.textContent).toContain('Discord');

  await unmount(instance);
});

test('dissolving the currently-open merge from the room-info panel, once confirmed, opens its primary child', async () => {
  const mergeId = mergedRooms.createMerge(
    'Jane Doe',
    ['!a:example.org', '!b:example.org'],
    '!a:example.org'
  );
  roomsFixture.rooms = [
    room({ room_id: '!a:example.org', name: 'Telegram' }),
    room({ room_id: '!b:example.org', name: 'Discord' }),
  ];
  pageState.params = { roomId: mergeId };
  activeMergedTimelineMock.mockReturnValue(fakeActive(fakeTimeline()));

  const instance = mount(MergedRoomPageHarness, { target: document.body, props: { mergeId } });
  await tick();

  document.querySelector<HTMLButtonElement>('.merge-info-button')?.click();
  await tick();

  buttonsWithText('Dissolve merge').at(-1)?.click();
  await tick();

  expect(mergedRooms.merges[mergeId]).toBeDefined();

  buttonsWithText('Dissolve').at(-1)?.click();
  await vi.waitFor(() => {
    expect(mergedRooms.merges[mergeId]).toBeUndefined();
  });

  expect(gotoSpy).toHaveBeenCalledWith(roomSectionPath(roomsFixture.rooms, '!a:example.org'));

  await unmount(instance);
});

test('a merge dropped by sync while its info dialog is open closes the dialog and leaves navigation to the route', async () => {
  const mergeId = mergedRooms.createMerge(
    'Jane Doe',
    ['!a:example.org', '!b:example.org'],
    '!a:example.org'
  );
  roomsFixture.rooms = [
    room({ room_id: '!a:example.org', name: 'Telegram' }),
    room({ room_id: '!b:example.org', name: 'Discord' }),
  ];
  pageState.params = { roomId: mergeId };
  activeMergedTimelineMock.mockReturnValue(fakeActive(fakeTimeline()));

  const instance = mount(MergedRoomPageHarness, { target: document.body, props: { mergeId } });
  await tick();

  document.querySelector<HTMLButtonElement>('.merge-info-button')?.click();
  await tick();
  expect(document.querySelector('.merge-info')).not.toBeNull();

  mergedRooms.replace({});
  await vi.waitFor(() => {
    expect(document.querySelector('.merge-info')).toBeNull();
  });

  expect(gotoSpy).not.toHaveBeenCalledWith(expect.stringMatching(/^\/direct/), expect.anything());
  expect(gotoSpy).not.toHaveBeenCalledWith(expect.stringMatching(/^\/direct/));

  await unmount(instance);
});

test('attaching several images sends them to the active target as one gallery', async () => {
  const mergeId = mergedRooms.createMerge(
    'Jane Doe',
    ['!a:example.org', '!b:example.org'],
    '!a:example.org'
  );
  roomsFixture.rooms = [
    room({ room_id: '!a:example.org', name: 'Telegram' }),
    room({ room_id: '!b:example.org', name: 'Discord' }),
  ];
  activeMergedTimelineMock.mockReturnValue(fakeActive(fakeTimeline()));
  const asGallery = preferences.sendAttachmentsAsGallery;
  preferences.sendAttachmentsAsGallery = true;

  const instance = mount(MergedRoomPageHarness, { target: document.body, props: { mergeId } });
  await tick();

  const first = new File(['one'], 'one.png', { type: 'image/png' });
  const second = new File(['two'], 'two.png', { type: 'image/png' });
  const input = document.querySelector('.composer-dock input[type="file"]');
  if (!(input instanceof HTMLInputElement)) throw new Error('attachment input not found');
  Object.defineProperty(input, 'files', { configurable: true, value: [first, second] });
  input.dispatchEvent(new Event('change', { bubbles: true }));
  await tick();

  document
    .querySelector('.composer-dock form')
    ?.dispatchEvent(new Event('submit', { bubbles: true }));
  await vi.waitFor(() => {
    expect(coreStub.sendGallery).toHaveBeenCalled();
  });

  expect(coreStub.sendGallery).toHaveBeenCalledWith(
    '!a:example.org',
    [first, second],
    expect.objectContaining({ caption: null })
  );
  expect(coreStub.sendAttachment).not.toHaveBeenCalled();

  preferences.sendAttachmentsAsGallery = asGallery;
  await unmount(instance);
});

function touch(element: HTMLElement, type: string, clientY: number): void {
  const event = new Event(type, { bubbles: true });
  Object.defineProperty(event, 'touches', {
    value: { item: (index: number) => (index === 0 ? { clientY } : null) },
  });
  element.dispatchEvent(event);
}

async function pickTargetNamed(name: string): Promise<void> {
  document.querySelector<HTMLButtonElement>('.merge-target-button')?.click();
  await tick();
  Array.from(document.querySelectorAll<HTMLButtonElement>('.merge-target-option'))
    .find((option) => option.textContent.includes(name))
    ?.click();
}

test("the composer's encryption follows the active target room", async () => {
  const mergeId = mergedRooms.createMerge(
    'Jane Doe',
    ['!a:example.org', '!b:example.org'],
    '!a:example.org'
  );
  roomsFixture.rooms = [
    room({ room_id: '!a:example.org', name: 'Telegram', encrypted: false }),
    room({ room_id: '!b:example.org', name: 'Discord', encrypted: true }),
  ];
  activeMergedTimelineMock.mockReturnValue(fakeActive(fakeTimeline()));

  // A draft for the whole merge, keyed by its merge id, so the composer has
  // something to schedule and the send button answers the schedule gesture.
  writeDraft(mergeId, { doc: textDoc('later').toJSON(), staged: [], nextStagedId: 0 });

  const instance = mount(MergedRoomPageHarness, { target: document.body, props: { mergeId } });
  await tick();
  await runAnimationFrames();

  const send = document.querySelector('.composer-dock .composer-send');
  if (!(send instanceof HTMLButtonElement)) throw new Error('send button not found');
  send.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
  await tick();
  await runAnimationFrames();

  const encryptedNote =
    'This room is encrypted. The message is encrypted now with the room’s current key';
  expect(document.body.textContent).toContain('Schedule this message');
  expect(document.body.textContent).not.toContain(encryptedNote);

  await pickTargetNamed('Discord');
  await tick();

  expect(document.querySelector('.merge-target-button')?.getAttribute('aria-label')).toContain(
    'Discord'
  );
  expect(document.body.textContent).toContain(encryptedNote);

  await unmount(instance);
});

test('the edit-last shortcut edits your latest message in its own room', async () => {
  const mergeId = mergedRooms.createMerge(
    'Jane Doe',
    ['!a:example.org', '!b:example.org'],
    '!a:example.org'
  );
  roomsFixture.rooms = [
    room({ room_id: '!a:example.org', name: 'Telegram' }),
    room({ room_id: '!b:example.org', name: 'Discord' }),
  ];
  const olderOwn = { ...messageItem('older'), sender: '@me:example.org', is_own: true };
  const latestOwn = { ...messageItem('latest'), sender: '@me:example.org', is_own: true };
  const reply = messageItem('reply');
  const itemRoomIds = new WeakMap<TimelineItemView, string>([
    [olderOwn, '!a:example.org'],
    [latestOwn, '!b:example.org'],
    [reply, '!a:example.org'],
  ]);
  const timeline = fakeTimeline({ items: [olderOwn, latestOwn, reply], itemRoomIds });
  activeMergedTimelineMock.mockReturnValue(fakeActive(timeline));
  Object.assign(coreStub, { session: { user_id: '@me:example.org' } });
  coreStub.editMessage.mockClear();

  try {
    const instance = mount(MergedRoomPageHarness, { target: document.body, props: { mergeId } });
    await tick();
    expect(document.querySelector('.merge-target-button')?.getAttribute('aria-label')).toContain(
      'Telegram'
    );

    const editor = document.querySelector<HTMLElement>('.composer-dock [role="combobox"]');
    if (!editor) throw new Error('composer editor not found');
    editor.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowUp' }));
    await tick();

    expect(mergedRooms.merges[mergeId]?.lastManualTarget).toBe('!b:example.org');
    expect(document.querySelector('.merge-target-button')?.getAttribute('aria-label')).toContain(
      'Discord'
    );
    expect(editor.textContent).toBe('latest');

    // An edit that changes nothing is dropped, so change the text first.
    editor.focus();
    await userEvent.setup().paste(' edited');
    expect(editor.textContent).toContain('edited');

    document
      .querySelector('.composer-dock form')
      ?.dispatchEvent(new Event('submit', { bubbles: true }));
    await vi.waitFor(() => {
      expect(coreStub.editMessage).toHaveBeenCalled();
    });
    expect(coreStub.editMessage).toHaveBeenCalledWith(
      '!b:example.org',
      '$latest',
      expect.stringContaining('edited'),
      expect.anything()
    );

    await unmount(instance);
  } finally {
    Object.assign(coreStub, { session: null });
  }
});

test('focusing the composer near latest follows the latest message', async () => {
  const mergeId = mergedRooms.createMerge(
    'Jane Doe',
    ['!a:example.org', '!b:example.org'],
    '!a:example.org'
  );
  roomsFixture.rooms = [
    room({ room_id: '!a:example.org', name: 'Telegram' }),
    room({ room_id: '!b:example.org', name: 'Discord' }),
  ];
  const rowHeight = 100;
  const items = Array.from({ length: 20 }, (_, index) => messageItem(`m${String(index)}`));
  activeMergedTimelineMock.mockReturnValue(fakeActive(fakeTimeline({ items })));
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    value: rowHeight,
  });

  const instance = mount(MergedRoomPageHarness, { target: document.body, props: { mergeId } });
  const element = viewport();
  Object.defineProperties(element, {
    scrollHeight: { configurable: true, value: items.length * rowHeight },
    scrollTop: { configurable: true, writable: true, value: 0 },
  });
  await tick();
  await runAnimationFrames();
  element.dispatchEvent(new Event('scroll'));
  await tick();
  await runAnimationFrames();
  const end = element.scrollHeight - element.clientHeight;

  touch(element, 'touchstart', 100);
  element.dispatchEvent(new Event('scroll'));
  await tick();
  touch(element, 'touchmove', 140);
  element.scrollTop = end - 30;
  element.dispatchEvent(new Event('scroll'));
  await tick();
  touch(element, 'touchend', 170);
  await new Promise((resolve) => setTimeout(resolve, 160));
  await tick();
  expect(element.scrollTop).toBe(end - 30);

  const editor = document.querySelector<HTMLElement>('.composer-dock [role="combobox"]');
  if (!editor) throw new Error('composer editor not found');
  editor.focus();
  await tick();
  await runAnimationFrames();

  expect(element.scrollTop).toBe(end);

  await unmount(instance);
});

function galleryItem(id: string): TimelineItemView {
  return {
    ...messageItem(id),
    content: {
      kind: 'gallery',
      body: '',
      html: '',
      items: [galleryTile('first'), galleryTile('second')],
    },
  };
}

test('clicking the second image of a gallery opens the viewer on that image', async () => {
  const mergeId = mergedRooms.createMerge(
    'Jane Doe',
    ['!a:example.org', '!b:example.org'],
    '!a:example.org'
  );
  const gallery = galleryItem('g1');
  const itemRoomIds = new WeakMap<TimelineItemView, string>([[gallery, '!a:example.org']]);
  const timeline = fakeTimeline({ items: [gallery], itemRoomIds, backwardPagination: 'end' });
  activeMergedTimelineMock.mockReturnValue(fakeActive(timeline));

  const instance = mount(MergedRoomPageHarness, { target: document.body, props: { mergeId } });
  viewport();
  await tick();
  await runAnimationFrames();

  const tiles = document.querySelectorAll<HTMLButtonElement>(
    '.gallery button.media-image-activation'
  );
  expect(tiles).toHaveLength(2);
  tiles[1].click();
  await tick();

  expect(document.querySelector('.viewer')?.textContent).toContain('2 of 2');

  await unmount(instance);
});

function linkItem(id: string, url: string): TimelineItemView {
  const item = messageItem(id);
  return {
    ...item,
    content: { ...item.content, kind: 'message', body: url, html: `<a href="${url}">${url}</a>` },
  } as TimelineItemView;
}

test("link previews follow each message's own child room encryption", async () => {
  const urlPreviews = preferences.urlPreviews;
  const encryptedUrlPreviews = preferences.encryptedUrlPreviews;
  preferences.urlPreviews = true;
  preferences.encryptedUrlPreviews = false;
  const mergeId = mergedRooms.createMerge(
    'Jane Doe',
    ['!a:example.org', '!b:example.org'],
    '!a:example.org'
  );
  roomsFixture.rooms = [
    room({ room_id: '!a:example.org', name: 'Discord', encrypted: false }),
    room({ room_id: '!b:example.org', name: 'Native DM', encrypted: true }),
  ];
  const plain = linkItem('m1', 'https://example.org/merged-plain');
  const secret = linkItem('m2', 'https://example.org/merged-secret');
  const itemRoomIds = new WeakMap<TimelineItemView, string>([
    [plain, '!a:example.org'],
    [secret, '!b:example.org'],
  ]);
  const timeline = fakeTimeline({ items: [plain, secret], itemRoomIds });
  activeMergedTimelineMock.mockReturnValue(fakeActive(timeline));

  const instance = mount(MergedRoomPageHarness, { target: document.body, props: { mergeId } });
  try {
    viewport();
    await tick();
    await runAnimationFrames();

    expect(coreStub.urlPreview.mock.calls.map(([url]) => url)).toEqual([
      'https://example.org/merged-plain',
    ]);
  } finally {
    await unmount(instance);
    preferences.urlPreviews = urlPreviews;
    preferences.encryptedUrlPreviews = encryptedUrlPreviews;
  }
});

function member(userId: string, displayName: string): MemberView {
  return {
    user_id: userId,
    display_name: displayName,
    avatar_url: null,
    power_level: 0,
    membership: 'join',
    member_ts: null,
    kicked: false,
    service: false,
    real_name: null,
    real_avatar_url: null,
  };
}

test("names mentions and senders from every child room's members", async () => {
  const mergeId = mergedRooms.createMerge(
    'Jane Doe',
    ['!a:example.org', '!b:example.org'],
    '!a:example.org'
  );
  coreStub.roomMembers.mockImplementation((roomId: string) =>
    Promise.resolve(
      roomId === '!a:example.org'
        ? [member('@discord_1:example.org', 'Jane on Discord')]
        : [member('@telegram_2:example.org', 'Jane on Telegram')]
    )
  );
  const fromDiscord = {
    ...messageItem('m1'),
    sender: '@discord_1:example.org',
    sender_name: null,
  };
  const mention = '<a href="https://matrix.to/#/@discord_1:example.org">x</a>';
  const fromTelegram: TimelineItemView = {
    ...messageItem('m2'),
    sender: '@telegram_2:example.org',
    sender_name: null,
    content: {
      kind: 'message',
      body: 'x',
      html: mention,
      msgtype: 'text',
      edited: false,
      jumbo: null,
    },
  };
  const itemRoomIds = new WeakMap<TimelineItemView, string>([
    [fromDiscord, '!a:example.org'],
    [fromTelegram, '!b:example.org'],
  ]);
  const timeline = fakeTimeline({ items: [fromDiscord, fromTelegram], itemRoomIds });
  activeMergedTimelineMock.mockReturnValue(fakeActive(timeline));

  const instance = mount(MergedRoomPageHarness, { target: document.body, props: { mergeId } });
  viewport();
  await tick();
  await runAnimationFrames();

  // The composer and the page may each load a room's members, so compare the set.
  expect(
    [...new Set(coreStub.roomMembers.mock.calls.map(([roomId]) => roomId))].toSorted()
  ).toEqual(['!a:example.org', '!b:example.org']);
  const rows = document.querySelectorAll('.message');
  expect(rows[0].textContent).toContain('Jane on Discord');
  expect(rows[1].textContent).toContain('Jane on Telegram');
  expect(rows[1].querySelector('a[data-matrix-link="user"]')?.textContent).toBe('@Jane on Discord');

  await unmount(instance);
});

test('owns both system insets and pads the header and composer for them', async () => {
  const mergeId = mergedRooms.createMerge(
    'Jane Doe',
    ['!a:example.org', '!b:example.org'],
    '!a:example.org'
  );
  activeMergedTimelineMock.mockReturnValue(fakeActive(fakeTimeline()));

  const instance = mount(MergedRoomPageHarness, { target: document.body, props: { mergeId } });
  await tick();

  expect(document.querySelector('main.merged-room')?.getAttribute('data-inset-owner')).toBe(
    'top bottom'
  );
  await unmount(instance);

  const source = readFileSync(join(import.meta.dirname, 'MergedRoomPage.svelte'), 'utf8');
  const header = source.match(/\.merged-room-header \{(?<body>[^}]+)\}/u)?.groups?.body;
  const docks = [...source.matchAll(/\.composer-dock \{(?<body>[^}]+)\}/gu)].map(
    (match) => match.groups?.body ?? ''
  );
  expect(header).toContain('min-height: calc(3.5rem + var(--edge-inset-top));');
  expect(header).toContain('padding: var(--edge-inset-top) var(--page-gutter) 0;');
  expect(header).toContain('background: var(--surface-container);');
  expect(header).toContain(
    'border-bottom: var(--border-width) solid var(--surface-container-line);'
  );
  expect(docks[0]).toContain('padding-bottom: max(var(--space-200), var(--edge-inset-bottom));');
  expect(docks[1]).toContain('min-height: var(--sidebar-footer-height);');
});

test('subscribes with hidden events per the preference and restarts when it changes', async () => {
  const showHiddenEvents = preferences.showHiddenEvents;
  preferences.showHiddenEvents = false;
  const mergeId = mergedRooms.createMerge(
    'Jane Doe',
    ['!a:example.org', '!b:example.org'],
    '!a:example.org'
  );
  const active = fakeActive(fakeTimeline());
  activeMergedTimelineMock.mockReturnValue(active);

  const instance = mount(MergedRoomPageHarness, { target: document.body, props: { mergeId } });
  try {
    await tick();
    expect(active.start).toHaveBeenCalledTimes(1);
    expect(active.start.mock.calls[0][2]).toBe(false);

    preferences.showHiddenEvents = true;
    await tick();

    expect(active.start).toHaveBeenCalledTimes(2);
    expect(active.start.mock.calls[1][2]).toBe(true);
  } finally {
    await unmount(instance);
    preferences.showHiddenEvents = showHiddenEvents;
  }
});

test('the window title leaves out mentions from muted rooms, including those of a merge', async () => {
  const mergeId = mergedRooms.createMerge(
    'Jane Doe',
    ['!a:example.org', '!b:example.org'],
    '!a:example.org'
  );
  mergedRooms.createMerge('Muted', ['!m1:example.org', '!m2:example.org'], '!m1:example.org');
  roomsFixture.rooms = [
    room({ room_id: '!a:example.org', highlight: 2 }),
    room({ room_id: '!b:example.org', highlight: 4 }),
    room({ room_id: '!m1:example.org', highlight: 8 }),
    room({ room_id: '!other:example.org', highlight: 1 }),
  ];
  roomsFixture.modes = { '!b:example.org': 'mute', '!m1:example.org': 'mute' };
  activeMergedTimelineMock.mockReturnValue(fakeActive(fakeTimeline()));

  const instance = mount(MergedRoomPageHarness, { target: document.body, props: { mergeId } });
  await tick();

  expect(document.title).toBe('(3) Jane Doe - Sable');
  await unmount(instance);
});

test('the header menu marks every unread child read while any child is unread', async () => {
  const mergeId = mergedRooms.createMerge(
    'Jane Doe',
    ['!a:example.org', '!b:example.org'],
    '!a:example.org'
  );
  roomsFixture.rooms = [
    room({ room_id: '!a:example.org', unread: 2, latest_event: { timestamp: 1 } as never }),
    room({ room_id: '!b:example.org', latest_event: { timestamp: 2 } as never }),
  ];
  activeMergedTimelineMock.mockReturnValue(fakeActive(fakeTimeline()));

  const instance = mount(MergedRoomPageHarness, { target: document.body, props: { mergeId } });
  await tick();
  await openHeaderMenu();

  expect(menuItem('Mark as unread')).toBeUndefined();
  menuItem('Mark as read')?.click();
  await tick();

  expect(coreStub.markRead).toHaveBeenCalledWith('!a:example.org', null);
  expect(coreStub.markRead).not.toHaveBeenCalledWith('!b:example.org', expect.anything());

  await unmount(instance);
});

test('the header menu marks the most recently active child unread when nothing is unread', async () => {
  const mergeId = mergedRooms.createMerge(
    'Jane Doe',
    ['!a:example.org', '!b:example.org'],
    '!a:example.org'
  );
  roomsFixture.rooms = [
    room({ room_id: '!a:example.org', latest_event: { timestamp: 1 } as never }),
    room({ room_id: '!b:example.org', latest_event: { timestamp: 2 } as never }),
  ];
  activeMergedTimelineMock.mockReturnValue(fakeActive(fakeTimeline()));

  const instance = mount(MergedRoomPageHarness, { target: document.body, props: { mergeId } });
  await tick();
  await openHeaderMenu();

  expect(menuItem('Mark as read')).toBeUndefined();
  menuItem('Mark as unread')?.click();
  await tick();

  expect(coreStub.markUnread).toHaveBeenCalledWith('!b:example.org', null);

  await unmount(instance);
});

test('the header menu treats a child muted by its own mode as read', async () => {
  const mergeId = mergedRooms.createMerge(
    'Jane Doe',
    ['!a:example.org', '!b:example.org'],
    '!a:example.org'
  );
  roomsFixture.rooms = [
    room({ room_id: '!a:example.org' }),
    room({ room_id: '!b:example.org', unread: 3 }),
  ];
  roomsFixture.modes = { '!b:example.org': 'mute' };
  activeMergedTimelineMock.mockReturnValue(fakeActive(fakeTimeline()));

  const instance = mount(MergedRoomPageHarness, { target: document.body, props: { mergeId } });
  await tick();
  await openHeaderMenu();

  expect(menuItem('Mark as read')).toBeUndefined();
  expect(menuItem('Mark as unread')).toBeDefined();

  await unmount(instance);
});

test('the header menu opens one members list across every child, each user listed once', async () => {
  const mergeId = mergedRooms.createMerge(
    'Jane Doe',
    ['!a:example.org', '!b:example.org'],
    '!a:example.org'
  );
  roomsFixture.rooms = [
    room({ room_id: '!a:example.org', name: 'Telegram' }),
    room({ room_id: '!b:example.org', name: 'Discord' }),
  ];
  const member = (userId: string, displayName: string): MemberView => ({
    user_id: userId,
    display_name: displayName,
    avatar_url: null,
    power_level: 0,
    membership: 'join',
    member_ts: null,
    kicked: false,
    service: false,
    real_name: null,
    real_avatar_url: null,
  });
  coreStub.roomMembers.mockImplementation((roomId: string) =>
    Promise.resolve(
      roomId === '!a:example.org'
        ? [member('@me:example.org', 'Me'), member('@alice:example.org', 'Alice')]
        : [member('@me:example.org', 'Me'), member('@bob:example.org', 'Bob')]
    )
  );
  activeMergedTimelineMock.mockReturnValue(fakeActive(fakeTimeline()));

  const instance = mount(MergedRoomPageHarness, { target: document.body, props: { mergeId } });
  await tick();
  await openHeaderMenu();

  menuItem('Members')?.click();
  await vi.waitFor(() => {
    expect(document.querySelectorAll('.members-drawer .member')).toHaveLength(3);
  });
  const names = Array.from(
    document.querySelectorAll('.members-drawer .member .member-identity-text')
  ).map((row) => row.textContent.trim());
  expect(names.sort()).toEqual(['Alice', 'Bob', 'Me']);

  await unmount(instance);
});

test('fetches a missing reply preview in the child room of the replying message', async () => {
  const mergeId = mergedRooms.createMerge(
    'Jane Doe',
    ['!a:example.org', '!b:example.org'],
    '!a:example.org'
  );
  const reply: TimelineItemView = {
    ...messageItem('reply'),
    in_reply_to: {
      event_id: '$older',
      sender: null,
      sender_mentioned: false,
      sender_name: null,
      body: null,
      fallback: null,
      emotes: [],
    },
  };
  const timeline = fakeTimeline({
    items: [reply],
    itemRoomIds: new WeakMap([[reply, '!b:example.org']]),
  });
  activeMergedTimelineMock.mockReturnValue(fakeActive(timeline));

  const instance = mount(MergedRoomPageHarness, { target: document.body, props: { mergeId } });
  await tick();

  await vi.waitFor(() => {
    expect(coreStub.fetchEventDetails).toHaveBeenCalledWith('!b:example.org', '$reply', null);
  });
  await unmount(instance);
});

test("clicking a sender opens their profile with the member data of the message's child room", async () => {
  const mergeId = mergedRooms.createMerge(
    'Jane Doe',
    ['!a:example.org', '!b:example.org'],
    '!a:example.org'
  );
  coreStub.roomMembers.mockImplementation((roomId: string) =>
    Promise.resolve([
      member(
        '@alice:example.org',
        roomId === '!a:example.org' ? 'Alice (Signal)' : 'Alice (Discord)'
      ),
    ])
  );
  const fromA = messageItem('m1');
  const fromB = messageItem('m2');
  const timeline = fakeTimeline({
    items: [fromA, fromB],
    itemRoomIds: new WeakMap([
      [fromA, '!a:example.org'],
      [fromB, '!b:example.org'],
    ]),
  });
  activeMergedTimelineMock.mockReturnValue(fakeActive(timeline));

  const instance = mount(MergedRoomPageHarness, { target: document.body, props: { mergeId } });
  viewport();
  await tick();
  await runAnimationFrames();

  // The per-message sender-avatar trigger: `TimelineSenderAvatar` renders the
  // button per row once `onSenderProfile` reaches the row, so both merged
  // rows carry one each.
  const buttons = document.querySelectorAll<HTMLButtonElement>('.message .sender-avatar-button');
  expect(buttons).toHaveLength(2);
  buttons[1].click();

  await vi.waitFor(() => {
    expect(document.querySelector('.profile-card')?.textContent).toContain('Alice (Discord)');
  });
  await unmount(instance);
});

test('shows typing from every child room as one indicator, naming each user once', async () => {
  const mergeId = mergedRooms.createMerge(
    'Jane Doe',
    ['!a:example.org', '!b:example.org'],
    '!a:example.org'
  );
  coreStub.roomMembers.mockImplementation((roomId: string) =>
    Promise.resolve(
      roomId === '!a:example.org'
        ? [member('@signal_jane:example.org', 'Jane on Signal')]
        : [member('@discord_jane:example.org', 'Jane on Discord')]
    )
  );
  roomsFixture.typing = {
    '!a:example.org': ['@signal_jane:example.org'],
    '!b:example.org': ['@discord_jane:example.org', '@signal_jane:example.org'],
  };
  activeMergedTimelineMock.mockReturnValue(fakeActive(fakeTimeline()));
  const hideTyping = preferences.hideTypingIndicators;
  preferences.hideTypingIndicators = false;

  try {
    const instance = mount(MergedRoomPageHarness, { target: document.body, props: { mergeId } });
    await vi.waitFor(() => {
      expect(document.querySelector('.typing .label')?.textContent).toBe(
        'Jane on Signal and Jane on Discord are typing…'
      );
    });

    preferences.hideTypingIndicators = true;
    await tick();
    expect(document.querySelector('.typing .label')).toBeNull();
    await unmount(instance);
  } finally {
    preferences.hideTypingIndicators = hideTyping;
  }
});

test("the room-level receipt footer shows who read the latest message in that message's child room", async () => {
  const mergeId = mergedRooms.createMerge(
    'Jane Doe',
    ['!a:example.org', '!b:example.org'],
    '!a:example.org'
  );
  coreStub.roomMembers.mockImplementation((roomId: string) =>
    Promise.resolve([
      member('@jane:example.org', roomId === '!a:example.org' ? 'Jane (Signal)' : 'Jane (Discord)'),
    ])
  );
  const older = { ...messageItem('m1'), read_by: ['@bob:example.org'] };
  const latest = { ...messageItem('m2'), read_by: ['@jane:example.org'] };
  const timeline = fakeTimeline({
    items: [older, latest],
    itemRoomIds: new WeakMap([
      [older, '!a:example.org'],
      [latest, '!b:example.org'],
    ]),
  });
  activeMergedTimelineMock.mockReturnValue(fakeActive(timeline));
  const placement = preferences.readReceiptPlacement;
  const hideReceipts = preferences.hideReadReceipts;
  preferences.readReceiptPlacement = 'room';
  preferences.hideReadReceipts = false;

  try {
    const instance = mount(MergedRoomPageHarness, { target: document.body, props: { mergeId } });
    viewport();
    await tick();
    await runAnimationFrames();

    await vi.waitFor(() => {
      const faces = Array.from(
        document.querySelectorAll('.room-read-receipts .read-receipt-stack button')
      ).map((face) => face.getAttribute('aria-label') ?? '');
      expect(faces).toHaveLength(1);
      expect(faces[0]).toContain('Jane (Discord)');
    });

    preferences.hideReadReceipts = true;
    await tick();
    expect(document.querySelector('.room-read-receipts')).toBeNull();
    await unmount(instance);
  } finally {
    preferences.readReceiptPlacement = placement;
    preferences.hideReadReceipts = hideReceipts;
  }
});

test('reads the chat background from the primary child room, not the merge or first child', async () => {
  coreStub.rpc.room_state.accountData.mockClear();
  coreStub.rpc.room_state.accountData.mockResolvedValue(null);
  const mergeId = mergedRooms.createMerge(
    'Jane Doe',
    ['!a:example.org', '!b:example.org'],
    '!b:example.org'
  );
  roomsFixture.rooms = [room({ room_id: '!a:example.org' }), room({ room_id: '!b:example.org' })];
  activeMergedTimelineMock.mockReturnValue(fakeActive(fakeTimeline()));

  const instance = mount(MergedRoomPageHarness, { target: document.body, props: { mergeId } });
  await tick();

  // The primary is the merge's second child, so reading the first child (or
  // every child) instead of the primary fails these assertions.
  await vi.waitFor(() => {
    expect(coreStub.rpc.room_state.accountData).toHaveBeenCalledWith(
      expect.objectContaining({
        room_id: '!b:example.org',
        event_type: 'moe.sable.chat_background',
      })
    );
  });
  expect(coreStub.rpc.room_state.accountData).not.toHaveBeenCalledWith(
    expect.objectContaining({
      room_id: '!a:example.org',
      event_type: 'moe.sable.chat_background',
    })
  );

  await unmount(instance);
});
