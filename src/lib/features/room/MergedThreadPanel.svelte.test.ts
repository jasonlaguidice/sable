// @vitest-environment happy-dom

import { render } from '@testing-library/svelte';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import type { MemberView, RoomPermissionsView, TimelineItemView } from '#src/generated/protocol';
import { createCoreStub, type CoreStub } from '#lib/core/__mocks__/context.js';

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

const fixtures = vi.hoisted(() => ({
  core: null as unknown,
  rooms: new Map<string, { display_name: string; encrypted: boolean | null }>(),
  received: [] as unknown[],
}));

vi.mock('#lib/core/context.js', () => ({ useCoreClient: () => fixtures.core }));
vi.mock('#lib/rooms/room-list.svelte.js', () => ({
  useRoomList: () => ({ byId: (roomId: string) => fixtures.rooms.get(roomId) }),
}));
vi.mock('./conversation/ThreadView.svelte', () => ({
  default: (anchor: Comment, props: ThreadStubProps) => {
    const element = document.createElement('div');
    element.dataset.testid = 'thread';
    anchor.before(element);
    fixtures.received.push(props);
    // Pre-effects belong to the enclosing branch, so they stop when the branch is replaced.
    $effect.pre(() => () => {
      element.remove();
    });
    $effect.pre(() => {
      element.dataset.roomId = props.roomId;
      element.dataset.rootEventId = props.rootEventId;
      element.dataset.roomName = String(props.roomName);
      element.dataset.encrypted = String(props.encrypted);
      element.dataset.readOnly = String(props.readOnly);
      element.dataset.canRedactOwn = String(props.canRedactOwn);
      element.dataset.canRedactOthers = String(props.canRedactOthers);
      element.dataset.canReact = String(props.canReact);
      element.dataset.canPin = String(props.canPin);
    });
    return { element };
  },
}));

import MergedThreadPanel from './MergedThreadPanel.svelte';

const roomA = '!a:example.org';
const roomB = '!b:example.org';

function permissions(overrides: Partial<RoomPermissionsView>): RoomPermissionsView {
  return {
    own_power_level: 0,
    can_post: true,
    can_react: true,
    can_redact_own: true,
    can_redact_others: false,
    can_invite: false,
    can_kick: false,
    can_ban: false,
    can_change_settings: false,
    can_pin: false,
    can_change_join_rule: false,
    can_change_power_levels: false,
    can_manage_children: false,
    ...overrides,
  };
}

let core: CoreStub;
let permissionsFor: Map<string, RoomPermissionsView>;

beforeEach(() => {
  permissionsFor = new Map([
    [roomA, permissions({ can_post: true, can_redact_others: true })],
    [roomB, permissions({ can_post: false, can_redact_others: false })],
  ]);
  core = createCoreStub({
    rpc: {
      members: {
        permissions: vi.fn(({ room_id }: { room_id: string }) => {
          const view = permissionsFor.get(room_id);
          return view ? Promise.resolve(view) : Promise.reject(new Error('no such room'));
        }),
      },
    },
  });
  fixtures.core = core;
  fixtures.rooms.clear();
  fixtures.rooms.set(roomA, { display_name: 'Alice (bridge)', encrypted: false });
  fixtures.rooms.set(roomB, { display_name: 'Alice (native)', encrypted: true });
  fixtures.received.length = 0;
});

afterEach(() => {
  vi.restoreAllMocks();
});

function mount(props: { roomId: string; rootEventId?: string }) {
  return render(MergedThreadPanel, {
    props: { rootEventId: '$root', members: [], onClose: () => {}, ...props },
  });
}

function thread(container: HTMLElement): HTMLElement {
  const element = container.querySelector<HTMLElement>('[data-testid="thread"]');
  if (!element) throw new Error('thread view not rendered');
  return element;
}

test('passes the child room name and encryption state from the room list', async () => {
  const first = mount({ roomId: roomA });
  await vi.waitFor(() => {
    expect(thread(first.container).dataset.roomName).toBe('Alice (bridge)');
  });
  expect(thread(first.container).dataset.encrypted).toBe('false');
  first.unmount();

  const second = mount({ roomId: roomB });
  await vi.waitFor(() => {
    expect(thread(second.container).dataset.roomName).toBe('Alice (native)');
  });
  expect(thread(second.container).dataset.encrypted).toBe('true');
});

