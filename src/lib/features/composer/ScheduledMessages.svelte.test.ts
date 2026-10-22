// @vitest-environment happy-dom

import { render, screen } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import { flushSync } from 'svelte';
import { afterEach, expect, test, vi } from 'vitest';

vi.mock('#lib/core/context.js');

import { core } from '#lib/core/__mocks__/context.js';
import { toasts } from '#lib/ui/toasts.svelte.js';

import { adoptQueue, scheduledQueue } from '#lib/composer/scheduled-queue.svelte.js';
import ScheduledMessages from './ScheduledMessages.svelte';

const ROOM = '!room:example.org';

const scheduledMessages = vi.fn();
const cancelScheduledMessage = vi.fn();
const sendScheduledMessage = vi.fn();
Object.assign(core.rpc.messages, {
  scheduled: scheduledMessages,
  cancelScheduled: cancelScheduledMessage,
  sendScheduled: sendScheduledMessage,
});

afterEach(() => {
  for (const toast of toasts.items) toasts.dismiss(toast.id);
  adoptQueue([]);
  scheduledMessages.mockReset();
  cancelScheduledMessage.mockReset();
  sendScheduledMessage.mockReset();
});

function serverMessage(delayId: string, body: string) {
  return { delay_id: delayId, body, formatted: null, delivery_ts: Date.now() + 60_000 };
}

function scheduledIn(roomId: string, delayId: string, body: string) {
  return { ...serverMessage(delayId, body), room_id: roomId };
}

const user = userEvent.setup();

async function expand(): Promise<void> {
  await user.click(await screen.findByRole('button', { name: /scheduled$/ }));
}

async function setup(): Promise<void> {
  render(ScheduledMessages, { roomId: ROOM });
  await expand();
}

function bodies(): string[] {
  return [...document.querySelectorAll('li .preview')].map((node) => node.textContent);
}

async function choose(body: string, action: string): Promise<void> {
  await user.click(
    screen.getByRole('button', { name: `Actions for the scheduled message “${body}”` })
  );
  await user.click(await screen.findByRole('menuitem', { name: action }));
  await vi.waitFor(() => {
    expect(screen.queryByRole('menuitem')).not.toBeInTheDocument();
  });
}

test('deleting waits for the toast to close before cancelling on the server', async () => {
  scheduledMessages.mockResolvedValue([serverMessage('d1', 'hello later')]);
  cancelScheduledMessage.mockResolvedValue(undefined);
  await setup();

  await choose('hello later', 'Delete');
  expect(bodies()).toEqual([]);
  expect(cancelScheduledMessage).not.toHaveBeenCalled();
  expect(toasts.items.at(-1)?.message).toBe('Scheduled message deleted');

  const toast = toasts.items.at(-1);
  if (toast) toasts.dismiss(toast.id);
  await vi.waitFor(() => {
    expect(cancelScheduledMessage).toHaveBeenCalledWith({ delay_id: 'd1' });
  });
});

test('undoing a delete keeps the message and never cancels it', async () => {
  scheduledMessages.mockResolvedValue([serverMessage('d1', 'hello later')]);
  await setup();

  await choose('hello later', 'Delete');
  toasts.items.at(-1)?.action?.run();
  flushSync();

  expect(bodies()).toEqual(['hello later']);
  expect(cancelScheduledMessage).not.toHaveBeenCalled();
});

test('a failed cancel puts the message back and says so', async () => {
  scheduledMessages.mockResolvedValue([serverMessage('d1', 'hello later')]);
  cancelScheduledMessage.mockRejectedValue(new Error('offline'));
  await setup();

  await choose('hello later', 'Delete');
  const toast = toasts.items.at(-1);
  if (toast) toasts.dismiss(toast.id);

  expect(await screen.findByRole('alert')).toHaveTextContent('could not be deleted');
  expect(bodies()).toEqual(['hello later']);
});

test('a failed send-now puts the message back and says so', async () => {
  scheduledMessages.mockResolvedValue([serverMessage('d1', 'hello later')]);
  sendScheduledMessage.mockRejectedValue(new Error('offline'));
  await setup();

  await choose('hello later', 'Send now');

  expect(await screen.findByRole('alert')).toHaveTextContent('could not be sent');
  expect(bodies()).toEqual(['hello later']);
});

test('sending a queued message now takes it off the queue, and a failure puts it back', async () => {
  scheduledMessages.mockResolvedValue([]);
  const sendMessage = vi.fn().mockRejectedValue(new Error('offline'));
  Object.assign(core.rpc.messages, { send: sendMessage });
  const queued = {
    id: 'q1',
    roomId: ROOM,
    body: 'queued',
    formatted: null,
    dueTs: Date.now() + 60_000,
    owner: 'DEV',
  };
  adoptQueue([queued]);
  await setup();

  await choose('queued', 'Send now');

  expect(await screen.findByRole('alert')).toBeInTheDocument();
  expect(sendMessage).toHaveBeenCalledWith(
    expect.objectContaining({ room_id: ROOM, body: 'queued', formatted: null })
  );
  expect(scheduledQueue()).toEqual([queued]);
});

test('deleting a queued message can be undone', async () => {
  scheduledMessages.mockResolvedValue([]);
  const queued = {
    id: 'q1',
    roomId: ROOM,
    body: 'queued',
    formatted: null,
    dueTs: Date.now() + 60_000,
    owner: 'DEV',
  };
  adoptQueue([queued]);
  await setup();

  await choose('queued', 'Delete');
  expect(scheduledQueue()).toEqual([]);

  toasts.items.at(-1)?.action?.run();
  flushSync();
  expect(scheduledQueue()).toEqual([queued]);
});

test('roomIds aggregates the scheduled sends of every listed room, filtering out others', async () => {
  scheduledMessages.mockResolvedValue([
    scheduledIn(ROOM, 'd1', 'in the targeted child'),
    scheduledIn('!b:example.org', 'd2', 'in another child'),
    scheduledIn('!unrelated:example.org', 'd3', 'in an unrelated room'),
  ]);
  render(ScheduledMessages, { roomId: ROOM, roomIds: [ROOM, '!b:example.org'] });
  await expand();

  // A merged conversation fetches account-wide, then narrows to its children.
  expect(scheduledMessages).toHaveBeenCalledWith({ room_id: null });
  expect(bodies()).toEqual(['in the targeted child', 'in another child']);
});

test('roomIds also merges the client-side queue of every listed room', async () => {
  scheduledMessages.mockResolvedValue([]);
  adoptQueue([
    { id: 'q1', roomId: ROOM, body: 'queued here', formatted: null, dueTs: 0, owner: 'd' },
    {
      id: 'q2',
      roomId: '!b:example.org',
      body: 'queued in the other child',
      formatted: null,
      dueTs: 0,
      owner: 'd',
    },
    {
      id: 'q3',
      roomId: '!unrelated:example.org',
      body: 'queued outside the merge',
      formatted: null,
      dueTs: 0,
      owner: 'd',
    },
  ]);
  render(ScheduledMessages, { roomId: ROOM, roomIds: [ROOM, '!b:example.org'] });
  await expand();

  expect(bodies()).toEqual(['queued here', 'queued in the other child']);
});
