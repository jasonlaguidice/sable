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
  labelFor(roomId: string): string {
    const room = this.byId(roomId);
    return room ? room.display_name : roomId;
  },
  typing: {} as Record<string, string[]>,
  typingUserIds(roomId: string): readonly string[] {
    return this.typing[roomId] ?? [];
  },
}));

// Records one entry per panel render so tests can read the latest props
// (children with their display names, or the thread a list click addressed)
// without reaching through the stub DOM.
const panelProps = vi.hoisted(() => ({
  received: [] as {
    testid: string;
    childRoomIds: readonly string[];
    onJump: (eventId: string, roomId: string | undefined) => void;
    onClose: () => void;
  }[],
}));

const listProps = vi.hoisted(() => ({
  received: [] as { children: readonly { roomId: string; name: string }[] }[],
}));

const threadProps = vi.hoisted(() => ({
  received: [] as ThreadStubProps[],
}));

interface ThreadStubProps {
  roomId: string;
  rootEventId: string;
  focusEventId?: string | null;
  onClose: () => void;
}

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
// above with unwrapped arguments; `eventSource` answers generically because no
// test here drives the attachment-jump lookup.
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
        source: '{"type":"m.room.message","content":{"msgtype":"m.text","body":"older"}}',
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
// the DOM and carries a close button wired to `onClose`, so the page's
// single-side rule stays assertable on the DOM.
function panelStub(testid: string) {
  return (anchor: Comment, props: PanelStubProps) => {
    const element = document.createElement('div');
    element.dataset.testid = testid;
    const close = document.createElement('button');
    close.dataset.testid = `${testid}-close`;
    close.addEventListener('click', () => {
      props.onClose();
    });
    element.append(close);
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

interface ThreadsListStubProps {
  children: readonly { roomId: string; name: string }[];
  membersFor: (roomId: string) => readonly MemberView[];
  onOpenThread: (roomId: string, rootEventId: string) => void;
  modal?: boolean;
  onClose: () => void;
}

// The threads list is a stand-in: it records the children it renders, offers
// a button that opens child B's `$root` thread the way the real list's
// ThreadList rows do, and a close button wired to `onClose`.
function threadsListStub(anchor: Comment, props: ThreadsListStubProps) {
  const element = document.createElement('div');
  element.dataset.testid = 'threads-list';
  const open = document.createElement('button');
  open.dataset.testid = 'threads-list-open';
  open.addEventListener('click', () => {
    props.onOpenThread('!b', '$root');
  });
  const close = document.createElement('button');
  close.dataset.testid = 'threads-list-close';
  close.addEventListener('click', () => {
    props.onClose();
  });
  element.append(open, close);
  anchor.before(element);
  listProps.received.push({ children: props.children });
  $effect.pre(() => () => {
    element.remove();
  });
  return { element };
}

vi.mock('./MergedAttachmentsPanel.svelte', () => ({
  default: panelStub('attachments-panel'),
}));
vi.mock('./MergedPinsPanel.svelte', () => ({
  default: panelStub('pins-panel'),
}));
vi.mock('./MergedThreadsPanel.svelte', () => ({
  default: threadsListStub,
}));

// The thread panel's ThreadView boundary is a stand-in mirroring its props
// onto the DOM, so the page-level wiring (which child room and root the
// threads list addressed) stays assertable. Its own behaviour is covered
// elsewhere.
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
    threadProps.received.push(props);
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

// A feed with one older text message in child A, so the merged column has a
// feed to render while the threads list and thread panel are exercised.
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
  panelProps.received.length = 0;
  listProps.received.length = 0;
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

function panel(testid: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-testid="${testid}"]`);
}

// The panel stubs carry `<testid>-open` and `<testid>-close` buttons, so the
// affordance inside the panel is reached through the panel itself.
function panelButton(testid: string, kind: 'open' | 'close'): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-testid="${testid}-${kind}"]`);
}

function threadPanel(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[data-testid="thread"]');
}

function dispatchClick(element: Element | null): void {
  if (element === null) throw new Error('click target not found');
  element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
}

// The child rooms keep their bare ids so the threads-list stub can hand the
// page `onOpenThread('!b','$root')` the way its real ThreadList rows do.
const roomA = '!a';
const roomB = '!b';
const roomC = '!c';
const roomD = '!d';

async function settle(): Promise<void> {
  await tick();
  await runAnimationFrames();
}

