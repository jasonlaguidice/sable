// @vitest-environment happy-dom

import { fireEvent, render, screen } from '@testing-library/svelte';
import { expect, test, vi } from 'vitest';

import type { MemberView } from '#src/generated/protocol';
import { memberView } from '#lib/test-support/room-views.js';

interface ThreadListStubProps {
  roomId: string;
  members: readonly MemberView[];
  onOpenThread: (rootEventId: string) => void;
}

// A stand-in for ThreadList that records the props it receives and offers one
// trigger that reopens its own thread root, so the panel can be tested without
// a core client or a ThreadRoots feed.
vi.mock('./conversation/ThreadList.svelte', () => ({
  default: (anchor: Comment, props: ThreadListStubProps) => {
    const list = document.createElement('div');
    list.dataset.testid = 'thread-list';
    list.setAttribute('data-room-id', props.roomId);
    list.setAttribute('data-members', props.members.map((member) => member.user_id).join(','));
    const open = document.createElement('button');
    open.dataset.testid = 'thread-open';
    open.addEventListener('click', () => {
      props.onOpenThread('$root');
    });
    list.append(open);
    anchor.before(list);
    return { element: list };
  },
}));

import MergedThreadsPanel from './MergedThreadsPanel.svelte';

const roomA = '!a:example.org';
const roomB = '!b:example.org';

function mount(props?: {
  onOpenThread?: (roomId: string, rootEventId: string) => void;
  onClose?: () => void;
  modal?: boolean;
}) {
  return render(MergedThreadsPanel, {
    props: {
      children: [
        { roomId: roomA, name: 'Garage' },
        { roomId: roomB, name: 'Studio' },
      ],
      membersFor: (roomId: string) =>
        roomId === roomA ? [memberView({ user_id: '@ana:example.org' })] : [],
      onOpenThread: props?.onOpenThread ?? (() => {}),
      onClose: props?.onClose ?? (() => {}),
      ...(props?.modal === undefined ? {} : { modal: props.modal }),
    },
  });
}

test('lists one section per child room, in child order, under the child name', () => {
  const { container } = mount();

  const sections = [...container.querySelectorAll('section')];
  expect(sections.map((section) => section.querySelector('h3')?.textContent)).toEqual([
    'Garage',
    'Studio',
  ]);
  const lists = sections.map((section) =>
    section.querySelector<HTMLElement>('[data-testid="thread-list"]')
  );
  expect(
    lists.map((list) => [list?.getAttribute('data-room-id'), list?.getAttribute('data-members')])
  ).toEqual([
    [roomA, '@ana:example.org'],
    [roomB, ''],
  ]);
});

test('opening a thread forwards the child room that holds the thread', async () => {
  const onOpenThread = vi.fn();
  const { container } = mount({ onOpenThread });

  const sectionB = container.querySelectorAll('section')[1];
  const open = sectionB.querySelector<HTMLElement>('[data-testid="thread-open"]');
  if (!open) throw new Error('thread open trigger not rendered');
  await fireEvent.click(open);

  expect(onOpenThread).toHaveBeenCalledOnce();
  expect(onOpenThread).toHaveBeenCalledWith(roomB, '$root');
});

test('the panel header closes the panel', async () => {
  const onClose = vi.fn();
  mount({ onClose });

  await fireEvent.click(screen.getByRole('button', { name: 'Close threads' }));

  expect(onClose).toHaveBeenCalledOnce();
});

test('a modal panel renders inside a dialog', () => {
  mount({ modal: true });

  expect(screen.getByRole('dialog')).toContainElement(screen.getByRole('complementary'));
  expect(screen.getByRole('complementary')).toHaveClass('modal');
});
