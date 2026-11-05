import type { MobileUpdate } from './updates.js';

export interface MobileUpdatePollerOptions {
  check: () => Promise<MobileUpdate | null>;
  onFound: (update: MobileUpdate | null) => void;
  intervalMs: number;
  visibility: Pick<Document, 'addEventListener' | 'removeEventListener' | 'visibilityState'>;
}

/** Polls for a mobile update on a timer and whenever the app returns to the foreground. */
export function startMobileUpdatePolling(options: MobileUpdatePollerOptions): () => void {
  const { check, onFound, intervalMs, visibility } = options;
  let running = false;

  function poll(): void {
    if (running) return;
    running = true;
    void check().then(
      (found) => {
        running = false;
        onFound(found);
      },
      (error: unknown) => {
        running = false;
        console.debug('[sable updates] mobile check failed', error);
      }
    );
  }

  function onVisibility(): void {
    if (visibility.visibilityState === 'visible') poll();
  }

  poll();
  const timer = setInterval(poll, intervalMs);
  visibility.addEventListener('visibilitychange', onVisibility);

  return () => {
    clearInterval(timer);
    visibility.removeEventListener('visibilitychange', onVisibility);
  };
}
