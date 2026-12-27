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

// The `timeline.event_source` answer the page awaits during an attachment
// jump. Tests swap `source`: a `m.relates_to` with `rel_type: 'm.thread'`
// sends the jump into that thread, anything else keeps the paging jump.
const jumpFixture = vi.hoisted(() => ({
  eventId: '$img:example.org',
  source: '{"type":"m.room.message","content":{"msgtype":"m.image","body":"photo.jpg"}}',
}));

// Records one entry per panel render so tests can count renders and read the
// latest props without reaching through the stub DOM.
const panelProps = vi.hoisted(() => ({
  received: [] as {
    testid: string;
    childRoomIds: readonly string[];
    onJump: (eventId: string, roomId: string | undefined) => void;
    onClose: () => void;
  }[],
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
// above with unwrapped arguments; `eventSource` answers from `jumpFixture` so
// a test only rewrites the event source the jump looks up.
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
    eventSource: vi.fn((p: Params) =>
      Promise.resolve({
        room_id: text(p.room_id),
        event_id: text(p.event_id),
        source: jumpFixture.source,
        encrypted: false,
        original: null,
        encryption: null,
      })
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

interface PanelStubProps {
  childRoomIds: readonly string[];
  onJump: (eventId: string, roomId: string | undefined) => void;
  onClose: () => void;
}

// The attachments and pins panels are stand-ins: each mirrors its testid on
// the DOM, carries a jump button that reports the listed attachment from the
// last-listed child room (child B), and a close button wired to `onClose`.
// Which child room an attachment came from is exactly what the page's
// `jumpToAttachment` needs, so the stub hands it up as the real panels do.
function panelStub(testid: string) {
  return (anchor: Comment, props: PanelStubProps) => {
    const element = document.createElement('div');
    element.dataset.testid = testid;
    const jump = document.createElement('button');
    jump.dataset.testid = `${testid}-jump`;
    jump.addEventListener('click', () => {
      props.onJump(jumpFixture.eventId, props.childRoomIds.at(-1));
    });
    const close = document.createElement('button');
    close.dataset.testid = `${testid}-close`;
    close.addEventListener('click', () => {
      props.onClose();
    });
    element.append(jump, close);
    anchor.before(element);
    panelProps.received.push({
      testid,
      childRoomIds: props.childRoomIds,
      onJump: props.onJump,
      onClose: props.onClose,
    });
    // Pre-effects belong to the enclosing branch, so they stop when the
    // branch is replaced.
    $effect.pre(() => () => {
      element.remove();
    });
    return { element };
  };
}

vi.mock('./MergedAttachmentsPanel.svelte', () => ({
  default: panelStub('attachments-panel'),
}));
vi.mock('./MergedPinsPanel.svelte', () => ({
  default: panelStub('pins-panel'),
}));

interface ThreadStubProps {
  roomId: string;
  rootEventId: string;
  focusEventId?: string | null;
  onClose: () => void;
}

// The thread panel's ThreadView boundary is a stand-in mirroring its props
// onto the DOM, so the page-level wiring (which child room and root the jump
// or chip opened) stays assertable. Its own behaviour is covered elsewhere.
vi.mock('./conversation/ThreadView.svelte', () => ({
  default: (anchor: Comment, props: ThreadStubProps) => {
    const element = document.createElement('div');
    element.dataset.testid = 'thread';
    element.dataset.roomId = props.roomId;
    element.dataset.rootEventId = props.rootEventId;
    element.dataset.focus = String(props.focusEventId);
    const close = document.createElement('button');
    close.dataset.testid = 'thread-close';
    close.addEventListener('click', () => {
      props.onClose();
    });
    element.append(close);
    anchor.before(element);
    $effect.pre(() => () => {
      element.remove();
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

// A feed with one older text message in child A and history still paging
// (backwardPagination 'idle'), so an attachment jump can page toward the
// older event instead of stopping at 'end'.
function olderFeed(): FakeTimeline {
  const older = messageItem('older:example.org');
  return {
    items: [older],
    itemRoomIds: new WeakMap<TimelineItemView, string>([[older, roomA]]),
    loading: false,
    hasSnapshot: true,
    backwardPagination: 'idle',
    forwardPagination: 'end',
    error: null,
    mode: { kind: 'live' },
    paginateBackward: vi.fn(() => Promise.resolve(true)),
    paginateForward: vi.fn(() => Promise.resolve(true)),
  };
}

// A two-child feed for the thread-opening tests: the root $r1:example.org
// and a reply whose thread_target addresses it. Both rows live in child B, so
// the ThreadSummary chip (class `thread-summary`) renders and `openThread`
// resolves the root back to that child.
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
  coreStub.rpc.timeline.eventSource.mockReset();
  coreStub.rpc.timeline.eventSource.mockImplementation(() =>
    Promise.resolve({
      source: jumpFixture.source,
      encrypted: false,
      original: null,
      encryption: null,
    })
  );
  jumpFixture.eventId = '$img:example.org';
  jumpFixture.source =
    '{"type":"m.room.message","content":{"msgtype":"m.image","body":"photo.jpg"}}';
  gotoSpy.mockClear();
  setPageStateSpy.mockClear();
  panelProps.received.length = 0;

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

function panel(testid: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-testid="${testid}"]`);
}

// The panel stubs carry `<testid>-jump` and `<testid>-close` buttons, so the
// affordance inside the panel is reached through the panel itself.
function panelButton(testid: string, kind: 'jump' | 'close'): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-testid="${testid}-${kind}"]`);
}

function threadPanel(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[data-testid="thread"]');
}

function dispatchClick(element: Element | null): void {
  if (element === null) throw new Error('click target not found');
  element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
}

const roomA = '!a:example.org';
const roomB = '!b:example.org';
const roomC = '!c:example.org';
const roomD = '!d:example.org';

async function waitForPanel(testid: string): Promise<void> {
  await vi.waitFor(async () => {
    await tick();
    expect(panel(testid)).not.toBeNull();
  });
}

test('the attachments button opens and closes the attachments panel', async () => {
  const mergeId = mergedRooms.createMerge('Jane Doe', [roomA, roomB], roomA);
  roomsFixture.rooms = [
    room({ room_id: roomA, name: 'Telegram', encrypted: false }),
    room({ room_id: roomB, name: 'Discord', encrypted: true }),
  ];
  activeMergedTimelineMock.mockReturnValue(fakeActive(olderFeed()));

  const instance = mount(MergedRoomPageHarness, { target: document.body, props: { mergeId } });
  viewport();
  await tick();
  await runAnimationFrames();

  // A press of the header button opens the panel...
  const toggle = document.querySelector('.attachments-button');
  expect(toggle).not.toBeNull();
  dispatchClick(toggle);
  await tick();
  await runAnimationFrames();
  expect(panel('attachments-panel')).not.toBeNull();
  expect(toggle).toHaveAttribute('aria-pressed', 'true');

  // ...closing through the panel's own affordance lets the button reopen it,
  // and a second press on the button itself closes the reopened panel.
  dispatchClick(panelButton('attachments-panel', 'close'));
  await tick();
  await runAnimationFrames();
  expect(panel('attachments-panel')).toBeNull();

  dispatchClick(toggle);
  await tick();
  await runAnimationFrames();
  expect(panel('attachments-panel')).not.toBeNull();

  dispatchClick(toggle);
  await tick();
  await runAnimationFrames();
  expect(panel('attachments-panel')).toBeNull();
  expect(toggle).toHaveAttribute('aria-pressed', 'false');

  await unmount(instance);
});

test('the pins button opens and closes the pins panel, and the two panels swap', async () => {
  const mergeId = mergedRooms.createMerge('Jane Doe', [roomA, roomB], roomA);
  roomsFixture.rooms = [
    room({ room_id: roomA, name: 'Telegram', encrypted: false }),
    room({ room_id: roomB, name: 'Discord', encrypted: true }),
  ];
  activeMergedTimelineMock.mockReturnValue(fakeActive(olderFeed()));

  const instance = mount(MergedRoomPageHarness, { target: document.body, props: { mergeId } });
  viewport();
  await tick();
  await runAnimationFrames();

  const attachmentsButton = document.querySelector('.attachments-button');
  const pinsButton = document.querySelector('.pins-button');
  expect(pinsButton).not.toBeNull();

  // Opening the attachments panel first, then the pins panel: the pinned panel
  // replaces the open one instead of stacking next to it.
  dispatchClick(attachmentsButton);
  await tick();
  await runAnimationFrames();
  expect(panel('attachments-panel')).not.toBeNull();

  dispatchClick(pinsButton);
  await tick();
  await runAnimationFrames();
  expect(panel('attachments-panel')).toBeNull();
  expect(panel('pins-panel')).not.toBeNull();
  expect(pinsButton).toHaveAttribute('aria-pressed', 'true');

  // A second press on the pins button closes it, and reopening through the
  // pins button shows the swap works in the other direction too.
  dispatchClick(pinsButton);
  await tick();
  await runAnimationFrames();
  expect(panel('pins-panel')).toBeNull();

  dispatchClick(pinsButton);
  await tick();
  await runAnimationFrames();
  expect(panel('pins-panel')).not.toBeNull();
  dispatchClick(attachmentsButton);
  await tick();
  await runAnimationFrames();
  expect(panel('pins-panel')).toBeNull();
  expect(panel('attachments-panel')).not.toBeNull();

  await unmount(instance);
});

test('opening a thread closes the open attachments panel', async () => {
  const mergeId = mergedRooms.createMerge('Jane Doe', [roomA, roomB], roomA);
  roomsFixture.rooms = [
    room({ room_id: roomA, name: 'Telegram', encrypted: false }),
    room({ room_id: roomB, name: 'Discord', encrypted: true }),
  ];
  activeMergedTimelineMock.mockReturnValue(fakeActive(threadFeed(roomB)));

  const instance = mount(MergedRoomPageHarness, { target: document.body, props: { mergeId } });
  viewport();
  await tick();
  await runAnimationFrames();

  dispatchClick(document.querySelector('.attachments-button'));
  await tick();
  await runAnimationFrames();
  expect(panel('attachments-panel')).not.toBeNull();

  // The ThreadSummary chip on the reply row opens its thread; the thread and
  // the side panels share one side of the page, so the panel leaves.
  dispatchClick(document.querySelector('.thread-summary'));
  await tick();
  await runAnimationFrames();

  expect(threadPanel()).not.toBeNull();
  expect(panel('attachments-panel')).toBeNull();

  await unmount(instance);
});

test('opening a thread closes the open pins panel', async () => {
  const mergeId = mergedRooms.createMerge('Jane Doe', [roomA, roomB], roomA);
  roomsFixture.rooms = [
    room({ room_id: roomA, name: 'Telegram', encrypted: false }),
    room({ room_id: roomB, name: 'Discord', encrypted: true }),
  ];
  activeMergedTimelineMock.mockReturnValue(fakeActive(threadFeed(roomB)));

  const instance = mount(MergedRoomPageHarness, { target: document.body, props: { mergeId } });
  viewport();
  await tick();
  await runAnimationFrames();

  dispatchClick(document.querySelector('.pins-button'));
  await tick();
  await runAnimationFrames();
  expect(panel('pins-panel')).not.toBeNull();

  dispatchClick(document.querySelector('.thread-summary'));
  await tick();
  await runAnimationFrames();

  expect(threadPanel()).not.toBeNull();
  expect(panel('pins-panel')).toBeNull();

  await unmount(instance);
});

test('switching to another merge closes the open panels', async () => {
  const merge1 = mergedRooms.createMerge('Jane Doe', [roomA, roomB], roomA);
  const merge2 = mergedRooms.createMerge('Other', [roomC, roomD], roomC);
  roomsFixture.rooms = [
    room({ room_id: roomA, name: 'Telegram', encrypted: false }),
    room({ room_id: roomB, name: 'Discord', encrypted: true }),
    room({ room_id: roomC, name: 'Slack', encrypted: false }),
    room({ room_id: roomD, name: 'Zulip', encrypted: false }),
  ];
  activeMergedTimelineMock.mockReturnValue(fakeActive(olderFeed()));

  // One page instance for both merges, so the mergeId change runs the
  // page's merge-switch effect instead of a fresh mount.
  const instance = mount(MergedRoomPageSwitchHarness, {
    target: document.body,
    props: { initialMergeId: merge1 },
  }) as { switchTo(id: string): void };
  viewport();
  await tick();
  await runAnimationFrames();

  dispatchClick(document.querySelector('.attachments-button'));
  await tick();
  await runAnimationFrames();
  expect(panel('attachments-panel')).not.toBeNull();

  instance.switchTo(merge2);
  await tick();
  await runAnimationFrames();

  // The second merge is a live merge, so the panels are gone by the page
  // closing them on the merge change, not by losing its merge.
  expect(panel('attachments-panel')).toBeNull();
  expect(panel('pins-panel')).toBeNull();

  await unmount(instance);
});

test('jumping to an attachment posted in a thread of child B opens that thread in child B', async () => {
  const mergeId = mergedRooms.createMerge('Jane Doe', [roomA, roomB], roomA);
  roomsFixture.rooms = [
    room({ room_id: roomA, name: 'Telegram', encrypted: false }),
    room({ room_id: roomB, name: 'Discord', encrypted: true }),
  ];
  const feed = olderFeed();
  activeMergedTimelineMock.mockReturnValue(fakeActive(feed));
  jumpFixture.source =
    '{"type":"m.stage","content":{"m.relates_to":{"rel_type":"m.thread","event_id":"$r1:example.org"}}}';

  const instance = mount(MergedRoomPageHarness, { target: document.body, props: { mergeId } });
  viewport();
  await tick();
  await runAnimationFrames();

  // The attachment list offers the event from child B, where it was posted in
  // a thread of $r1:example.org. The jump reads that event's own source in
  // child B first, so the thread opens over child B instead of paging.
  dispatchClick(document.querySelector('.attachments-button'));
  await waitForPanel('attachments-panel');
  feed.paginateBackward.mockClear();
  dispatchClick(panelButton('attachments-panel', 'jump'));

  await vi.waitFor(() => {
    expect(threadPanel()).not.toBeNull();
  });
  await tick();
  await runAnimationFrames();

  expect(coreStub.rpc.timeline.eventSource).toHaveBeenCalledWith({
    room_id: roomB,
    event_id: '$img:example.org',
    include_original: false,
  });
  const thread = threadPanel();
  expect(thread?.dataset.roomId).toBe(roomB);
  expect(thread?.dataset.rootEventId).toBe('$r1:example.org');
  expect(thread?.dataset.focus).toBe('$img:example.org');
  // A thread-posted attachment is not in the merged feed, so the jump leaves
  // the thread open on its root instead of paging the feed back toward it.
  expect(feed.paginateBackward).not.toHaveBeenCalled();
  // The thread replaced the panel on the side of the page the panels use.
  expect(panel('attachments-panel')).toBeNull();

  await unmount(instance);
});

test('jumping to a plain older attachment pages the merged feed back to it', async () => {
  const mergeId = mergedRooms.createMerge('Jane Doe', [roomA, roomB], roomA);
  roomsFixture.rooms = [
    room({ room_id: roomA, name: 'Telegram', encrypted: false }),
    room({ room_id: roomB, name: 'Discord', encrypted: true }),
  ];
  const feed = olderFeed();
  // The event source answers without a thread relation, so the jump keeps the
  // paging path: `paginateBackward` loads the older event into the feed.
  feed.paginateBackward = vi.fn(() => {
    const attachment = messageItem('img:example.org');
    feed.items.push(attachment);
    feed.itemRoomIds.set(attachment, roomB);
    return Promise.resolve(true);
  });
  activeMergedTimelineMock.mockReturnValue(fakeActive(feed));

  const instance = mount(MergedRoomPageHarness, { target: document.body, props: { mergeId } });
  viewport();
  await tick();
  await runAnimationFrames();

  dispatchClick(document.querySelector('.attachments-button'));
  await waitForPanel('attachments-panel');
  feed.paginateBackward.mockClear();
  dispatchClick(panelButton('attachments-panel', 'jump'));

  await vi.waitFor(() => {
    expect(feed.paginateBackward).toHaveBeenCalledWith(25);
  });
  // Paging stops once the event is loaded: the search ends with the event in
  // the feed rather than paging forever or stopping empty-handed.
  await vi.waitFor(() => {
    expect(feed.items.map((item) => item.event_id)).toContain('$img:example.org');
  });
  expect(coreStub.rpc.timeline.eventSource).toHaveBeenCalledWith({
    room_id: roomB,
    event_id: '$img:example.org',
    include_original: false,
  });
  expect(threadPanel()).toBeNull();

  await unmount(instance);
});
