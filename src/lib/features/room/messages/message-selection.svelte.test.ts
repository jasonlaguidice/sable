import { expect, test, vi } from 'vitest';

import type { MemberView, TimelineItemView } from '#src/generated/protocol';
import { timelineItem } from '#lib/features/room/timeline/test-items.js';
import { withRowFields } from '#lib/features/room/timeline/row-fixtures.js';

import {
  batchCapabilities,
  formatCopiedMessages,
  isSelectable,
  MessageSelection,
  messageCopyText,
  runBatch,
} from './message-selection.svelte.js';

function msg(
  id: string,
  body = `body-${id}`,
  overrides: Partial<TimelineItemView> = {}
): TimelineItemView {
  return { ...timelineItem(id, body), ...overrides };
}

function imageMsg(id: string, caption: string | null): TimelineItemView {
  return withRowFields({
    ...timelineItem(id, caption ?? ''),
    content: {
      kind: 'image',
      filename: 'pic.png',
      caption,
      html: null,
      source: 'mxc://example.org/pic',
      external_url: null,
      mime: 'image/png',
      width: 100,
      height: 100,
      size: null,
      blurhash: null,
      thumbnail: null,
      spoiler: null,
      animated: null,
    },
  });
}

test('isSelectable excludes dividers, sending, and failed items', () => {
  expect(isSelectable(msg('ok'))).toBe(true);
  expect(
    isSelectable(
      withRowFields({
        ...msg('div'),
        event_id: null,
        content: { kind: 'date_divider', timestamp: 0 },
      })
    )
  ).toBe(false);
  expect(
    isSelectable({
      ...msg('sending'),
      event_id: null,
      send_state: { status: 'sending', progress: null },
    })
  ).toBe(false);
  expect(
    isSelectable({
      ...msg('failed'),
      send_state: { status: 'failed', error: 'err', recoverable: true, blocked: null },
    })
  ).toBe(false);
});

test('MessageSelection manages toggle, range selection, live lookup, and subset retention', () => {
  const divider = withRowFields({
    ...msg('sep'),
    event_id: null,
    content: { kind: 'date_divider', timestamp: 0 },
  });
  let windowItems: TimelineItemView[] = [
    msg('a', 'a', { timestamp: 1 }),
    divider,
    msg('b', 'b', { timestamp: 2 }),
    msg('c', 'c', { timestamp: 3 }),
  ];
  const selection = new MessageSelection(() => windowItems);

  selection.enter(windowItems[3]);
  expect(selection.active).toBe(true);
  selection.selectRange(windowItems[0]);
  expect(selection.selected().map((item) => item.event_id)).toEqual(['$a', '$b', '$c']);

  selection.toggle(windowItems[0]);
  expect(selection.anchorId).toBeNull();
  selection.selectAll();
  expect(selection.count).toBe(3);

  const updatedA: TimelineItemView = {
    ...windowItems[0],
    content: {
      kind: 'message',
      body: 'edited-a',
      html: 'edited-a',
      msgtype: 'text',
      edited: true,
      jumbo: null,
    },
  };
  windowItems = [windowItems[2], windowItems[3]];
  const resolved = selection.selected({ get: (id) => (id === '$a' ? updatedA : null) });
  expect(resolved.map((item) => item.event_id)).toEqual(['$a', '$b', '$c']);
  expect(resolved[0].content.kind === 'message' && resolved[0].content.body).toBe('edited-a');

  selection.keepOnly(['$b']);
  expect(selection.selected().map((item) => item.event_id)).toEqual(['$b']);
  selection.toggle(windowItems[0]);
  expect(selection.active).toBe(false);
});

test('a selection counts as cleared only once it has held a message', () => {
  const items = [msg('$a'), msg('$b')];
  const selection = new MessageSelection(() => items);
  expect(selection.cleared).toBe(false);

  selection.toggle(items[0]);
  expect(selection.cleared).toBe(false);
  selection.toggle(items[0]);
  expect(selection.cleared).toBe(true);

  selection.selectAll();
  expect(selection.cleared).toBe(false);
  selection.clear();
  expect(selection.cleared).toBe(true);
});

test('messageCopyText and formatCopiedMessages format single and multi-message copies', () => {
  const members = [
    { user_id: '@alice:example.org', display_name: 'Alice Display' },
    { user_id: '@bob:example.org', display_name: 'Bob Display' },
  ] as unknown as MemberView[];

  expect(messageCopyText(msg('empty', ''))).toBeNull();
  expect(messageCopyText(imageMsg('img', 'caption'))).toBe('caption');
  expect(formatCopiedMessages([imageMsg('none', null)], members)).toBe('');
  expect(formatCopiedMessages([msg('a', 'just one')], members)).toBe('just one');
  expect(
    formatCopiedMessages(
      [
        msg('a', 'first', { sender: '@alice:example.org' }),
        imageMsg('skip', null),
        msg('b', 'line1\nline2', { sender: '@bob:example.org' }),
      ],
      members
    )
  ).toBe('Alice Display: first\n\nBob Display: line1\nline2');
});

