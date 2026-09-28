// @vitest-environment happy-dom

import { mount, tick, unmount } from 'svelte';
import { afterEach, expect, test, vi } from 'vitest';

import type { ScheduledMessageView } from '#src/generated/protocol';

const core = vi.hoisted(() => {
  const stub = {
    scheduledMessages: vi.fn<() => Promise<ScheduledMessageView[]>>(),
    cancelScheduledMessage: vi.fn(() => Promise.resolve()),
    sendScheduledMessage: vi.fn(() => Promise.resolve()),
  };
  return Object.assign(stub, { commands: stub });
});

vi.mock('#lib/core/context.js', () => ({
  useCoreClient: () => core,
}));

import { adoptQueue } from './scheduled-queue.svelte.js';
import ScheduledMessages from './ScheduledMessages.svelte';

afterEach(() => {
  document.body.replaceChildren();
  core.scheduledMessages.mockReset();
  adoptQueue([]);
});

function scheduled(roomId: string, delayId: string): ScheduledMessageView {
  return {
    delay_id: delayId,
    room_id: roomId,
    body: `pending in ${roomId}`,
    formatted: null,
    delay_ms: 60_000,
    delivery_ts: null,
  };
}

test('a real room fetches scheduled messages for just that room, unchanged', async () => {
  core.scheduledMessages.mockResolvedValue([scheduled('!a:example.org', 'd1')]);
  const instance = mount(ScheduledMessages, {
    target: document.body,
    props: { roomId: '!a:example.org' },
  });
  await tick();
  await tick();

  expect(core.scheduledMessages).toHaveBeenCalledWith('!a:example.org');
  expect(document.querySelector('.summary')?.textContent).toContain('1');
  await unmount(instance);
});

test('roomIds aggregates scheduled messages across every listed room, filtering out others', async () => {
  core.scheduledMessages.mockResolvedValue([
    scheduled('!a:example.org', 'd1'),
    scheduled('!b:example.org', 'd2'),
    scheduled('!unrelated:example.org', 'd3'),
  ]);
  const instance = mount(ScheduledMessages, {
    target: document.body,
    props: { roomId: '!a:example.org', roomIds: ['!a:example.org', '!b:example.org'] },
  });
  await tick();
  await tick();

  // Matching account-wide fetch
  expect(core.scheduledMessages).toHaveBeenCalledWith(null);
  expect(document.querySelector('.summary')?.textContent).toContain('2');
  await unmount(instance);
});

test('roomIds also merges each listed room’s own client-side queued messages', async () => {
  core.scheduledMessages.mockResolvedValue([]);
  adoptQueue([
    { id: 'q1', roomId: '!a:example.org', body: 'queued a', formatted: null, dueTs: 0, owner: 'd' },
    { id: 'q2', roomId: '!b:example.org', body: 'queued b', formatted: null, dueTs: 0, owner: 'd' },
    {
      id: 'q3',
      roomId: '!unrelated:example.org',
      body: 'queued elsewhere',
      formatted: null,
      dueTs: 0,
      owner: 'd',
    },
  ]);
  const instance = mount(ScheduledMessages, {
    target: document.body,
    props: { roomId: '!a:example.org', roomIds: ['!a:example.org', '!b:example.org'] },
  });
  await tick();
  await tick();

  expect(document.querySelector('.summary')?.textContent).toContain('2');
  await unmount(instance);
});
