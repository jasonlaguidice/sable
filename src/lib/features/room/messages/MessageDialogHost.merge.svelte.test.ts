// @vitest-environment happy-dom

import { screen, within } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import { beforeEach, expect, test, vi } from 'vitest';

import type { MemberView, TimelineItemView } from '#src/generated/protocol';
import { renderWithTooltips } from '#lib/test-support/render-with-tooltips.js';
import { timelineItem } from '#lib/features/room/timeline/test-items.js';
import { memberView, roomView } from '#lib/test-support/room-views.js';
import { i18n } from '#lib/i18n.js';

vi.mock('$app/state', () => import('#lib/test-support/app-state.js'));
vi.mock('#lib/platform/overlay-back.svelte.js', () => ({
  holdOverlayBack: () => {},
  afterOverlayPops: () => Promise.resolve(),
}));

const rpcStub = vi.hoisted(() => ({
  messages: {
    report: vi.fn(() => Promise.resolve(null)),
    forward: vi.fn(() => Promise.resolve(null)),
    edit: vi.fn(() => Promise.resolve(null)),
    redactReaction: vi.fn(() => Promise.resolve(null)),
    reactionEventIds: vi.fn(() => Promise.resolve([])),
  },
  packs: {
    list: vi.fn(() => Promise.resolve({ packs: [], complete: true })),
    listAll: vi.fn(() => Promise.resolve({ packs: [], complete: true })),
  },
}));

vi.mock('#lib/core/context.js', () => ({
  useCoreClient: () => ({
    rpc: rpcStub,
    session: null,
    subscribeEvents: () => () => {},
    cachedUserProfile: vi.fn(() => null),
    userProfile: () => new Promise<never>(() => {}),
    onProfileChanged: () => () => {},
    memberPreviews: { get: () => null },
  }),
}));

vi.mock('#lib/personas/personas.svelte.js', () => ({
  usePersonaStore: () => ({
    personas: [],
    load: () => Promise.resolve(),
    selectionFor: () => null,
    associationFor: () => undefined,
  }),
}));

const roomListStub = vi.hoisted(() => ({
  rooms: [] as { display_name: string; room_id: string }[],
  roomSpaces: () => null,
}));

vi.mock('#lib/rooms/room-list.svelte.js', () => ({
  useRoomList: () => roomListStub,
  findRoomByPathId: () => undefined,
}));

vi.mock('#lib/rooms/presence.svelte.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('#lib/rooms/presence.svelte.js')>()),
  usePresenceStore: () => ({ get: () => null, peek: () => null }),
}));

import MessageDialogHost from './MessageDialogHost.svelte';
import { MessageDialogs } from './message-dialogs.svelte.js';

const childA = '!child-a:example.org';
const childB = '!child-b:example.org';

/** The resolvers a merged feed hands its host: each event lives in one child room. */
function childRoomOf(item: TimelineItemView): string | undefined {
  if (item.event_id === '$a') return childA;
  if (item.event_id === '$b') return childB;
  return undefined;
}

function childMembers(roomId: string | undefined): readonly MemberView[] {
  return roomId === childA
    ? [memberView({ user_id: '@alice:example.org', display_name: 'Alice' })]
    : [];
}

