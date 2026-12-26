import type { NativeVideoSurface } from "./backend";

/** A tap may use only information already delivered before the tap. Never
 * adopt an epoch from the future of that intent, even if the first IPC reply
 * was held across an expiration. Replies can arrive out of order. */
export function createSleepIntentFence() {
  let epoch = 0;
  return {
    capture: () => epoch,
    observe: (value?: number) => {
      if (value !== undefined && Number.isSafeInteger(value) && value > epoch) epoch = value;
    },
  };
}
export const androidSleepFence = createSleepIntentFence();

/** Music and video replace the same Media3 player. Finish sent writes in order. */
export function createNativePlaybackQueue() {
  let tail = Promise.resolve();
  return <T>(task: () => T | Promise<T>) => {
    const result = tail.then(task);
    tail = result.then(() => {}, () => {});
    return result;
  };
}

export const enqueueNativePlaybackWrite = createNativePlaybackQueue();

function surfaceKey(surface: NativeVideoSurface) {
  return surface.visible
    ? [
        1, surface.id, surface.x?.toFixed(1), surface.y?.toFixed(1),
        surface.width?.toFixed(1), surface.height?.toFixed(1),
        surface.stageX?.toFixed(1), surface.stageY?.toFixed(1),
        surface.stageWidth?.toFixed(1), surface.stageHeight?.toFixed(1),
        surface.viewportWidth, surface.viewportHeight,
        surface.cornerRadius?.toFixed(1), surface.zoomScale?.toFixed(2),
        surface.fillZoom ? 1 : 0,
        surface.miniMode ? 1 : 0,
        surface.miniCorner ?? "",
        surface.safeTopDp?.toFixed(1) ?? "0",
        surface.safeBottomDp?.toFixed(1) ?? "0",
      ].join("|")
    : "0";
}

/** Coalesce bounds updates but order the final hide after any in-flight write. */
export function createInlineVideoSurfaceWriter(
  send: (surface: NativeVideoSurface) => Promise<void>,
) {
  let owner: symbol | null = null;
  let desired: NativeVideoSurface = { visible: false };
  let key: string | null = null;
  let pending: NativeVideoSurface | null = null;
  let running = false;

  async function flush() {
    if (running) return;
    running = true;
    try {
      while (pending) {
        const next = pending;
        pending = null;
        try {
          await send(next);
        } catch {
          // A later geometry event or replay can retry the same bounds.
          if (next === desired) key = null;
        }
      }
    } finally {
      running = false;
    }
  }

  function write(surface: NativeVideoSurface) {
    desired = surface;
    key = surfaceKey(surface);
    pending = surface;
    void flush();
  }

  return {
    update(nextOwner: symbol, surface: NativeVideoSurface) {
      const unchanged = owner === nextOwner && key === surfaceKey(surface);
      owner = nextOwner;
      if (!unchanged) write(surface);
    },
    rebind(currentOwner: symbol) {
      // Media3 was detached when music took over or PiP exited, even if CSS bounds never changed.
      if (owner === currentOwner) {
        key = null;
        if (desired.visible) write(desired);
        else write({ visible: false });
      } else if (owner === null) {
        key = null;
      }
    },
    invalidate() {
      key = null;
    },
    release(currentOwner: symbol) {
      if (owner !== currentOwner) return;
      owner = null;
      write({ visible: false });
    },
  };
}
