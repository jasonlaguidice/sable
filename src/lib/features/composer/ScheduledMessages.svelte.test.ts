// @vitest-environment happy-dom

import { render, screen } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import { flushSync } from 'svelte';
import { afterEach, expect, test, vi } from 'vitest';

vi.mock('#lib/core/context.js');

import { core } from '#lib/core/__mocks__/context.js';
import { toasts } from '#lib/ui/toasts.svelte.js';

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
  scheduledMessages.mockReset();
  cancelScheduledMessage.mockReset();
  sendScheduledMessage.mockReset();
});

function serverMessage(delayId: string, body: string, encrypted = false) {
  return {
    delay_id: delayId,
    body,
    formatted: null,
    encrypted,
    delivery_ts: Date.now() + 60_000,
  };
}

function scheduledIn(roomId: string, delayId: string, body: string) {
  return { ...serverMessage(delayId, body), room_id: roomId };
}

const ENCRYPTED = 'Encrypted message. Cancel it and schedule it again to change it.';

const user = userEvent.setup();

function shorten(preview: string): string {
  return preview.length > 40 ? `${preview.slice(0, 40)}…` : preview;
}

function label(preview: string): string {
  return `Actions for the scheduled message “${shorten(preview)}”`;
}

async function expand(): Promise<void> {
  await user.click(await screen.findByRole('button', { name: /scheduled$/ }));
}

async function setup(): Promise<void> {
  render(ScheduledMessages, { roomId: ROOM });
  await expand();
}

function bodies(): (string | null)[] {
  return [...document.querySelectorAll('li .preview')].map((node) => node.textContent);
}

async function actionsOf(preview: string): Promise<(string | undefined)[]> {
  await user.click(screen.getByRole('button', { name: label(preview) }));
  const actions = (await screen.findAllByRole('menuitem')).map((action) =>
    action.textContent.trim()
  );
  await user.keyboard('{Escape}');
  await vi.waitFor(() => {
    expect(screen.queryByRole('menuitem')).not.toBeInTheDocument();
  });
  return actions;
}

async function choose(preview: string, action: string): Promise<void> {
  await user.click(screen.getByRole('button', { name: label(preview) }));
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

test('an encrypted entry shows the encrypted notice instead of a body and cannot be edited', async () => {
  scheduledMessages.mockResolvedValue([{ ...serverMessage('d1', '', true), room_id: ROOM }]);
  render(ScheduledMessages, { roomId: ROOM, onEdit: vi.fn() });
  expect(await screen.findByRole('button', { name: /^1 scheduled$/ })).toBeInTheDocument();
  await expand();

  expect(bodies()).toEqual([ENCRYPTED]);
  expect(await actionsOf(ENCRYPTED)).toEqual(['Send now', 'Delete']);
});

test('a plain entry shows its body and offers the edit action', async () => {
  scheduledMessages.mockResolvedValue([serverMessage('d1', 'hello later')]);
  render(ScheduledMessages, { roomId: ROOM, onEdit: vi.fn() });
  await expand();

  expect(bodies()).toEqual(['hello later']);
  expect(await actionsOf('hello later')).toContain('Edit');
});
