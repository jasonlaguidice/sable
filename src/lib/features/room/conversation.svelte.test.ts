import { afterEach, expect, test, vi } from 'vitest';

import type { TimelineItemView } from '#src/generated/protocol';

import type { CoreClient } from '#lib/core/client.svelte.js';
import type { PersonaStore } from '#lib/personas/personas.svelte.js';
import type { RoomTimeline } from '#lib/rooms/timeline.svelte.js';

import { adoptQueue, scheduledQueue } from '#lib/features/composer/scheduled-queue.svelte.js';
import { setPreference } from '#lib/settings/preferences.svelte.js';

import { Conversation } from './conversation.svelte';

const ROOM = '!room:example.org';

function item(eventId: string, sender: string): TimelineItemView {
  return {
    id: eventId,
    event_id: eventId,
    sender,
    sender_name: 'Ana',
    content: { kind: 'message', body: 'Hello', html: '<p>Hello</p>' },
  } as unknown as TimelineItemView;
}

function setup(items: TimelineItemView[], userId: string, store: Partial<PersonaStore> = {}) {
  const sendMessage = vi.fn(() => Promise.resolve());
  const editMessage = vi.fn(() => Promise.resolve());
  const retrySend = vi.fn();
  const cancelSend = vi.fn();
  const toggleReaction = vi.fn();
  const votePoll = vi.fn();
  const endPoll = vi.fn();
  const redact = vi.fn();
  const core = {
    session: { user_id: userId },
    commands: {
      sendMessage,
      editMessage,
      retrySend,
      cancelSend,
      toggleReaction,
      votePoll,
      endPoll,
      redact,
    },
  } as unknown as CoreClient;
  const personas = {
    personas: [],
    selectionFor: () => null,
    disabledIn: () => false,
    select: () => Promise.resolve(),
    ...store,
  } as unknown as PersonaStore;
  const timeline = { items } as unknown as RoomTimeline;

  return {
    sendMessage,
    editMessage,
    retrySend,
    cancelSend,
    toggleReaction,
    votePoll,
    endPoll,
    redact,
    conversation: new Conversation({ core, personas, timeline, roomId: () => ROOM }),
  };
}

const OTHER_ROOM = '!other:example.org';

test('retrySend routes to the explicit room id it is given, not a fixed room', () => {
  const { conversation, retrySend } = setup([], '@kris:example.org');
  conversation.retrySend(OTHER_ROOM, 'transaction-1');
  expect(retrySend).toHaveBeenCalledWith(OTHER_ROOM, 'transaction-1', null);
});

test('cancelSend routes to the explicit room id it is given', () => {
  const { conversation, cancelSend } = setup([], '@kris:example.org');
  conversation.cancelSend(OTHER_ROOM, 'transaction-1');
  expect(cancelSend).toHaveBeenCalledWith(OTHER_ROOM, 'transaction-1', null);
});

test('toggleReaction routes to the explicit room id it is given', () => {
  const { conversation, toggleReaction } = setup([], '@kris:example.org');
  conversation.toggleReaction(OTHER_ROOM, '$event', '👍');
  expect(toggleReaction).toHaveBeenCalledWith(OTHER_ROOM, '$event', '👍', null, null);
});

test('votePoll routes to the explicit room id it is given', () => {
  const { conversation, votePoll } = setup([], '@kris:example.org');
  conversation.votePoll(OTHER_ROOM, '$event', ['a']);
  expect(votePoll).toHaveBeenCalledWith(OTHER_ROOM, '$event', ['a'], null);
});

test('endPoll routes to the explicit room id it is given', () => {
  const { conversation, endPoll } = setup([], '@kris:example.org');
  conversation.endPoll(OTHER_ROOM, '$event');
  expect(endPoll).toHaveBeenCalledWith(OTHER_ROOM, '$event', null);
});

test('redact routes to the explicit room id it is given', () => {
  const { conversation, redact } = setup([], '@kris:example.org');
  conversation.redact(OTHER_ROOM, '$event', 'oops');
  expect(redact).toHaveBeenCalledWith(OTHER_ROOM, '$event', 'oops', null);
});

test('a reply notifies the author it answers', async () => {
  const { conversation, sendMessage } = setup(
    [item('$one:example.org', '@ana:example.org')],
    '@kris:example.org'
  );

  conversation.reply('$one:example.org');
  expect(conversation.context?.silentReply).toBe(false);

  await conversation.sendMessage(ROOM, 'sure');
  expect(sendMessage).toHaveBeenCalledWith(
    ROOM,
    'sure',
    expect.objectContaining({ inReplyTo: '$one:example.org', silentReply: false })
  );
});

test('muting the reply stops the mention', async () => {
  const { conversation, sendMessage } = setup(
    [item('$one:example.org', '@ana:example.org')],
    '@kris:example.org'
  );

  conversation.reply('$one:example.org');
  conversation.toggleSilentReply();
  expect(conversation.context?.silentReply).toBe(true);

  await conversation.sendMessage(ROOM, 'sure');
  expect(sendMessage).toHaveBeenCalledWith(
    ROOM,
    'sure',
    expect.objectContaining({ silentReply: true })
  );
});

