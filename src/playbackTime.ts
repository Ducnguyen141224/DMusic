import { useSyncExternalStore } from "react";

export interface PlaybackTimeSnapshot {
  position: number;
  duration: number;
}

let snapshot: PlaybackTimeSnapshot = { position: 0, duration: 0 };
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

export const playbackTimeStore = {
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

export function usePlaybackTime(): PlaybackTimeSnapshot {
  return useSyncExternalStore(
    playbackTimeStore.subscribe,
    playbackTimeStore.getSnapshot,
    playbackTimeStore.getSnapshot,
  );
}
