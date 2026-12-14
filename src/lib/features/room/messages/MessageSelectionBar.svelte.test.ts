// @vitest-environment happy-dom

import { screen, within } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import { beforeEach, expect, test, vi } from 'vitest';

import type { TimelineItemView } from '#src/generated/protocol';
import { renderWithTooltips } from '#lib/test-support/render-with-tooltips.js';
import { timelineItem } from '#lib/features/room/timeline/test-items.js';
import { i18n } from '#lib/i18n.js';

vi.mock('$app/state', () => import('#lib/test-support/app-state.js'));
vi.mock('#lib/platform/overlay-back.svelte.js', () => ({
  holdOverlayBack: () => {},
  afterOverlayPops: () => Promise.resolve(),
}));

const rpcStub = vi.hoisted(() => ({
  messages: {
    redact: vi.fn(() => Promise.resolve(null)),
    report: vi.fn(() => Promise.resolve(null)),
    forward: vi.fn(() => Promise.resolve(null)),
  },
}));

vi.mock('#lib/core/context.js', () => ({
  useCoreClient: () => ({ rpc: rpcStub, session: null }),
}));

const bookmarksStub = vi.hoisted(() => ({
  has: vi.fn(() => false),
  set: vi.fn(() => Promise.resolve(false)),
  refresh: vi.fn(() => Promise.resolve()),
  load: vi.fn(() => Promise.resolve()),
}));

vi.mock('#lib/rooms/bookmarks.svelte.js', () => ({ useBookmarks: () => bookmarksStub }));

vi.mock('#lib/personas/personas.svelte.js', () => ({
  usePersonaStore: () => ({
    personas: [],
    load: () => Promise.resolve(),
    selectionFor: () => null,
    associationFor: () => undefined,
  }),
}));

vi.mock('#lib/rooms/room-list.svelte.js', () => ({
  useRoomList: () => ({ rooms: [], roomSpaces: () => null }),
}));

import MessageSelectionBar from './MessageSelectionBar.svelte';
import { MessageSelection } from './message-selection.svelte.js';

function msg(
  id: string,
  body = `body-${id}`,
  overrides: Partial<TimelineItemView> = {}
): TimelineItemView {
  return { ...timelineItem(id, body), ...overrides };
}

/** The child-room resolver a merged feed hands the bar: two messages, two rooms. */
function childRoomOf(item: TimelineItemView): string | undefined {
  if (item.event_id === '$a') return '!a:example.org';
  if (item.event_id === '$b') return '!b:example.org';
  return undefined;
}

function mountBar(props: {
  items: TimelineItemView[];
  roomId?: string;
  roomOf?: (item: TimelineItemView) => string | undefined;
}) {
  const { items, roomId, roomOf } = props;
  const selection = new MessageSelection(() => items);
  for (const item of items) selection.enter(item);
  const events = {
    get: (eventId: string) => items.find((item) => item.event_id === eventId) ?? null,
  };
  return renderWithTooltips(MessageSelectionBar, {
    selection,
    events,
    roomId,
    roomOf,
    members: [],
    selectableCount: items.length,
    canEdit: false,
    canDelete: true,
    canRedactOwn: true,
    canRedactOthers: false,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  // happy-dom ships no Web Animations API, and the confirmation dialog fades in through it.
  Element.prototype.animate = () =>
    ({
      cancel: () => {},
      effect: null,
      onfinish: null,
      playState: 'finished',
    }) as unknown as Animation;
});

test('a merged selection deletes each message in its own child room', async () => {
  const items = [msg('a', 'alpha', { is_own: true }), msg('b', 'beta', { is_own: true })];
  mountBar({ items, roomOf: childRoomOf });

  const deleteLabel = i18n.t('timeline.batchDelete', { count: 2 });
  const toolbar = screen.getByRole('toolbar');
  await userEvent.click(within(toolbar).getByRole('button', { name: deleteLabel }));

  await vi.waitFor(() => {
    expect(document.querySelector('form.dialog-form')).toBeTruthy();
  });
  document.querySelector('form.dialog-form')?.dispatchEvent(new Event('submit', { bubbles: true }));

  await vi.waitFor(() => {
    expect(rpcStub.messages.redact).toHaveBeenCalledTimes(2);
  });
  expect(rpcStub.messages.redact).toHaveBeenCalledWith(
    expect.objectContaining({ room_id: '!a:example.org', event_id: '$a' })
  );
  expect(rpcStub.messages.redact).toHaveBeenCalledWith(
    expect.objectContaining({ room_id: '!b:example.org', event_id: '$b' })
  );
});

test('a merged selection bookmarks each message in its own child room', async () => {
  const items = [msg('a', 'alpha', { is_own: true }), msg('b', 'beta', { is_own: true })];
  mountBar({ items, roomOf: childRoomOf });

  const bookmarkLabel = i18n.t('timeline.batchBookmark', { count: 2 });
  const toolbar = screen.getByRole('toolbar');
  await userEvent.click(within(toolbar).getByRole('button', { name: bookmarkLabel }));

  await vi.waitFor(() => {
    expect(bookmarksStub.set).toHaveBeenCalledTimes(2);
  });
  expect(bookmarksStub.set).toHaveBeenCalledWith('!a:example.org', '$a', true, {
    refresh: false,
  });
  expect(bookmarksStub.set).toHaveBeenCalledWith('!b:example.org', '$b', true, {
    refresh: false,
  });
});

test('a single-room selection still runs every action in the one timeline room', async () => {
  const items = [msg('a', 'alpha', { is_own: true }), msg('b', 'beta', { is_own: true })];
  mountBar({ items, roomId: '!r:example.org' });

  const deleteLabel = i18n.t('timeline.batchDelete', { count: 2 });
  const toolbar = screen.getByRole('toolbar');
  await userEvent.click(within(toolbar).getByRole('button', { name: deleteLabel }));

  await vi.waitFor(() => {
    expect(document.querySelector('form.dialog-form')).toBeTruthy();
  });
  document.querySelector('form.dialog-form')?.dispatchEvent(new Event('submit', { bubbles: true }));

  await vi.waitFor(() => {
    expect(rpcStub.messages.redact).toHaveBeenCalledTimes(2);
  });
  expect(rpcStub.messages.redact).toHaveBeenCalledWith(
    expect.objectContaining({ room_id: '!r:example.org', event_id: '$a' })
  );
  expect(rpcStub.messages.redact).toHaveBeenCalledWith(
    expect.objectContaining({ room_id: '!r:example.org', event_id: '$b' })
  );
});

test('messages without a resolvable room get no room-scoped batch actions', () => {
  const items = [msg('a', 'alpha', { is_own: true }), msg('b', 'beta')];
  mountBar({ items });

  const toolbar = screen.getByRole('toolbar');
  // A merged feed whose per-item rooms resolve to nothing leaves no room to
  // delete, bookmark, forward or report in; copying text is not room-scoped.
  expect(within(toolbar).queryByRole('button', { name: /Delete 2 messages/ })).toBeNull();
  expect(within(toolbar).queryByRole('button', { name: /Bookmark 2 messages/ })).toBeNull();
  expect(within(toolbar).queryByRole('button', { name: /Forward 2 messages/ })).toBeNull();
  expect(
    within(toolbar).getByRole('button', { name: i18n.t('timeline.batchCopy', { count: 2 }) })
  ).toBeTruthy();
});
