import { describe, expect, it, vi } from 'vitest';

import type { Rpc } from '#src/generated/protocol';

import {
  LEGACY_SCHEDULED_ACCOUNT_DATA_TYPE,
  clearLegacyScheduledQueue,
} from './legacy-scheduled-cleanup';

function stubRpc(data: () => Promise<unknown>) {
  const account = {
    data: vi.fn(data),
    setData: vi.fn(() => Promise.resolve(null)),
  };

  return { rpc: { account } as unknown as Rpc, account };
}

describe('clearing the legacy scheduled queue', () => {
  it('writes nothing where the server holds no queue', async () => {
    const { rpc, account } = stubRpc(() => Promise.resolve(null));

    await expect(clearLegacyScheduledQueue(rpc)).resolves.toBe(0);
    expect(account.setData).not.toHaveBeenCalled();
  });

  it('writes nothing where the stored document is not a queue', async () => {
    const { rpc, account } = stubRpc(() => Promise.resolve({ v: 1 }));

    await expect(clearLegacyScheduledQueue(rpc)).resolves.toBe(0);
    expect(account.setData).not.toHaveBeenCalled();
  });

  it('writes nothing where the queue is already empty', async () => {
    const { rpc, account } = stubRpc(() => Promise.resolve({ v: 1, scheduled: [] }));

    await expect(clearLegacyScheduledQueue(rpc)).resolves.toBe(0);
    expect(account.setData).not.toHaveBeenCalled();
  });

  it('clears the queued bodies and counts them', async () => {
    const { rpc, account } = stubRpc(() =>
      Promise.resolve({ v: 1, scheduled: [{ id: 'one' }, { id: 'two' }] })
    );

    await expect(clearLegacyScheduledQueue(rpc)).resolves.toBe(2);
    expect(account.setData).toHaveBeenCalledTimes(1);
    expect(account.setData).toHaveBeenCalledWith({
      event_type: LEGACY_SCHEDULED_ACCOUNT_DATA_TYPE,
      content: { v: 1, scheduled: [] },
    });
  });

  it('hands a queue it cannot read back to its caller', async () => {
    const { rpc, account } = stubRpc(() => Promise.reject(new Error('offline')));

    await expect(clearLegacyScheduledQueue(rpc)).rejects.toThrow('offline');
    expect(account.setData).not.toHaveBeenCalled();
  });
});
