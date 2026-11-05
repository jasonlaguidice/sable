// @vitest-environment happy-dom

import { afterEach, expect, test, vi } from 'vitest';

import { startMobileUpdatePolling } from './mobile-update-poller';

import type { MobileUpdate } from './updates';

const UPDATE: MobileUpdate = {
  version: '1.3.0',
  url: 'https://updates.example/sable.apk',
};

const INTERVAL = 60_000;

type FakeDocument = Document & { visibilityState: DocumentVisibilityState };

function createDocument(visibilityState: DocumentVisibilityState = 'visible'): FakeDocument {
  const target = new EventTarget();
  return Object.assign(target, {
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
    visibilityState: visibilityState,
  }) as FakeDocument;
}

async function advance(ms: number): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms);
}

/** Lets a check that is already in flight settle before the next event. */
async function settled(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

test('checks straight away and then on every interval', async () => {
  vi.useFakeTimers();
  const check = vi.fn().mockResolvedValue(UPDATE);
  const onFound = vi.fn();

  const stop = startMobileUpdatePolling({
    check,
    onFound,
    intervalMs: INTERVAL,
    visibility: createDocument(),
  });

  await advance(0);

  expect(check).toHaveBeenCalledTimes(1);
  expect(onFound).toHaveBeenLastCalledWith(UPDATE);

  await advance(3 * INTERVAL);

  expect(check).toHaveBeenCalledTimes(4);

  stop();

  await advance(3 * INTERVAL);

  expect(check).toHaveBeenCalledTimes(4);
});

test('a hidden document does not re-check until it is visible again', async () => {
  const document = createDocument('hidden');
  const check = vi.fn().mockResolvedValue(UPDATE);
  const onFound = vi.fn();

  const stop = startMobileUpdatePolling({
    check,
    onFound,
    intervalMs: INTERVAL,
    visibility: document,
  });

  expect(check).toHaveBeenCalledTimes(1);

  await settled();

  document.dispatchEvent(new Event('visibilitychange'));

  expect(check).toHaveBeenCalledTimes(1);

  document.visibilityState = 'visible';
  await settled();
  document.dispatchEvent(new Event('visibilitychange'));

  expect(check).toHaveBeenCalledTimes(2);

  stop();
});

test('a failed check reports nothing and leaves later checks running', async () => {
  vi.useFakeTimers();
  const failure = vi.spyOn(console, 'debug').mockImplementation(() => {});
  const offline = new Error('offline');
  const check = vi.fn().mockRejectedValueOnce(offline).mockResolvedValue(null);
  const onFound = vi.fn();

  const stop = startMobileUpdatePolling({
    check,
    onFound,
    intervalMs: INTERVAL,
    visibility: createDocument(),
  });

  await advance(0);

  expect(check).toHaveBeenCalledTimes(1);
  expect(onFound).not.toHaveBeenCalled();
  expect(failure).toHaveBeenCalledWith('[sable updates] mobile check failed', offline);

  await advance(2 * INTERVAL);

  expect(onFound).toHaveBeenLastCalledWith(null);

  stop();
});

test('a check still in flight is not repeated', async () => {
  vi.useFakeTimers();
  let pending = Promise.resolve(UPDATE);
  const check = vi.fn().mockImplementation(() => pending);

  const stop = startMobileUpdatePolling({
    check,
    onFound: () => {},
    intervalMs: INTERVAL,
    visibility: createDocument(),
  });

  await advance(0);

  expect(check).toHaveBeenCalledTimes(1);

  pending = new Promise(() => {});
  await advance(4 * INTERVAL);

  expect(check).toHaveBeenCalledTimes(2);

  stop();
});

test('stopping drops the interval and the visibility listener', async () => {
  vi.useFakeTimers();
  const document = createDocument();
  const check = vi.fn().mockResolvedValue(null);

  const stop = startMobileUpdatePolling({
    check,
    onFound: () => {},
    intervalMs: INTERVAL,
    visibility: document,
  });

  expect(check).toHaveBeenCalledTimes(1);

  stop();

  document.dispatchEvent(new Event('visibilitychange'));
  await advance(4 * INTERVAL);

  expect(check).toHaveBeenCalledTimes(1);
});