test('replying to yourself never mentions', () => {
  const { conversation } = setup(
    [item('$one:example.org', '@kris:example.org')],
    '@kris:example.org'
  );

  conversation.reply('$one:example.org');
  expect(conversation.context?.silentReply).toBe(true);
});

test('editing a pending message uses its transaction ID', async () => {
  const pending = {
    ...item('local-id', '@kris:example.org'),
    event_id: null,
    transaction_id: 'transaction-1',
  };
  const { conversation, editMessage } = setup([pending], '@kris:example.org');
  conversation.editLast();
  await conversation.sendMessage(ROOM, 'corrected');
  expect(editMessage).toHaveBeenCalledWith(
    ROOM,
    null,
    'corrected',
    expect.objectContaining({ transactionId: 'transaction-1' })
  );
});

test('an edit still targets its event after the item leaves the visible timeline', async () => {
  const { conversation, editMessage } = setup([], '@kris:example.org');
  conversation.edit('$original', 'before');
  await conversation.sendMessage(ROOM, 'after');
  expect(editMessage).toHaveBeenCalledWith(ROOM, '$original', 'after', expect.anything());
});

test('a pending edit follows its stable timeline ID after sync drops the transaction ID', async () => {
  const pending = {
    ...item('local-id', '@kris:example.org'),
    event_id: null,
    transaction_id: 'transaction-1',
  };
  const items: TimelineItemView[] = [pending];
  const { conversation, editMessage } = setup(items, '@kris:example.org');
  conversation.editLast();
  items[0] = { ...pending, event_id: '$sent', transaction_id: null };
  await conversation.sendMessage(ROOM, 'corrected');
  expect(editMessage).toHaveBeenCalledWith(
    ROOM,
    '$sent',
    'corrected',
    expect.objectContaining({ transactionId: null })
  );
});

function encryptedScheduleFailure(): Error {
  const error = new Error('encrypted');
  Object.assign(error, { detail: { code: 'encrypted_schedule_unsupported' } });
  return error;
}

test('personas off in a room ignore the selection and proxy triggers', async () => {
  setPreference('personaProxying', true);
  const kris = {
    id: 'kris',
    display_name: 'Kris',
    avatar_url: null,
    pronouns: [],
    color_on_light: null,
    color_on_dark: null,
    triggers: [{ prefix: 'k:', suffix: null, keep_trigger: false }],
    pluralkit: null,
  };
  const select = vi.fn(() => Promise.resolve());
  const { conversation, sendMessage } = setup([], '@kris:example.org', {
    personas: [kris],
    selectionFor: (roomId) => (roomId === null ? { persona_id: 'kris', valid_until: null } : null),
    disabledIn: (roomId) => roomId === ROOM,
    select,
  });

  await conversation.sendMessage(ROOM, 'k:!help');

  expect(sendMessage).toHaveBeenCalledWith(
    ROOM,
    'k:!help',
    expect.objectContaining({ persona: null })
  );
  expect(select).not.toHaveBeenCalled();
});

function scheduling() {
  const scheduleMessage = vi.fn(() => Promise.reject(encryptedScheduleFailure()));
  const core = {
    session: { user_id: '@kris:example.org', device_id: 'DEV' },
    commands: { scheduleMessage },
  } as unknown as CoreClient;

  return new Conversation({
    core,
    personas: { personas: [] } as unknown as PersonaStore,
    timeline: { items: [] },
    roomId: () => ROOM,
    encrypted: () => true,
  });
}

afterEach(() => {
  adoptQueue([]);
  setPreference('scheduleInEncryptedRooms', true);
  setPreference('personaProxying', false);
});

test('an encrypted room falls back to the local queue while the preference allows it', async () => {
  await scheduling().schedule(ROOM, 'later', null, Date.now() + 60_000);

  expect(scheduledQueue()).toHaveLength(1);
});

test('with the preference off an encrypted room refuses the schedule instead of queueing it', async () => {
  setPreference('scheduleInEncryptedRooms', false);

  await expect(scheduling().schedule(ROOM, 'later', null, Date.now() + 60_000)).rejects.toThrow(
    'encrypted'
  );
  expect(scheduledQueue()).toHaveLength(0);
});

test('fetchMissingReplyDetails fetches each reply in its own item room', () => {
  const fetchEventDetails = vi.fn(() => Promise.resolve());
  const core = { session: { user_id: '@kris:example.org' }, commands: { fetchEventDetails } };
  const reply = (eventId: string): TimelineItemView =>
    ({
      ...item(eventId, '@ana:example.org'),
      in_reply_to: { event_id: '$parent', body: null },
    }) as unknown as TimelineItemView;
  const inChild = reply('$in-child');
  const inTarget = reply('$in-target');
  const conversation = new Conversation({
    core: core as unknown as CoreClient,
    personas: {} as PersonaStore,
    timeline: { items: [inChild, inTarget] },
    roomId: () => ROOM,
    itemRoomId: (candidate) => (candidate === inChild ? OTHER_ROOM : undefined),
  });

  conversation.fetchMissingReplyDetails();

  expect(fetchEventDetails).toHaveBeenCalledWith(OTHER_ROOM, '$in-child', null);
  expect(fetchEventDetails).toHaveBeenCalledWith(ROOM, '$in-target', null);
});