test('batchCapabilities filters eligible items by permissions, ownership, and bookmark state', () => {
  const own = msg('own', 'mine', { is_own: true });
  const other = msg('other', 'theirs', { is_own: false });
  const redacted = withRowFields({
    ...msg('red', '', { is_own: true }),
    content: {
      kind: 'redacted',
      reason: null,
      redacted_by: null,
      redaction_id: null,
      pruned: false,
    },
  });
  const caps = batchCapabilities([own, other, redacted, imageMsg('img', null)], {
    roomId: '!room:example.org',
    canEdit: true,
    canDelete: true,
    canRedactOwn: true,
    canRedactOthers: false,
    bookmarks: { has: (_room, id) => id === '$own' },
  });

  expect(caps.copyable.map((i) => i.event_id)).toEqual(['$own', '$other']);
  expect(caps.forwardable.map((i) => i.event_id)).toEqual(['$own', '$other', '$img']);
  expect(caps.allBookmarked).toBe(false);
  expect(caps.reproxyable.map((i) => i.event_id)).toEqual(['$own']);
  expect(caps.reportable.map((i) => i.event_id)).toEqual(['$other', '$img']);
  expect(caps.deletable.map((i) => i.event_id)).toEqual(['$own']);
});

test('runBatch collects partial failures and honors abort signals', async () => {
  const partial = await runBatch(['a', 'b', 'c'], (entry) =>
    entry === 'b' ? Promise.reject(new Error('boom')) : Promise.resolve()
  );
  expect(partial.succeeded).toEqual(['a', 'c']);
  expect(partial.failed.map((f) => f.item)).toEqual(['b']);

  const controller = new AbortController();
  const seen: string[] = [];
  const aborted = await runBatch(
    ['a', 'b', 'c'],
    vi.fn((entry: string) => {
      seen.push(entry);
      if (entry === 'a') controller.abort();
      return Promise.resolve();
    }),
    { signal: controller.signal }
  );
  expect(seen).toEqual(['a']);
  expect(aborted.cancelled).toBe(true);
  expect(aborted.remaining).toEqual(['b', 'c']);
});

test('batchCapabilities gate room actions on the room each message resolves to', () => {
  const inA = msg('own', 'mine', { is_own: true });
  const inB = msg('other', 'theirs', { is_own: false });
  const homeless = msg('homeless', 'adrift');
  const rooms = new Map([
    ['$own', '!a:example.org'],
    ['$other', '!b:example.org'],
  ]);
  const checked: Array<[string, string | null | undefined]> = [];
  const caps = batchCapabilities([inA, inB, homeless], {
    roomId: '',
    roomOf: (item) => rooms.get(item.event_id ?? ''),
    canEdit: true,
    canDelete: true,
    canRedactOwn: true,
    canRedactOthers: true,
    bookmarks: {
      has: (room, id) => {
        checked.push([room, id]);
        return room === rooms.get(id ?? '');
      },
    },
  });

  // A message whose room resolves to nothing has no room to bookmark, delete
  // or report in; copying text is not room-scoped and keeps all three.
  expect(caps.copyable.map((item) => item.event_id)).toEqual(['$own', '$other', '$homeless']);
  expect(caps.forwardable.map((item) => item.event_id)).toEqual(['$own', '$other']);
  expect(caps.bookmarkable.map((item) => item.event_id)).toEqual(['$own', '$other']);
  expect(caps.deletable.map((item) => item.event_id)).toEqual(['$own', '$other']);
  expect(caps.reportable.map((item) => item.event_id)).toEqual(['$other']);
  expect(caps.reproxyable.map((item) => item.event_id)).toEqual(['$own']);
  // Each bookmark is looked up in the message's own room: no single room
  // holds both bookmarks, so only a per-item room can find both.
  expect(checked).toEqual([
    ['!a:example.org', '$own'],
    ['!b:example.org', '$other'],
  ]);
  expect(caps.allBookmarked).toBe(true);
});

test('batchCapabilities without a resolver keep acting in the timeline-wide room', () => {
  const own = msg('own', 'mine', { is_own: true });
  const flags = {
    canEdit: true,
    canDelete: true,
    canRedactOwn: true,
    canRedactOthers: true,
  } as const;

  const single = batchCapabilities([own], {
    roomId: '!r:example.org',
    ...flags,
    bookmarks: { has: (room) => room === '!r:example.org' },
  });
  expect(single.forwardable.map((item) => item.event_id)).toEqual(['$own']);
  expect(single.bookmarkable.map((item) => item.event_id)).toEqual(['$own']);
  expect(single.deletable.map((item) => item.event_id)).toEqual(['$own']);
  expect(single.allBookmarked).toBe(true);

  // An empty timeline-wide room resolves nothing: a merged feed without
  // per-item rooms leaves every message without a room to act in.
  const homeless = batchCapabilities([own], {
    roomId: '',
    ...flags,
    bookmarks: { has: () => false },
  });
  expect(homeless.forwardable).toEqual([]);
  expect(homeless.bookmarkable).toEqual([]);
  expect(homeless.deletable).toEqual([]);
  expect(homeless.reportable).toEqual([]);
  expect(homeless.copyable.map((item) => item.event_id)).toEqual(['$own']);
});

test('formatCopiedMessages reads sender names from the resolver per message', () => {
  const listA = [
    { user_id: '@alice:example.org', display_name: 'Alice Display' },
  ] as unknown as MemberView[];
  const listB = [
    { user_id: '@bob:example.org', display_name: 'Bob Display' },
  ] as unknown as MemberView[];
  const copied = formatCopiedMessages(
    [
      msg('a', 'first', { sender: '@alice:example.org' }),
      msg('b', 'second', { sender: '@bob:example.org' }),
    ],
    (item) => (item.sender === '@alice:example.org' ? listA : listB)
  );
  expect(copied).toBe('Alice Display: first\nBob Display: second');
});
