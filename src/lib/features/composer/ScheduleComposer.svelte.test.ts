// @vitest-environment happy-dom

import { render, screen } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import { afterEach, expect, test, vi } from 'vitest';

vi.mock('#lib/i18n.js', () => import('#lib/test-support/i18n.js'));

import { preferences } from '#lib/settings/preferences.svelte.js';

import ScheduleComposer from './ScheduleComposer.svelte';

const later = new Date('2099-09-20T14:30:00').getTime();

afterEach(() => {
  preferences.dateFormat = 'auto';
  preferences.hour24Clock = false;
});

function segments(): string {
  return [...document.querySelectorAll('[data-segment]')]
    .map((segment) => segment.textContent)
    .join('')
    .trim();
}

test('a scheduled message being edited opens on its own time and can be saved as is', async () => {
  preferences.dateFormat = 'dmy';
  preferences.hour24Clock = true;
  const user = userEvent.setup();
  const onSchedule = vi.fn();
  render(ScheduleComposer, { open: true, empty: false, dueTs: later, onSchedule });

  const confirm = await screen.findByRole('button', { name: 'composer.scheduleConfirm' });
  expect(segments()).toBe('20/09/2099, 14:30');
  expect(confirm).toBeEnabled();
  await user.click(confirm);

  expect(onSchedule).toHaveBeenCalledWith(later);
});

const presetButton = () => screen.findByRole('button', { name: 'composer.scheduleIn30Minutes' });
const confirmButton = () => screen.findByRole('button', { name: 'composer.scheduleConfirm' });

test('an encrypted room schedules text at the chosen time', async () => {
  render(ScheduleComposer, {
    open: true,
    empty: false,
    encrypted: true,
    dueTs: later,
    onSchedule: vi.fn(),
  });

  expect(await presetButton()).toBeEnabled();
  expect(await confirmButton()).toBeEnabled();
  expect(screen.getByText('composer.scheduleEncryptedNote')).toBeInTheDocument();
});

test('attachments in an encrypted room stay unschedulable', async () => {
  render(ScheduleComposer, {
    open: true,
    empty: false,
    attachmentsBlocked: true,
    encrypted: true,
    dueTs: later,
    onSchedule: vi.fn(),
  });

  expect(await presetButton()).toBeDisabled();
  expect(await confirmButton()).toBeDisabled();
  expect(screen.getByText('composer.scheduleAttachmentEncrypted')).toBeInTheDocument();
});
