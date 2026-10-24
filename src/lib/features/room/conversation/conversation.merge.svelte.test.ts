import { afterEach, expect, test, vi } from 'vitest';

import type { TimelineItemView } from '#src/generated/protocol';

import type { CoreClient } from '#lib/core/client.svelte.js';
import type { PersonaStore } from '#lib/personas/personas.svelte.js';
import type { RoomTimeline } from '#lib/rooms/timeline.svelte.js';

import { withRowFields } from '#lib/features/room/timeline/row-fixtures.js';
import { clearDrafts } from '#lib/composer/composer-drafts.svelte.js';

import { Conversation } from './conversation.svelte';

const ROOM = '!room:example.org';
/** The other half of a merged conversation: an action must not follow the composer's target. */
const OTHER = '!other:example.org';

const text = (body: string) => ({ kind: 'message', body, html: `<p>${body}</p>` });

function item(
  itemId: string,
  sender: string | null,
  content: Record<string, unknown>,
  eventId: string | null = itemId
): TimelineItemView {
  return withRowFields({
    id: itemId,
    event_id: eventId,
    transaction_id: eventId === null ? itemId : null,
    sender,
    sender_name: 'Ana',
    reactions: [],
    content,
  } as unknown as TimelineItemView);
}

/**
 * A merged conversation spans several rooms, so each item names the room it
 * lives in through `itemRoomId` instead of trusting the composer's target.
 */
function setup(
  items: TimelineItemView[],
  userId: string,
  itemRoomId?: (item: TimelineItemView) => string | undefined
) {
  // One spy per action, so a test can read the `room_id` it was handed.
  const spy = () => vi.fn((..._args: unknown[]) => Promise.resolve());
  const rpc = {
    messages: {
      retrySend: spy(),
      cancelSend: spy(),
      react: spy(),
      votePoll: spy(),
      endPoll: spy(),
      redact: spy(),
    },
    timeline: { fetchEventDetails: spy() },
    account: {},
  };
  const core = { session: { user_id: userId }, media: {}, rpc } as unknown as CoreClient;
  const stub = {
    personas: [],
    selectionFor: (_roomId: string) => undefined,
    disabledIn: (_roomId: string) => false,
    select: () => Promise.resolve(),
    save: () => Promise.resolve(),
  };
  const personas = {
    ...stub,
    associationFor: (id: string) => (stub.disabledIn(id) ? false : undefined),
  } as unknown as PersonaStore;
  const timeline = { items, aggregations: [], subscriptionId: 7 } as unknown as RoomTimeline;

  return {
    rpc,
    timeline,
    conversation: new Conversation({
      core,
      personas,
      timeline,
      roomId: () => ROOM,
      ...(itemRoomId === undefined ? {} : { itemRoomId }),
    }),
  };
}

/** In a merged view every item may live elsewhere; here all of them do. */
const everyItemElsewhere = () => OTHER;

afterEach(() => {
  vi.restoreAllMocks();
  clearDrafts();
});

test('a queued message is retried and cancelled in the room that holds it', () => {
  const queued = item('txn-1', null, text('Hello'), null);
  const fixture = setup([queued], '@kris:example.org', everyItemElsewhere);

  fixture.conversation.retrySend('txn-1');
  fixture.conversation.cancelSend('txn-1');

  expect(fixture.rpc.messages.retrySend).toHaveBeenCalledWith({
    room_id: OTHER,
    transaction_id: 'txn-1',
    thread_root: null,
  });
  expect(fixture.rpc.messages.cancelSend).toHaveBeenCalledWith({
    room_id: OTHER,
    transaction_id: 'txn-1',
    thread_root: null,
  });
});

test('a reaction on an older message lands in that message room', () => {
  const fixture = setup(
    [item('$in-other', '@ana:example.org', text('Hello'))],
    '@kris:example.org',
    everyItemElsewhere
  );

  fixture.conversation.toggleReaction('$in-other', '👍');

  expect(fixture.rpc.messages.react).toHaveBeenCalledWith({
    room_id: OTHER,
    event_id: '$in-other',
    key: '👍',
    source_pack: null,
    shortcode: null,
    thread_root: null,
    subscription: 7,
    persona: null,
  });
});

test('a quick reaction follows the newest message into its own room', async () => {
  const inRoom = item('$in-room', '@ana:example.org', text('Hello'));
  const inOther = item('$in-other', '@ana:example.org', text('Hello'));
  const fixture = setup([inRoom, inOther], '@kris:example.org', (entry) =>
    entry === inOther ? OTHER : ROOM
  );

  await fixture.conversation.quickReact(ROOM, '😂');

  expect(fixture.rpc.messages.react).toHaveBeenCalledWith({
    room_id: OTHER,
    event_id: '$in-other',
    key: '😂',
    source_pack: null,
    shortcode: null,
    thread_root: null,
    subscription: 7,
    persona: null,
  });
});

test('a poll is voted on and closed in the room that holds it', () => {
  const poll = item('$poll', '@ana:example.org', text('Lunch?'));
  const fixture = setup([poll], '@kris:example.org', everyItemElsewhere);

  fixture.conversation.votePoll('$poll', ['Soup']);
  fixture.conversation.endPoll('$poll');

  expect(fixture.rpc.messages.votePoll).toHaveBeenCalledWith({
    room_id: OTHER,
    event_id: '$poll',
    answers: ['Soup'],
    thread_root: null,
    persona: null,
  });
  expect(fixture.rpc.messages.endPoll).toHaveBeenCalledWith({
    room_id: OTHER,
    event_id: '$poll',
    thread_root: null,
    persona: null,
  });
});

test('a redaction follows the message into its room, or the composer target', () => {
  const fixture = setup(
    [item('$target', '@kris:example.org', text('Hello'))],
    '@kris:example.org',
    everyItemElsewhere
  );

  fixture.conversation.redact('$target', 'oops');
  fixture.conversation.redact('$elsewhere', null);

  // No item carries '$elsewhere', so there is no room to follow and the
  // composer's target stands in.
  expect(fixture.rpc.messages.redact).toHaveBeenNthCalledWith(1, {
    room_id: OTHER,
    event_id: '$target',
    reason: 'oops',
    thread_root: null,
  });
  expect(fixture.rpc.messages.redact).toHaveBeenNthCalledWith(2, {
    room_id: ROOM,
    event_id: '$elsewhere',
    reason: null,
    thread_root: null,
  });
});

test('the newest message from me is found in any room, and only mine', () => {
  const mine = setup(
    [
      item('$mine-older', '@kris:example.org', text('Older')),
      item('$theirs', '@ana:example.org', text('Theirs')),
      item('$mine-latest', '@kris:example.org', text('Latest')),
    ],
    '@kris:example.org',
    everyItemElsewhere
  );

  const latestItem: unknown = expect.objectContaining({ event_id: '$mine-latest' });

  expect(mine.conversation.lastOwnMessage()).toEqual({
    item: latestItem,
    itemId: '$mine-latest',
    body: 'Latest',
    html: '<p>Latest</p>',
  });

  const theirs = setup([item('$theirs', '@ana:example.org', text('Theirs'))], '@kris:example.org');

  expect(theirs.conversation.lastOwnMessage()).toBeNull();
});
