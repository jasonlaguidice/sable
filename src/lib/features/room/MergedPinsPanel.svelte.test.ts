// @vitest-environment happy-dom

import { fireEvent, render } from '@testing-library/svelte';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import type { MemberView, RoomPermissionsView, TimelineItemView } from '#src/generated/protocol';
import { createCoreStub, type CoreStub } from '#lib/core/__mocks__/context.js';
import { timelineItem } from '#lib/features/room/timeline/test-items.js';

interface PinItemStubProps {
  roomId: string;
  eventId: string;
  item: TimelineItemView | null;
  members: readonly MemberView[];
  canPin: boolean;
  fresh: boolean;
  settled: boolean;
  onJump: (eventId: string) => void;
  onUnpin: (eventId: string) => void;
  onOpenMedia: (eventId: string) => void;
}

const fixtures = vi.hoisted(() => ({
  core: null as unknown,
  pinned: new Map<string, string[]>(),
  items: new Map<string, TimelineItemView[]>(),
  eventItems: {
    peek: () => null,
    put: () => {},
  },
}));

vi.mock('#lib/core/context.js', () => ({
  useCoreClient: () => fixtures.core,
}));

vi.mock('./messages/event-items.svelte.js', () => ({
  useEventItems: () => fixtures.eventItems,
}));

vi.mock('./RoomPinItem.svelte', () => ({
  default: (anchor: Comment, props: PinItemStubProps) => {
    const element = document.createElement('div');
    element.dataset.testid = 'pin';
    element.dataset.roomId = props.roomId;
    element.dataset.eventId = props.eventId;
    const jump = document.createElement('button');
    jump.dataset.testid = 'pin-jump';
    jump.addEventListener('click', () => {
      props.onJump(props.eventId);
    });
    const unpin = document.createElement('button');
    unpin.dataset.testid = 'pin-unpin';
    unpin.addEventListener('click', () => {
      props.onUnpin(props.eventId);
    });
    element.append(jump, unpin);
    anchor.before(element);
    return { element };
  },
}));

import MergedPinsPanel from './MergedPinsPanel.svelte';

const roomA = '!a:example.org';
const roomB = '!b:example.org';

const expectedOrder = [
  `${roomB}/$b-new`,
  `${roomA}/$a-new`,
  `${roomA}/$a-old`,
  `${roomB}/$b-old`,
  `${roomA}/$a-ghost`,
  `${roomB}/$b-ghost`,
];

function permissions(overrides: Partial<RoomPermissionsView> = {}): RoomPermissionsView {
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
    can_pin: true,
    can_change_join_rule: false,
    can_change_power_levels: false,
    can_manage_children: false,
    ...overrides,
  };
}

let core: CoreStub;

beforeEach(() => {
  fixtures.pinned.clear();
  fixtures.items.clear();
  fixtures.pinned.set(roomA, ['$a-old', '$a-new', '$a-ghost']);
  fixtures.pinned.set(roomB, ['$b-old', '$b-new', '$b-ghost']);
  fixtures.items.set(roomA, [
    timelineItem('a-old', 'pinned a old', { eventId: '$a-old', timestamp: 200 }),
    timelineItem('a-new', 'pinned a new', { eventId: '$a-new', timestamp: 500 }),
  ]);
  fixtures.items.set(roomB, [
    timelineItem('b-old', 'pinned b old', { eventId: '$b-old', timestamp: 100 }),
    timelineItem('b-new', 'pinned b new', { eventId: '$b-new', timestamp: 700 }),
  ]);
  core = createCoreStub({
    rpc: {
      members: {
        permissions: vi.fn(() => Promise.resolve(permissions())),
      },
      timeline: {
        pinnedEvents: vi.fn((request: { room_id: string }) =>
          Promise.resolve(fixtures.pinned.get(request.room_id) ?? [])
        ),
        markPinsSeen: vi.fn((request: { room_id: string; pinned_ids: string[] }) =>
          Promise.resolve({ pinned_ids: [...request.pinned_ids], fresh_ids: [], unread: 0 })
        ),
        eventItems: vi.fn((request: { room_id: string; event_ids: string[] }) =>
          Promise.resolve(
            (fixtures.items.get(request.room_id) ?? []).filter(
              (item) => item.event_id !== null && request.event_ids.includes(item.event_id)
            )
          )
        ),
        setPinned: vi.fn(() => Promise.resolve<string[]>([])),
      },
    },
  });
  fixtures.core = core;
});

afterEach(() => {
  vi.restoreAllMocks();
});

function mount(props?: {
  onJump?: (eventId: string, roomId: string) => void;
  onClose?: () => void;
}) {
  return render(MergedPinsPanel, {
    props: {
      childRoomIds: [roomA, roomB],
      membersFor: () => [],
      onJump: () => {},
      onClose: () => {},
      ...props,
    },
  });
}

function pinnedIds(container: HTMLElement): string[] {
  return [...container.querySelectorAll<HTMLElement>('[data-testid="pin"]')].map(
    (element) => `${element.dataset.roomId}/${element.dataset.eventId}`
  );
}

function pinnedButton(container: HTMLElement, roomId: string, eventId: string, testid: string) {
  const row = [...container.querySelectorAll<HTMLElement>('[data-testid="pin"]')].find(
    (element) => element.dataset.roomId === roomId && element.dataset.eventId === eventId
  );
  if (!row) throw new Error(`pin row for ${eventId} not rendered`);
  const button = row.querySelector<HTMLElement>(`[data-testid="${testid}"]`);
  if (!button) throw new Error(`button ${testid} not rendered`);
  return button;
}

test('lists pinned events of both children newest first with ghosts last', async () => {
  const { container } = mount();

  await vi.waitFor(() => {
    expect(pinnedIds(container)).toEqual(expectedOrder);
  });
});

test('unpin calls the child room that holds the pinned event', async () => {
  const { container } = mount();

  await vi.waitFor(() => {
    expect(pinnedIds(container)).toEqual(expectedOrder);
  });

  const unpin = pinnedButton(container, roomB, '$b-old', 'pin-unpin');
  await fireEvent.click(unpin);

  await vi.waitFor(() => {
    expect(core.rpc.timeline.setPinned).toHaveBeenCalledWith({
      room_id: roomB,
      event_id: '$b-old',
      pinned: false,
    });
  });
  expect(core.rpc.timeline.setPinned).toHaveBeenCalledTimes(1);
  await vi.waitFor(() => {
    expect(pinnedIds(container)).toHaveLength(5);
  });
  expect(pinnedIds(container)).not.toContain(`${roomB}/$b-old`);
});

test('jump closes the panel and passes the event with its child room', async () => {
  const order: string[] = [];
  const onJump = vi.fn((eventId: string, roomId: string) => {
    order.push(`jump ${eventId} ${roomId}`);
  });
  const onClose = vi.fn(() => {
    order.push('close');
  });
  const { container } = mount({ onJump, onClose });

  await vi.waitFor(() => {
    expect(pinnedIds(container)).toEqual(expectedOrder);
  });

  await fireEvent.click(pinnedButton(container, roomA, '$a-old', 'pin-jump'));

  expect(onJump).toHaveBeenCalledWith('$a-old', roomA);
  expect(order).toEqual(['close', 'jump $a-old !a:example.org']);
});