function mountHost(props: {
  items: TimelineItemView[];
  dialogs: MessageDialogs;
  roomId?: string;
  roomOf?: (item: TimelineItemView) => string | undefined;
  members?: readonly MemberView[];
  membersFor?: (roomId: string) => readonly MemberView[];
}) {
  const events = {
    get: (eventId: string) => props.items.find((item) => item.event_id === eventId) ?? null,
  };
  return renderWithTooltips(MessageDialogHost, {
    dialogs: props.dialogs,
    events,
    roomId: props.roomId,
    members: props.members ?? [],
    roomOf: props.roomOf,
    membersFor: props.membersFor,
    currentUserId: '@self:example.org',
    canRedactOwn: true,
    canRedactOthers: true,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  roomListStub.rooms = [];
  // happy-dom ships no Web Animations API, and the confirmation dialog fades in through it.
  Element.prototype.animate = () =>
    ({
      cancel: () => {},
      effect: null,
      onfinish: null,
      playState: 'finished',
    }) as unknown as Animation;
});

test('merged reports go to each message’s own child room', async () => {
  const items = [timelineItem('a', 'alpha', { eventId: '$a' }), timelineItem('b')];
  const dialogs = new MessageDialogs();
  dialogs.open(items[0], { kind: 'report' });
  dialogs.open(items[1], { kind: 'report' });
  mountHost({ items, dialogs, roomOf: childRoomOf, membersFor: childMembers });

  const reportLabel = i18n.t('timeline.reportSend');
  for (const button of await screen.findAllByRole('button', { name: reportLabel })) {
    await userEvent.click(button);
  }

  await vi.waitFor(() => {
    expect(rpcStub.messages.report).toHaveBeenCalledTimes(2);
  });
  expect(rpcStub.messages.report).toHaveBeenCalledWith(
    expect.objectContaining({ room_id: childA, event_id: '$a' })
  );
  expect(rpcStub.messages.report).toHaveBeenCalledWith(
    expect.objectContaining({ room_id: childB, event_id: '$b' })
  );
});

test('an unresolvable child room leaves the report dialog no room to report in', async () => {
  // A clone whose event the merged feed cannot place in a child room: the
  // core is never aimed at the empty container room.
  const orphan = timelineItem('orphan', 'lost', { eventId: '$orphan' });
  const dialogs = new MessageDialogs();
  dialogs.open(orphan, { kind: 'report' });
  mountHost({ items: [orphan], dialogs, roomOf: childRoomOf });

  await userEvent.click(await screen.findByRole('button', { name: i18n.t('timeline.reportSend') }));

  expect(rpcStub.messages.report).not.toHaveBeenCalled();
});

test('a single-room host still reports in the timeline room', async () => {
  const item = timelineItem('single', 'solo');
  const dialogs = new MessageDialogs();
  dialogs.open(item, { kind: 'report' });
  mountHost({ items: [item], dialogs, roomId: '!single:example.org' });

  await userEvent.click(await screen.findByRole('button', { name: i18n.t('timeline.reportSend') }));

  await vi.waitFor(() => {
    expect(rpcStub.messages.report).toHaveBeenCalledWith(
      expect.objectContaining({ room_id: '!single:example.org', event_id: '$single' })
    );
  });
});

test('merged forwards copy each message out of its own child room', async () => {
  roomListStub.rooms = [
    roomView({ room_id: '!target-a:example.org', name: 'Target A' }),
    roomView({ room_id: '!target-b:example.org', name: 'Target B' }),
  ];
  const items = [timelineItem('a', 'alpha', { eventId: '$a' }), timelineItem('b')];
  const dialogs = new MessageDialogs();
  dialogs.open(items[0], { kind: 'forward' });
  dialogs.open(items[1], { kind: 'forward' });
  mountHost({ items, dialogs, roomOf: childRoomOf });

  for (const dialog of await screen.findAllByRole('dialog')) {
    const checkboxes = within(dialog).getAllByRole('checkbox');
    for (const checkbox of checkboxes) await userEvent.click(checkbox);
    await userEvent.click(
      within(dialog).getByRole('button', { name: i18n.t('timeline.forwardSend') })
    );
  }

  await vi.waitFor(() => {
    expect(rpcStub.messages.forward).toHaveBeenCalledTimes(4);
  });
  [childA, childA, childB, childB].forEach((room_id, index) => {
    expect(rpcStub.messages.forward).toHaveBeenNthCalledWith(
      index + 1,
      expect.objectContaining({ room_id })
    );
  });
});

test('merged reprofiles rewrite each message in its own child room', async () => {
  const items = [
    {
      ...timelineItem('a', 'alpha', { eventId: '$a', sender: '@self:example.org' }),
      is_own: true,
    },
    { ...timelineItem('b', 'beta', { sender: '@self:example.org' }), is_own: true },
  ];
  const dialogs = new MessageDialogs();
  for (const item of items) dialogs.open(item, { kind: 'reproxy' });
  mountHost({ items, dialogs, roomOf: childRoomOf });

  for (const button of await screen.findAllByRole('button', {
    name: i18n.t('personas.pickerOffGlobal'),
  })) {
    await userEvent.click(button);
  }

  await vi.waitFor(() => {
    expect(rpcStub.messages.edit).toHaveBeenCalledTimes(2);
  });
  expect(rpcStub.messages.edit).toHaveBeenCalledWith(
    expect.objectContaining({ room_id: childA, event_id: '$a' })
  );
  expect(rpcStub.messages.edit).toHaveBeenCalledWith(
    expect.objectContaining({ room_id: childB, event_id: '$b' })
  );
});

test('the reactions dialog lists, fetches and removes reactions in the message’s own child room', async () => {
  const item: TimelineItemView = {
    ...timelineItem('a', 'alpha', { eventId: '$a' }),
    reactions: [{ key: '👍', senders: ['@alice:example.org'] }],
  };
  const dialogs = new MessageDialogs();
  dialogs.open(item, { kind: 'reactions', active: '👍' });
  mountHost({ items: [item], dialogs, roomOf: childRoomOf, membersFor: childMembers });

  const removeLabel = i18n.t('timeline.removeReaction', { name: 'Alice' });
  await vi.waitFor(() => {
    expect(screen.getByRole('tab', { name: /👍/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: removeLabel })).toBeTruthy();
  });
  expect(rpcStub.packs.list).toHaveBeenCalledWith(
    expect.objectContaining({ room_id: childA, cached_only: true })
  );

  await userEvent.click(screen.getByRole('button', { name: removeLabel }));

  await vi.waitFor(() => {
    expect(rpcStub.messages.redactReaction).toHaveBeenCalledWith(
      expect.objectContaining({ room_id: childA, event_id: '$a', key: '👍' })
    );
  });
});