test('falls back to the room id and unknown encryption for a room the list does not hold', async () => {
  const { container } = mount({ roomId: '!unlisted:example.org' });
  await vi.waitFor(() => {
    expect(thread(container).dataset.roomId).toBe('!unlisted:example.org');
  });
  expect(thread(container).dataset.roomName).toBe('!unlisted:example.org');
  expect(thread(container).dataset.encrypted).toBe('null');
});

test('a thread in room A takes room A permissions', async () => {
  const { container } = mount({ roomId: roomA });
  await vi.waitFor(() => {
    expect(thread(container).dataset.canRedactOthers).toBe('true');
  });
  expect(thread(container).dataset.readOnly).toBe('false');
});

test('a thread in room B takes room B permissions, not room A', async () => {
  const { container } = mount({ roomId: roomB });
  await vi.waitFor(() => {
    expect(thread(container).dataset.readOnly).toBe('true');
  });
  expect(thread(container).dataset.canRedactOthers).toBe('false');
});

test('permissions are requested for the thread room id', async () => {
  mount({ roomId: roomB });
  await vi.waitFor(() => {
    expect(core.rpc.members.permissions).toHaveBeenCalledWith({ room_id: roomB });
  });
  expect(core.rpc.members.permissions).not.toHaveBeenCalledWith({ room_id: roomA });
});

test('the defaults apply before permissions load', async () => {
  const pending = Promise.withResolvers<RoomPermissionsView>();
  core.rpc.members.permissions.mockImplementation(() => pending.promise);
  const { container } = mount({ roomId: roomB });
  await vi.waitFor(() => {
    expect(core.rpc.members.permissions).toHaveBeenCalled();
  });

  const element = thread(container);
  expect(element.dataset.readOnly).toBe('false');
  expect(element.dataset.canRedactOthers).toBe('false');
  expect(element.dataset.canRedactOwn).toBe('true');
  expect(element.dataset.canReact).toBe('true');
  expect(element.dataset.canPin).toBe('false');

  pending.resolve(permissions({ can_post: false, can_pin: true }));
  await vi.waitFor(() => {
    expect(thread(container).dataset.readOnly).toBe('true');
  });
  expect(thread(container).dataset.canPin).toBe('true');
});

test('a failed permissions load keeps the defaults and logs a debug line', async () => {
  const debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
  const failure = new Error('offline');
  core.rpc.members.permissions.mockImplementation(() => Promise.reject(failure));
  const { container } = mount({ roomId: roomA });

  await vi.waitFor(() => {
    expect(debug).toHaveBeenCalledWith('[sable merged thread] permissions unavailable', failure);
  });
  expect(thread(container).dataset.readOnly).toBe('false');
});

test('changing the room id loads and applies the new room permissions', async () => {
  const { container, rerender } = mount({ roomId: roomA });
  await vi.waitFor(() => {
    expect(thread(container).dataset.canRedactOthers).toBe('true');
  });
  expect(thread(container).dataset.readOnly).toBe('false');

  await rerender({ roomId: roomB });

  await vi.waitFor(() => {
    expect(core.rpc.members.permissions).toHaveBeenCalledWith({ room_id: roomB });
  });
  await vi.waitFor(() => {
    expect(thread(container).dataset.readOnly).toBe('true');
  });
  expect(thread(container).dataset.roomId).toBe(roomB);
  expect(thread(container).dataset.roomName).toBe('Alice (native)');
  expect(thread(container).dataset.canRedactOthers).toBe('false');
});

test('forwards the thread target, members and handlers to the thread view', async () => {
  const members: MemberView[] = [];
  const onClose = vi.fn();
  const onRead = vi.fn();
  const onSenderProfile = vi.fn();
  const onMatrixLink = vi.fn();
  const onCopyLink = vi.fn();
  const { container } = render(MergedThreadPanel, {
    props: {
      roomId: roomA,
      rootEventId: '$root',
      focusEventId: '$focus',
      sidePanel: true,
      members,
      onClose,
      onRead,
      onSenderProfile,
      onMatrixLink,
      onCopyLink,
    },
  });
  await vi.waitFor(() => {
    expect(thread(container).dataset.rootEventId).toBe('$root');
  });

  expect(fixtures.received).toHaveLength(1);
  expect(fixtures.received[0]).toMatchObject({
    roomId: roomA,
    rootEventId: '$root',
    focusEventId: '$focus',
    sidePanel: true,
    members,
    onClose,
    onRead,
    onSenderProfile,
    onMatrixLink,
    onCopyLink,
  });
});