test('the threads button opens and closes the threads list with the merge children', async () => {
  const mergeId = mergedRooms.createMerge('Jane Doe', [roomA, roomB], roomA);
  roomsFixture.rooms = [
    room({ room_id: roomA, name: 'Telegram', encrypted: false }),
    room({ room_id: roomB, name: 'Discord', encrypted: true }),
  ];
  activeMergedTimelineMock.mockReturnValue(fakeActive(olderFeed()));

  const instance = mount(MergedRoomPageHarness, { target: document.body, props: { mergeId } });
  viewport();
  await settle();

  // A press of the header button opens the list, which arrives with one
  // section per child room, named after the child's display name...
  const toggle = document.querySelector('.threads-button');
  expect(toggle).not.toBeNull();
  dispatchClick(toggle);
  await settle();
  expect(panel('threads-list')).not.toBeNull();
  expect(toggle).toHaveAttribute('aria-pressed', 'true');
  expect(listProps.received.at(-1)?.children).toEqual([
    { roomId: roomA, name: 'Telegram' },
    { roomId: roomB, name: 'Discord' },
  ]);

  // ...closing through the list's own affordance lets the button reopen it,
  // and a second press on the button itself closes the reopened list.
  dispatchClick(panelButton('threads-list', 'close'));
  await settle();
  expect(panel('threads-list')).toBeNull();

  dispatchClick(toggle);
  await settle();
  expect(panel('threads-list')).not.toBeNull();

  dispatchClick(toggle);
  await settle();
  expect(panel('threads-list')).toBeNull();
  expect(toggle).toHaveAttribute('aria-pressed', 'false');

  await unmount(instance);
});

test('the threads list and the attachments and pins panels swap places', async () => {
  const mergeId = mergedRooms.createMerge('Jane Doe', [roomA, roomB], roomA);
  roomsFixture.rooms = [
    room({ room_id: roomA, name: 'Telegram', encrypted: false }),
    { ...room({ room_id: roomB, name: 'Discord', encrypted: true }), display_name: 'Discord' },
  ];
  activeMergedTimelineMock.mockReturnValue(fakeActive(olderFeed()));

  const instance = mount(MergedRoomPageHarness, { target: document.body, props: { mergeId } });
  viewport();
  await settle();

  const threadsButton = document.querySelector('.threads-button');
  const attachmentsButton = document.querySelector('.attachments-button');
  const pinsButton = document.querySelector('.pins-button');
  expect(threadsButton).not.toBeNull();

  // An open attachments panel leaves when the threads button opens the list.
  dispatchClick(attachmentsButton);
  await settle();
  expect(panel('attachments-panel')).not.toBeNull();

  dispatchClick(threadsButton);
  await settle();
  expect(panel('attachments-panel')).toBeNull();
  expect(panel('threads-list')).not.toBeNull();

  // An open list leaves when the pins button opens the pins panel...
  dispatchClick(pinsButton);
  await settle();
  expect(panel('threads-list')).toBeNull();
  expect(panel('pins-panel')).not.toBeNull();

  // ...and an open pins panel leaves when the threads button reopens the list.
  dispatchClick(threadsButton);
  await settle();
  expect(panel('pins-panel')).toBeNull();
  expect(panel('threads-list')).not.toBeNull();

  await unmount(instance);
});

test('opening a thread from the list opens that child B thread and closes the list', async () => {
  const mergeId = mergedRooms.createMerge('Jane Doe', [roomA, roomB], roomA);
  roomsFixture.rooms = [
    room({ room_id: roomA, name: 'Telegram', encrypted: false }),
    { ...room({ room_id: roomB, name: 'Discord', encrypted: true }), display_name: 'Discord' },
  ];
  // The feed does not carry $root at all: the list addresses the thread by
  // child room and root, and the page must open it without a feed lookup.
  activeMergedTimelineMock.mockReturnValue(fakeActive(olderFeed()));

  const instance = mount(MergedRoomPageHarness, { target: document.body, props: { mergeId } });
  viewport();
  await settle();

  dispatchClick(document.querySelector('.threads-button'));
  await settle();
  expect(panel('threads-list')).not.toBeNull();

  dispatchClick(panelButton('threads-list', 'open'));
  await settle();

  // The thread panel renders for child B's `$root` thread, and the list has
  // been replaced by it.
  const thread = threadPanel();
  expect(thread).not.toBeNull();
  expect(thread?.dataset.roomId).toBe(roomB);
  expect(thread?.dataset.rootEventId).toBe('$root');
  expect(panel('threads-list')).toBeNull();
  expect(listProps.received.at(-1)?.children).toHaveLength(2);

  await unmount(instance);
});

test('switching to another merge closes the open threads list', async () => {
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
  await settle();

  dispatchClick(document.querySelector('.threads-button'));
  await settle();
  expect(panel('threads-list')).not.toBeNull();

  instance.switchTo(merge2);
  await settle();

  // The second merge is a live merge, so the list is gone by the page
  // closing it on the merge change, not by losing its merge.
  expect(panel('threads-list')).toBeNull();

  await unmount(instance);
});
