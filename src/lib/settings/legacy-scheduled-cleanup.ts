import type { Rpc } from '#src/generated/protocol';

import { setAccountData } from '#lib/core/api/account.svelte.js';

export const LEGACY_SCHEDULED_ACCOUNT_DATA_TYPE = 'moe.sable.next.scheduled';

/**
 * Scheduling is a homeserver feature now, so the account data that held the
 * device-side queue only keeps old message bodies on the server. Reading it
 * costs a round trip, and a device that never queued anything has nothing to
 * clear, so the empty document is written once and never again.
 */
export async function clearLegacyScheduledQueue(rpc: Rpc): Promise<number> {
  const content = (await rpc.account.data({ event_type: LEGACY_SCHEDULED_ACCOUNT_DATA_TYPE })) as {
    scheduled?: unknown;
  } | null;

  const scheduled = content?.scheduled;
  if (!Array.isArray(scheduled) || scheduled.length === 0) return 0;

  await setAccountData(rpc, LEGACY_SCHEDULED_ACCOUNT_DATA_TYPE, { v: 1, scheduled: [] });
  return scheduled.length;
}
