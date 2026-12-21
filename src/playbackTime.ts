import { useSyncExternalStore } from "react";

export interface PlaybackTimeSnapshot {
  position: number;
  duration: number;
}

export function createPlaybackTimeStore() {
  let snapshot: PlaybackTimeSnapshot = { position: 0, duration: 0 };
  const listeners = new Set<() => void>();

  function emit() {
    for (const listener of listeners) listener();
  }

  return {
    getSnapshot(): PlaybackTimeSnapshot {
      return snapshot;
    },
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    setPosition(nextPos: number) {
      const safePos = Number.isFinite(nextPos) && nextPos >= 0 ? nextPos : 0;
      if (Math.abs(safePos - snapshot.position) < 0.05) return;
      snapshot = { position: safePos, duration: snapshot.duration };
      emit();
    },
    setTime(nextPos: number, nextDur: number) {
      const safePos = Number.isFinite(nextPos) && nextPos >= 0 ? nextPos : 0;
      const safeDur = Number.isFinite(nextDur) && nextDur >= 0 ? nextDur : 0;
      if (
        Math.abs(safePos - snapshot.position) < 0.05 &&
        Math.abs(safeDur - snapshot.duration) < 0.05
      ) {
        return;
      }
      snapshot = { position: safePos, duration: safeDur };
      emit();
    },
  };
}

export const playbackTimeStore = createPlaybackTimeStore();
export const youtubeTimeStore = createPlaybackTimeStore();

export function usePlaybackTime(store = playbackTimeStore): PlaybackTimeSnapshot {
  return useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    store.getSnapshot,
  );
}
