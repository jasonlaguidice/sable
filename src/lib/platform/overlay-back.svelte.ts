import { goto } from '$app/navigation';
import { page } from '$app/state';
import { tick, untrack } from 'svelte';

export function overlayBackDepth(state: App.PageState): number {
  return state.overlay ?? 0;
}

let pushed = 0;
let pushing = 0;
let queued = 0;

let popped: Promise<void> = Promise.resolve();

function popEntries(count: number): void {
  queued += count;
  if (queued > count) return;

  popped = new Promise((done) => {
    queueMicrotask(() => {
      const total = queued;
      queued = 0;
      if (total === 0) {
        done();
        return;
      }
      addEventListener(
        'popstate',
        () => {
          done();
        },
        { once: true }
      );
      history.go(-total);
    });
  });
}

// Resolves once every history entry released by a closing overlay is popped.
// A traversal cancels any navigation still in flight, so a navigation that
// has to survive overlays closing around it starts after this.
export async function overlayHistorySettled(): Promise<void> {
  await tick();
  let current: Promise<void>;
  do {
    current = popped;
    await current;
  } while (current !== popped);
}

async function pushEntry(depth: number): Promise<boolean> {
  try {
    await goto('', {
      shallow: true,
      state: { ...untrack(() => page.state), overlay: depth },
    });
    return true;
  } catch (error) {
    console.warn('[sable overlay] the back guard could not hold a history entry', error);
    return false;
  } finally {
    pushing -= 1;
  }
}

export function holdOverlayBack(open: () => boolean, close: () => void): void {
  let held = $state(0);

  $effect(() => {
    if (!open()) return;

    let mine = true;
    const depth = (pushed += 1);
    if (queued > 0) {
      queued -= 1;
      held = depth;
    } else {
      pushing += 1;
      void pushEntry(depth).then((ok) => {
        if (!ok) pushed = depth - 1;
        else if (mine) held = depth;
        else popEntries(1);
      });
    }

    return () => {
      const armed = held;
      mine = false;
      held = 0;
      if (armed === 0 || depth > pushed) return;

      popEntries(pushed - depth + 1);
      pushed = depth - 1;
    };
  });

  $effect(() => {
    const current = overlayBackDepth(page.state);
    if (pushing === 0 && current < pushed) pushed = current;
    if (held > 0 && current < held) close();
  });
}
