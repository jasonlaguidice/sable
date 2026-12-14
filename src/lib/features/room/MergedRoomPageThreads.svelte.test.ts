// @vitest-environment happy-dom

import { mount, tick, unmount } from 'svelte';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import type { GotoOptions } from '$app/navigation';
import type {
  MemberView,
  NotificationModeView,
  RoomListItemView,
  RoomPermissionsView,
  TimelineItemView,
  UrlPreviewView,
} from '#src/generated/protocol';
import type { MergeUnreadSource } from '#lib/rooms/merge-unread.js';
import type { UnreadCount } from '#lib/rooms/unread.js';

// The page's route surface. `href` carries the same encoded query as
// `searchParams`, which `clearLinkedThread` re-reads and rewrites.
const pageState = vi.hoisted(() => ({
  url: {
    pathname: '/direct',
    href: 'https://example.org/direct',
    searchParams: new URLSearchParams(),
  },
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

interface ThreadStubProps {
  roomId: string;
  rootEventId: string;
  focusEventId?: string | null;
  roomName?: string | null;
  rootMessage?: TimelineItemView | null;
  sidePanel?: boolean;
  members?: readonly MemberView[];
  readOnly?: boolean;
  canRedactOwn?: boolean;
  canRedactOthers?: boolean;
  canReact?: boolean;
  canPin?: boolean;
  encrypted?: boolean | null;
  onClose: () => void;
  onRead?: unknown;
  onSenderProfile?: unknown;
  onMatrixLink?: unknown;
  onCopyLink?: unknown;
}

const threadProps = vi.hoisted(() => ({
  received: [] as ThreadStubProps[],
}));

const coreStub = (() => {
  const stub = createCoreStub();
  const legacy = {
    // Resolves so the coalesced `onRead` call in the fan-out tests doesn't hang.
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
    roomPermissions: vi.fn((..._arg: [{ room_id: string }]): Promise<RoomPermissionsView> =>
      Promise.resolve({
        own_power_level: 0,
        can_post: true,
        can_react: false,
        can_redact_own: false,
        can_redact_others: false,
        can_invite: true,
        can_kick: false,
        can_ban: false,
        can_change_settings: false,
        can_pin: true,
        can_change_join_rule: false,
        can_change_power_levels: false,
        can_manage_children: false,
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
    // account-wide. An empty resolve is enough to mount without throwing.
    scheduledMessages: vi.fn(() => Promise.resolve([])),
    setTyping: vi.fn(() => Promise.resolve()),
    retrySend: vi.fn((..._args: unknown[]) => Promise.resolve(null)),
    cancelSend: vi.fn((..._args: unknown[]) => Promise.resolve(null)),
    toggleReaction: vi.fn((..._args: unknown[]) => Promise.resolve(null)),
    votePoll: vi.fn(() => Promise.resolve(null)),
    endPoll: vi.fn(() => Promise.resolve(null)),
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
// above with unwrapped arguments, so the assertions below keep proving that
// each action reached the right ROOM (the point of this file).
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
    permissions: vi.fn((p: Params) => coreStub.roomPermissions({ room_id: text(p.room_id) })),
  });
  Object.assign(rpc.rooms, {
    viaServers: vi.fn((p: Params) => coreStub.roomViaServers(text(p.room_id))),
  });
}

const activeMergedTimelineMock = vi.hoisted(() => vi.fn());
const gotoSpy = vi.hoisted(() =>
  vi.fn((_href: string | URL, _options?: GotoOptions) => Promise.resolve())
);
const setPageStateSpy = vi.hoisted(() =>
  vi.fn((_state: App.PageState, _replace?: boolean) => Promise.resolve())
);

vi.mock('$app/state', () => ({ page: pageState }));
vi.mock('$app/navigation', () => ({ goto: gotoSpy }));
// `setPageState` only forwards to `goto` above, so the page's own page-state
// write is watched on this spy instead.
vi.mock('#lib/platform/page-state.js', () => ({ setPageState: setPageStateSpy }));
// The viewer's back-button guard pushes history entries and closes on the
// resulting pops, which happy-dom never settles; it is covered by its own tests.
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
// live i18n store than a `t`-only stub provides (see MergedRoomPage.svelte.test).
vi.mock('#lib/core/context.js', () => ({ useCoreClient: () => coreStub }));
// Only useRoomList itself is faked; the real module keeps its helpers intact.
vi.mock('#lib/rooms/room-list.svelte.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('#lib/rooms/room-list.svelte.js')>();
  const { roomNotifications, roomUnread } = await import('#lib/rooms/unread.js');
  const { mergeUnread } = await import('#lib/rooms/merge-unread.js');
  const { withCounts } = await import('#lib/rooms/summary-fixtures.js');
  // The per-room notification mode arrives on the room itself, so each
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
// `Bookmarks` is normally provided by the real `(app)/+layout.svelte`, not
// mounted here, so stub the module instead of a real provider.
vi.mock('#lib/rooms/bookmarks.svelte.js', () => ({
  useBookmarks: () => ({
    has: () => false,
    load: () => Promise.resolve(),
  }),
}));
// The panel's ThreadView boundary is a stand-in: it records the props of every
// render and mirrors them onto the DOM, so the page-level wiring (which child
// room, name, members and permission answer arrives) stays assertable. Its own
// behaviour is covered by MergedThreadPanel.svelte.test.ts and ThreadView's
// own tests, not here.
vi.mock('./conversation/ThreadView.svelte', () => ({
  default: (anchor: Comment, props: ThreadStubProps) => {
    const element = document.createElement('div');
    element.dataset.testid = 'thread';
    element.dataset.roomId = props.roomId;
    element.dataset.rootEventId = props.rootEventId;
    element.dataset.roomName = String(props.roomName);
    element.dataset.encrypted = String(props.encrypted);
    element.dataset.readOnly = String(props.readOnly);
    element.dataset.canRedactOwn = String(props.canRedactOwn);
    element.dataset.canRedactOthers = String(props.canRedactOthers);
    element.dataset.canReact = String(props.canReact);
    element.dataset.canPin = String(props.canPin);
    element.dataset.focus = String(props.focusEventId);
    element.dataset.sidePanel = String(props.sidePanel);
    element.dataset.rootMessage = props.rootMessage?.event_id ?? '';
    element.dataset.memberIds = (props.members ?? []).map((member) => member.user_id).join(',');
    const close = document.createElement('button');
    close.dataset.testid = 'thread-close';
    close.addEventListener('click', () => {
      props.onClose();
    });
    element.append(close);
    anchor.before(element);
    threadProps.received.push(props);
    // Pre-effects belong to the enclosing branch, so they stop when the branch
    // is replaced.
    $effect.pre(() => () => {
      element.remove();
    });
    $effect.pre(() => {
      element.dataset.memberIds = (props.members ?? []).map((member) => member.user_id).join(',');
      element.dataset.canRedactOthers = String(props.canRedactOthers);
      element.dataset.canRedactOwn = String(props.canRedactOwn);
      element.dataset.readOnly = String(props.readOnly);
      element.dataset.roomId = props.roomId;
      element.dataset.roomName = String(props.roomName);
    });
    return { element };
  },
}));

import { createCoreStub } from '#lib/core/__mocks__/context.js';
import { mergedRooms } from '#lib/rooms/merged-rooms.svelte.js';
import { withCounts } from '#lib/rooms/summary-fixtures.js';
import { withRowFields } from '#lib/features/room/timeline/row-fixtures.js';

import MergedRoomPageHarness from './MergedRoomPageHarness.test.svelte';
import MergedRoomPageSwitchHarness from './MergedRoomPageSwitchHarness.test.svelte';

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
      kind: 'message' as const,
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
    mention: 'none' as const,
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

// A two-child feed for thread tests: the root $r1:example.org and a reply
// whose thread_target addresses it. Both rows live in childRoomId, so the
// chip renders and childRoomIdForEvent resolves the root back to that child.
function threadFeed(childRoomId: string): FakeTimeline {
  const root = messageItem('r1:example.org');
  const reply: TimelineItemView = {
    ...messageItem('reply:example.org'),
    thread_root: '$r1:example.org',
    thread_summary: {
      num_replies: 1,
      latest_event_id: '$reply:example.org',
      latest_timestamp: 1,
      latest_sender: '@bob:example.org',
      current_user_participated: true,
      latest_body: 'reply:example.org',
      latest_fallback: null,
      latest_emotes: [],
    },
  };
  return {
    items: [root, reply],
    itemRoomIds: new WeakMap<TimelineItemView, string>([
      [root, childRoomId],
      [reply, childRoomId],
    ]),
    loading: false,
    hasSnapshot: true,
    backwardPagination: 'end',
    forwardPagination: 'end',
    error: null,
    mode: { kind: 'live' },
    paginateBackward: vi.fn(() => Promise.resolve(true)),
    paginateForward: vi.fn(() => Promise.resolve(true)),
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
  pageState.url = {
    pathname: '/direct',
    href: 'https://example.org/direct',
    searchParams: new URLSearchParams(),
  };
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
  setPageStateSpy.mockClear();
  threadProps.received.length = 0;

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

function viewport(): HTMLDivElement {
  const element = document.querySelector('.viewport');
  if (!(element instanceof HTMLDivElement)) throw new Error('timeline viewport not found');
  Object.defineProperties(element, {
    clientHeight: { configurable: true, value: 100 },
    scrollHeight: { configurable: true, value: 100 },
  });
  return element;
}

function threadPanel(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[data-testid="thread"]');
}

function lastThreadProps(): ThreadStubProps | undefined {
  return threadProps.received.at(-1);
}

// The page renders the merged feed as one `.merged-column` which goes
// `thread-covered` (hidden, inert) while a covering thread replaces it.
function columnCovered(): boolean {
  const column = document.querySelector('.merged-column');
  return column?.classList.contains('thread-covered') ?? false;
}

const roomA = '!a:example.org';
const roomB = '!b:example.org';
const roomC = '!c:example.org';
const roomD = '!d:example.org';

const BOB: MemberView = {
  user_id: '@bob:example.org',
  display_name: 'Bob',
  avatar_url: null,
  real_name: null,
  real_avatar_url: null,
  power_level: 0,
  membership: 'join',
  member_ts: null,
  kicked: false,
  service: false,
};

const ALLOW_ALL: RoomPermissionsView = {
  own_power_level: 50,
  can_post: true,
  can_react: true,
  can_redact_own: true,
  can_redact_others: true,
  can_invite: true,
  can_kick: true,
  can_ban: true,
  can_change_settings: true,
  can_pin: true,
  can_change_join_rule: false,
  can_change_power_levels: false,
  can_manage_children: false,
};

const DENY_REDACT: RoomPermissionsView = {
  own_power_level: 0,
  can_post: false,
  can_react: false,
  can_redact_own: false,
  can_redact_others: false,
  can_invite: false,
  can_kick: false,
  can_ban: false,
  can_change_settings: false,
  can_pin: false,
  can_change_join_rule: false,
  can_change_power_levels: false,
  can_manage_children: false,
};

function seededMembers(roomId: string): MemberView[] {
  return roomId === roomB ? [BOB] : [];
}

test('opening a thread from a reply in child B renders the panel for child B', async () => {
  const mergeId = mergedRooms.createMerge('Jane Doe', [roomA, roomB], roomA);
  roomsFixture.rooms = [
    room({ room_id: roomA, name: 'Telegram', encrypted: false }),
    room({ room_id: roomB, name: 'Discord', encrypted: true }),
  ];
  coreStub.roomMembers.mockImplementation((roomId: string) =>
    Promise.resolve(seededMembers(roomId))
  );
  activeMergedTimelineMock.mockReturnValue(fakeActive(threadFeed(roomB)));

  const instance = mount(MergedRoomPageHarness, { target: document.body, props: { mergeId } });
  viewport();
  await tick();
  await runAnimationFrames();

  // The feed row carries a ThreadSummary chip (class `thread-summary`) that
  // calls through to onOpenThread with its thread target.
  const chip = document.querySelector('.thread-summary');
  expect(chip).not.toBeNull();
  chip?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  await tick();
  await runAnimationFrames();

  const panel = threadPanel();
  expect(panel).not.toBeNull();
  expect(panel?.dataset.roomId).toBe(roomB);
  expect(panel?.dataset.roomName).toBe('Discord');
  expect(panel?.dataset.rootEventId).toBe('$r1:example.org');
  expect(panel?.dataset.rootMessage).toBe('$r1:example.org');
  expect(panel?.dataset.focus).toBe('null');
  expect(panel?.dataset.sidePanel).toBe('false');

  // Child B's members arrive on the panel, and the member list is fetched for
  // B, not for the merge primary A.
  await vi.waitFor(() => {
    expect(lastThreadProps()).toBeDefined();
    expect((lastThreadProps()?.members as MemberView[] | undefined)?.length).toBe(1);
  });
  expect(coreStub.roomMembers).toHaveBeenCalledWith(roomB, []);

  // A covering thread hides the merged feed.
  expect(columnCovered()).toBe(true);

  await unmount(instance);
});

test('a ?thread=&threadRoom= deep link opens that thread on load', async () => {
  const mergeId = mergedRooms.createMerge('Jane Doe', [roomA, roomB], roomA);
  roomsFixture.rooms = [
    room({ room_id: roomA, name: 'Telegram', encrypted: false }),
    room({ room_id: roomB, name: 'Discord', encrypted: true }),
  ];
  coreStub.roomMembers.mockImplementation((roomId: string) =>
    Promise.resolve(seededMembers(roomId))
  );
  pageState.url = {
    pathname: '/direct',
    href: 'https://example.org/direct?thread=%24r1%3Aexample.org&threadRoom=%21b%3Aexample.org',
    searchParams: new URLSearchParams('thread=$r1:example.org&threadRoom=!b:example.org'),
  };
  activeMergedTimelineMock.mockReturnValue(fakeActive(threadFeed(roomB)));

  const instance = mount(MergedRoomPageHarness, { target: document.body, props: { mergeId } });
  viewport();
  await tick();
  await runAnimationFrames();

  // A deep link opens without a click: the panel is there after the mount
  // flush, its focus param stays empty, and the URL keeps its thread pair.
  expect(threadPanel()).not.toBeNull();
  expect(threadProps.received.length).toBeGreaterThan(0);
  expect(lastThreadProps()).toMatchObject({ roomId: roomB, rootEventId: '$r1:example.org' });
  expect(lastThreadProps()?.focusEventId).toBeNull();
  expect(columnCovered()).toBe(true);
  expect(gotoSpy).not.toHaveBeenCalled();

  // B's members and permissions travel with the thread: the member list and
  // the permission answer read for the panel are child B's own.
  await vi.waitFor(() => {
    const props = lastThreadProps();
    expect((props?.members as MemberView[] | undefined) ?? []).toEqual([BOB]);
    expect(props?.canRedactOthers).toBe(false);
  });
  expect(coreStub.roomMembers).toHaveBeenCalledWith(roomB, []);
  expect(coreStub.roomPermissions).toHaveBeenCalledWith({ room_id: roomB });

  await unmount(instance);
});

test('a threadRoom that is not a child of the merge opens nothing', async () => {
  const mergeId = mergedRooms.createMerge('Jane Doe', [roomA, roomB], roomA);
  roomsFixture.rooms = [
    room({ room_id: roomA, name: 'Telegram', encrypted: false }),
    room({ room_id: roomB, name: 'Discord', encrypted: true }),
  ];
  // !c is not a child of this merge, so the pair addresses nothing; the feed
  // still carries its root so the page could otherwise resolve a room here.
  pageState.url = {
    pathname: '/direct',
    href: 'https://example.org/direct?thread=%24r1%3Aexample.org&threadRoom=%21c%3Aexample.org',
    searchParams: new URLSearchParams('thread=$r1:example.org&threadRoom=!c:example.org'),
  };
  activeMergedTimelineMock.mockReturnValue(fakeActive(threadFeed(roomB)));

  const instance = mount(MergedRoomPageHarness, { target: document.body, props: { mergeId } });
  viewport();
  await tick();
  await runAnimationFrames();

  expect(threadPanel()).toBeNull();
  expect(threadProps.received).toHaveLength(0);
  // The feed keeps its primary-child view: no thread, no covering panel.
  expect(columnCovered()).toBe(false);
  expect(gotoSpy).not.toHaveBeenCalled();

  await unmount(instance);
});

test('closing the thread removes only the thread params from the URL', async () => {
  const mergeId = mergedRooms.createMerge('Jane Doe', [roomA, roomB], roomA);
  roomsFixture.rooms = [
    room({ room_id: roomA, name: 'Telegram', encrypted: false }),
    room({ room_id: roomB, name: 'Discord', encrypted: true }),
  ];
  pageState.url = {
    pathname: '/direct',
    href:
      'https://example.org/direct?child=%21b%3Aexample.org' +
      '&thread=%24r1%3Aexample.org&threadRoom=%21b%3Aexample.org',
    searchParams: new URLSearchParams(
      'child=!b:example.org&thread=$r1:example.org&threadRoom=!b:example.org'
    ),
  };
  activeMergedTimelineMock.mockReturnValue(fakeActive(threadFeed(roomB)));

  const instance = mount(MergedRoomPageHarness, { target: document.body, props: { mergeId } });
  viewport();
  await tick();
  await runAnimationFrames();

  // The deep link opens the thread before anything is clicked.
  expect(threadPanel()).not.toBeNull();
  gotoSpy.mockClear();

  // Closing happens through the panel's own close affordance (supplied by the
  // ThreadView stand-in), which forwards to the page's closeThread.
  const close = document.querySelector('[data-testid="thread-close"]');
  expect(close).not.toBeNull();
  close?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  await tick();
  await runAnimationFrames();

  expect(gotoSpy).toHaveBeenCalledTimes(1);
  const call = gotoSpy.mock.calls[0];
  expect(call).toBeDefined();
  const [url, options] = call;
  if (!(url instanceof URL)) throw new Error('the close action redirected to a URL');
  expect(url.pathname).toBe('/direct');
  expect(url.search).toBe('?child=%21b%3Aexample.org');
  expect(url.searchParams.has('thread')).toBe(false);
  expect(url.searchParams.has('threadRoom')).toBe(false);
  expect(options).toMatchObject({ replace: true, reset: false, persistState: false });

  // The feed comes back: no covering panel, no inert column.
  expect(threadPanel()).toBeNull();
  expect(columnCovered()).toBe(false);

  await unmount(instance);
});

test('switching to another merge closes the open thread', async () => {
  const merge1 = mergedRooms.createMerge('Jane Doe', [roomA, roomB], roomA);
  const merge2 = mergedRooms.createMerge('Other', [roomC, roomD], roomC);
  roomsFixture.rooms = [
    room({ room_id: roomA, name: 'Telegram', encrypted: false }),
    room({ room_id: roomB, name: 'Discord', encrypted: true }),
    room({ room_id: roomC, name: 'Slack', encrypted: false }),
    room({ room_id: roomD, name: 'Zulip', encrypted: false }),
  ];
  pageState.url = {
    pathname: '/direct',
    href: 'https://example.org/direct?thread=%24r1%3Aexample.org&threadRoom=%21b%3Aexample.org',
    searchParams: new URLSearchParams('thread=$r1:example.org&threadRoom=!b:example.org'),
  };
  activeMergedTimelineMock.mockReturnValue(fakeActive(threadFeed(roomB)));

  // One page instance for both merges, so the mergeId change runs the page's
  // merge-switch effect instead of a fresh mount.
  const instance = mount(MergedRoomPageSwitchHarness, {
    target: document.body,
    props: { initialMergeId: merge1 },
  }) as { switchTo(id: string): void };
  viewport();
  await tick();
  await runAnimationFrames();

  // The URL pair opens the B thread under the first merge.
  expect(threadPanel()).not.toBeNull();
  expect(columnCovered()).toBe(true);
  const openedRenders = threadProps.received.length;
  gotoSpy.mockClear();

  instance.switchTo(merge2);
  await tick();
  await runAnimationFrames();

  // The thread and its covering view are gone: no re-render of the thread
  // panel happened, the feed column is back, and the URL keeps its params
  // because !b is not a child of the second merge (a child that left the
  // merge no longer rewrites the address).
  expect(threadPanel()).toBeNull();
  expect(columnCovered()).toBe(false);
  expect(threadProps.received).toHaveLength(openedRenders);
  expect(gotoSpy).not.toHaveBeenCalled();

  await unmount(instance);
});

test("a thread in child B takes child B permissions, not child A's", async () => {
  const mergeId = mergedRooms.createMerge('Jane Doe', [roomA, roomB], roomA);
  roomsFixture.rooms = [
    room({ room_id: roomA, name: 'Telegram', encrypted: false }),
    room({ room_id: roomB, name: 'Discord', encrypted: true }),
  ];
  // Child A allows redaction and posting; child B allows neither. The feed
  // permission slot and the thread panel both resolve per room id, so a
  // merge-wide (primary-keyed) answer would show child A's flags on the
  // B thread instead.
  const permissionsFor = new Map<string, RoomPermissionsView>([
    [roomA, ALLOW_ALL],
    [roomB, DENY_REDACT],
  ]);
  coreStub.roomPermissions.mockReset();
  coreStub.roomPermissions.mockImplementation(
    (arg: { room_id: string }): Promise<RoomPermissionsView> =>
      Promise.resolve(permissionsFor.get(arg.room_id) ?? DENY_REDACT)
  );
  pageState.url = {
    pathname: '/direct',
    href: 'https://example.org/direct?thread=%24r1%3Aexample.org&threadRoom=%21b%3Aexample.org',
    searchParams: new URLSearchParams('thread=$r1:example.org&threadRoom=!b:example.org'),
  };
  activeMergedTimelineMock.mockReturnValue(fakeActive(threadFeed(roomB)));

  const instance = mount(MergedRoomPageHarness, { target: document.body, props: { mergeId } });
  viewport();
  await tick();
  await runAnimationFrames();

  // The B thread panel and the B-addressed feed rows answer from B: redact
  // and react are false, so the feed is read-only, and the panel's reply
  // affordances carry B's answer. A primary-keyed store would apply A's all-
  // allow answer to B's thread instead.
  expect(coreStub.roomPermissions).toHaveBeenCalledWith({ room_id: roomB });

  const panel = threadPanel();
  expect(panel).not.toBeNull();
  expect(panel?.dataset.roomId).toBe(roomB);
  expect(panel?.dataset.roomName).toBe('Discord');
  expect(lastThreadProps()).toMatchObject({
    readOnly: true,
    canRedactOwn: false,
    canRedactOthers: false,
    canReact: false,
  });

  await unmount(instance);
});
