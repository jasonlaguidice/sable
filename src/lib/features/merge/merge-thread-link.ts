import { mergePath } from './merge-navigation.js';

// The query params that address a thread inside a merged room: the thread
// root event and the child room the thread lives in.
export const THREAD_PARAM = 'thread';
export const THREAD_ROOM_PARAM = 'threadRoom';

export interface MergeThreadTarget {
  rootEventId: string;
  roomId: string;
}

// The URL addressing a thread inside a merge: the merge route with the two
// thread params, both percent-encoded.
export function mergeThreadHref(mergeId: string, target: MergeThreadTarget): string {
  return (
    `${mergePath(mergeId)}?${THREAD_PARAM}=${encodeURIComponent(target.rootEventId)}` +
    `&${THREAD_ROOM_PARAM}=${encodeURIComponent(target.roomId)}`
  );
}

// Reads the thread params of a merge route. A missing or empty param, or a
// threadRoom that is not one of the merge's children, yields no target. The
// params argument also accepts SvelteKit's `ReadonlyURLSearchParams`, which
// exposes only the reading methods.
export function parseMergeThreadTarget(
  params: Pick<URLSearchParams, 'get'>,
  childRoomIds: readonly string[]
): MergeThreadTarget | null {
  const rootEventId = params.get(THREAD_PARAM);
  const roomId = params.get(THREAD_ROOM_PARAM);
  if (rootEventId === null || rootEventId === '' || roomId === null || roomId === '') {
    return null;
  }
  if (!childRoomIds.includes(roomId)) {
    return null;
  }
  return { rootEventId, roomId };
}

// Drops the thread params and leaves every other search param untouched.
export function clearMergeThreadParams(url: URL): void {
  url.searchParams.delete(THREAD_PARAM);
  url.searchParams.delete(THREAD_ROOM_PARAM);
}
